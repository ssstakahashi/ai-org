import { resolveAnalyticsZones, type CfZoneSummary } from "@/lib/cloudflare-analytics";
import {
	deviceLabel,
	fetchZoneInsightsLive,
	type CfBreakdownRow,
	type CfErrorPath,
	type CfInsightDay,
	type CfPageChange,
	type CfPageComparison,
	type CfPageTraffic,
	type CfWebAnalyticsInsights,
	type CfZoneInsights,
} from "@/lib/web-analytics-insights";
import {
	fetchDailyRows,
	fetchDetailWindow,
	listUtcDates,
	shiftUtcDate,
	utcDateKey,
	utcDayStartIso,
	WA_DAILY_MAX_BACK_DAYS,
	WA_DETAIL_MAX_BACK_DAYS,
	type WaDailyRow,
	type WaDetail,
} from "@/lib/web-analytics-ingest";
import {
	createPagesHostLiveSource,
	listPagesHostZones,
	PAGES_HOST_NOTE,
	type PagesHostLiveSource,
} from "@/lib/web-analytics-pages-host";
import {
	loadStoredCoverage,
	loadStoredDays,
	loadStoredDims,
	loadStoredErrors,
	loadStoredPages,
	type StoredDim,
} from "@/lib/web-analytics-store";

/**
 * Web分析ページ: 過去日は蓄積データ（web_analytics_daily*）、今日は Cloudflare から直接。
 * 蓄積が無い・欠けている日は、取れる範囲で Cloudflare から直接取って補う。
 * 日付はすべて UTC 日。
 */

const ERROR_PATHS_KEEP = 60;
const BREAKDOWN_KEEP = 15;

type DetailAgg = {
	pages: Map<string, CfPageTraffic>;
	errors: Map<string, CfErrorPath>;
	hosts: Map<string, { requests: number; visits: number }>;
	devices: Map<string, { requests: number; visits: number }>;
};

function emptyDetail(): DetailAgg {
	return { pages: new Map(), errors: new Map(), hosts: new Map(), devices: new Map() };
}

function addPage(agg: DetailAgg, host: string, path: string, requests: number, visits: number) {
	const key = `${host}\u0000${path}`;
	const cur = agg.pages.get(key);
	if (cur) {
		cur.requests += requests;
		cur.visits += visits;
	} else {
		agg.pages.set(key, { host, path, requests, visits });
	}
}

function addError(agg: DetailAgg, row: CfErrorPath) {
	const key = `${row.host}\u0000${row.path}\u0000${row.status}`;
	const cur = agg.errors.get(key);
	if (cur) cur.requests += row.requests;
	else agg.errors.set(key, { ...row });
}

function addDim(
	map: Map<string, { requests: number; visits: number }>,
	key: string,
	requests: number,
	visits: number | null,
) {
	const cur = map.get(key) ?? { requests: 0, visits: 0 };
	cur.requests += requests;
	cur.visits += visits ?? 0;
	map.set(key, cur);
}

function addLiveDetail(agg: DetailAgg, detail: WaDetail) {
	for (const page of detail.pages) addPage(agg, page.host, page.path, page.requests, page.visits);
	for (const error of detail.errors) addError(agg, error);
	for (const dim of detail.dims) {
		if (dim.kind === "host") addDim(agg.hosts, dim.key, dim.requests, dim.visits);
		if (dim.kind === "device") addDim(agg.devices, dim.key, dim.requests, dim.visits);
	}
}

function addStoredDims(map: Map<string, { requests: number; visits: number }>, rows: StoredDim[]) {
	for (const row of rows) addDim(map, row.key, row.requests, row.visits);
}

function toBreakdown(
	map: Map<string, { requests: number; visits: number | null }>,
	label: (key: string) => string = (key) => key,
): CfBreakdownRow[] {
	return [...map.entries()]
		.map(([key, value]) => ({ label: label(key) || "（不明）", requests: value.requests, visits: value.visits }))
		.sort((a, b) => b.requests - a.requests)
		.slice(0, BREAKDOWN_KEEP);
}

function dailyRowToDay(row: WaDailyRow): CfInsightDay {
	return {
		date: row.date,
		requests: row.requests,
		pageViews: row.pageViews,
		bytes: row.bytes,
		uniques: row.uniques,
		ok: row.status2xx + row.status3xx,
		clientError: row.status4xx,
		serverError: row.status5xx,
	};
}

async function buildZoneFromStore(
	db: D1Database,
	apiToken: string,
	zone: CfZoneSummary,
	rangeDays: number,
	now: Date,
	warnings: string[],
	source?: PagesHostLiveSource,
): Promise<CfZoneInsights | null> {
	const coverage = await loadStoredCoverage(db, zone.id);
	if (!coverage.dailyOldest && !source) return null;

	const today = utcDateKey(now);
	const yesterday = shiftUtcDate(today, -1);
	const currentSince = shiftUtcDate(today, -(rangeDays - 1));
	const previousUntil = shiftUtcDate(currentSince, -1);
	const previousSince = shiftUtcDate(previousUntil, -(rangeDays - 1));
	const dailyMaxBack = source?.dailyMaxBackDays ?? WA_DAILY_MAX_BACK_DAYS;
	const detailMaxBack = source?.detailMaxBackDays ?? WA_DETAIL_MAX_BACK_DAYS;
	const liveDailyOldest = shiftUtcDate(today, -dailyMaxBack);
	const liveDetailOldest = shiftUtcDate(today, -detailMaxBack);
	const notes: string[] = [];
	const warnOnce = (message: string) => {
		if (!warnings.includes(message)) warnings.push(message);
	};

	// ---- 日次 ----
	const stored = await loadStoredDays(db, zone.id, previousSince, yesterday);
	const dayMap = new Map<string, CfInsightDay>();
	const detailCovered = new Set<string>();
	for (const day of stored) {
		if (day.hasDetail) detailCovered.add(day.date);
		if (!day.hasDaily) continue;
		dayMap.set(day.date, {
			date: day.date,
			requests: day.requests,
			pageViews: day.pageViews,
			bytes: day.bytes,
			uniques: day.uniques,
			ok: day.ok,
			clientError: day.clientError,
			serverError: day.serverError,
		});
	}
	const oldestStored = coverage.dailyOldest ?? liveDailyOldest;
	const expectedSince = previousSince > oldestStored ? previousSince : oldestStored;
	const missing = listUtcDates(expectedSince, yesterday).filter((date) => !dayMap.has(date));
	let liveSince = today;
	if (missing.length > 0) {
		liveSince = missing[0] < liveDailyOldest ? liveDailyOldest : missing[0];
	}
	const liveCountry = new Map<string, { requests: number; visits: number | null }>();
	try {
		const liveRows = source
			? await source.fetchDailyRows(liveSince, today)
			: await fetchDailyRows(apiToken, zone.id, liveSince, today);
		let filled = 0;
		for (const row of liveRows) {
			if (row.date !== today && dayMap.has(row.date)) continue;
			dayMap.set(row.date, dailyRowToDay(row));
			if (row.date !== today) filled += 1;
			if (row.date >= currentSince) {
				for (const dim of row.dims) {
					if (dim.kind !== "country") continue;
					const cur = liveCountry.get(dim.key) ?? { requests: 0, visits: null };
					cur.requests += dim.requests;
					liveCountry.set(dim.key, cur);
				}
			}
		}
		if (filled > 0) notes.push(`蓄積に無い ${filled} 日分の日次は Cloudflare から直接取得しました。`);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (source) warnOnce(`${zone.name}: ${message}`);
		else warnings.push(`${zone.name}: 今日の分の取得に失敗しました（${message}）`);
	}
	const allDays = [...dayMap.values()].sort((a, b) => a.date.localeCompare(b.date));
	const days = allDays.filter((day) => day.date >= currentSince);
	const previousDays = allDays.filter((day) => day.date >= previousSince && day.date <= previousUntil);

	// 国別: 日次集計の countryMap。蓄積分（昨日まで）+ 補った日と今日（liveCountry）
	const countryMap = new Map<string, { requests: number; visits: number | null }>();
	for (const row of await loadStoredDims(db, zone.id, "country", currentSince, yesterday)) {
		countryMap.set(row.key, { requests: row.requests, visits: null });
	}
	for (const [key, value] of liveCountry) {
		const cur = countryMap.get(key) ?? { requests: 0, visits: null };
		cur.requests += value.requests;
		countryMap.set(key, cur);
	}

	// ---- ページ詳細（ページ・エラー・ホスト・端末） ----
	const liveCache = new Map<string, Promise<WaDetail>>();
	const liveDetail = (since: string, until: string) => {
		const key = `${since}..${until}`;
		let promise = liveCache.get(key);
		if (!promise) {
			promise = source
				? source.fetchDetailWindow(since, until)
				: fetchDetailWindow(
						apiToken,
						zone.id,
						utcDayStartIso(since),
						utcDayStartIso(shiftUtcDate(until, 1)),
						{ pageLimit: null, errorLimit: null },
					);
			liveCache.set(key, promise);
		}
		return promise;
	};

	/** since〜until の詳細。蓄積済みの日は DB、未取得で Cloudflare に残っている日（と今日）は直接取得 */
	const detailFor = async (since: string, until: string): Promise<DetailAgg> => {
		const agg = emptyDetail();
		const liveFrom =
			listUtcDates(since > liveDetailOldest ? since : liveDetailOldest, until).find(
				(date) => date === today || !detailCovered.has(date),
			) ?? null;
		const storedUntil = liveFrom ? shiftUtcDate(liveFrom, -1) : until;
		if (since <= storedUntil) {
			const [pages, errors, hosts, devices] = await Promise.all([
				loadStoredPages(db, zone.id, since, storedUntil),
				loadStoredErrors(db, zone.id, since, storedUntil),
				loadStoredDims(db, zone.id, "host", since, storedUntil),
				loadStoredDims(db, zone.id, "device", since, storedUntil),
			]);
			for (const page of pages) addPage(agg, page.host, page.path, page.requests, page.visits);
			for (const error of errors) addError(agg, error);
			addStoredDims(agg.hosts, hosts);
			addStoredDims(agg.devices, devices);
		}
		if (liveFrom) {
			try {
				addLiveDetail(agg, await liveDetail(liveFrom, until));
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				if (source) warnOnce(`${zone.name}: ${message}`);
				else warnings.push(`${zone.name}: ページ別などの直接取得に失敗しました（${message}）`);
			}
		}
		return agg;
	};

	// ページ詳細が使える最古の日: 蓄積の最古日と、Cloudflare に残っている最古日の早い方
	const detailAvail =
		coverage.detailOldest && coverage.detailOldest < liveDetailOldest
			? coverage.detailOldest
			: liveDetailOldest;
	const detailSince = currentSince > detailAvail ? currentSince : detailAvail;
	if (detailSince > currentSince) {
		notes.push(
			`ページ別・エラー・ホスト名別・端末別は ${detailSince} 以降の分です（Cloudflare の詳細データは約 31 日で消えるため、蓄積開始より前はありません）。`,
		);
	}

	const current = await detailFor(detailSince, today);

	let comparison: CfPageComparison;
	let cmpCurrent: DetailAgg;
	let cmpPrevious: DetailAgg;
	if (previousSince >= detailAvail) {
		comparison = {
			mode: "previous",
			current: { since: currentSince, until: today },
			previous: { since: previousSince, until: previousUntil },
		};
		cmpCurrent = current;
		cmpPrevious = await detailFor(previousSince, previousUntil);
	} else {
		const spanDays = listUtcDates(detailSince, today).length;
		const half = Math.floor(spanDays / 2);
		if (half >= 1) {
			const secondSince = shiftUtcDate(today, -(half - 1));
			const firstUntil = shiftUtcDate(secondSince, -1);
			const firstSince = shiftUtcDate(firstUntil, -(half - 1));
			comparison = {
				mode: "halves",
				current: { since: secondSince, until: today },
				previous: { since: firstSince, until: firstUntil },
			};
			[cmpCurrent, cmpPrevious] = await Promise.all([
				detailFor(secondSince, today),
				detailFor(firstSince, firstUntil),
			]);
		} else {
			comparison = { mode: "unavailable" };
			cmpCurrent = emptyDetail();
			cmpPrevious = emptyDetail();
		}
	}

	const pages: CfPageChange[] = [];
	for (const key of new Set([...cmpCurrent.pages.keys(), ...cmpPrevious.pages.keys()])) {
		const c = cmpCurrent.pages.get(key);
		const p = cmpPrevious.pages.get(key);
		const base = c ?? p;
		if (!base) continue;
		pages.push({
			host: base.host,
			path: base.path,
			requests: c?.requests ?? 0,
			visits: c?.visits ?? 0,
			previousRequests: p?.requests ?? 0,
			previousVisits: p?.visits ?? 0,
		});
	}
	pages.sort((a, b) => b.requests - a.requests);

	return {
		zone,
		days,
		previousDays,
		previousComplete: previousDays.length >= rangeDays,
		pageComparison: comparison,
		pages,
		topPages: [...current.pages.values()].sort((a, b) => b.requests - a.requests),
		errorPaths: [...current.errors.values()]
			.sort((a, b) => b.requests - a.requests)
			.slice(0, ERROR_PATHS_KEEP),
		devices: toBreakdown(current.devices, deviceLabel),
		countries: toBreakdown(countryMap),
		hosts: toBreakdown(current.hosts),
		source: "stored",
		detailSince,
		notes,
	};
}

/** 画面用: 蓄積があるゾーンは蓄積 + 今日の直接取得、無いゾーンは従来どおり直接取得 */
export async function fetchWebAnalyticsInsightsHybrid(
	env: CloudflareEnv & { DB: D1Database },
	rangeDays: number,
	now = new Date(),
): Promise<CfWebAnalyticsInsights & { fetchedAt: string }> {
	const apiToken = (env.CF_ANALYTICS_API_TOKEN ?? process.env.CF_ANALYTICS_API_TOKEN)?.trim() ?? "";
	const zones = await resolveAnalyticsZones(env);
	const warnings: string[] = [];
	const results = await Promise.all(
		zones.map(async (zone) => {
			try {
				const stored = await buildZoneFromStore(env.DB, apiToken, zone, rangeDays, now, warnings);
				if (stored) return stored;
			} catch (error) {
				console.error("web analytics stored read failed", zone.name, error);
				warnings.push(`${zone.name}: 蓄積データを読めなかったため Cloudflare から直接取得しました`);
			}
			const live = await fetchZoneInsightsLive(apiToken, zone, rangeDays, warnings, now);
			return {
				...live,
				notes: [...live.notes, "蓄積データがまだ無いため、Cloudflare から直接取得しています。"],
			};
		}),
	);
	const accountId = (env.CF_ACCOUNT_ID ?? process.env.CF_ACCOUNT_ID)?.trim() ?? "";
	const pagesZones = listPagesHostZones(env);
	const pagesResults = await Promise.all(
		pagesZones.map(async (zone) => {
			const source = createPagesHostLiveSource(apiToken, accountId, zone.name);
			try {
				const stored = await buildZoneFromStore(
					env.DB,
					apiToken,
					zone,
					rangeDays,
					now,
					warnings,
					source,
				);
				if (!stored) return null;
				if (source.wasTruncated()) {
					warnings.push(`${zone.name}: パス別の取得が上限に達したため、件数が少ないパスは含まれていないことがあります`);
				}
				return {
					...stored,
					omitUniques: true,
					omitVisits: true,
					notes: [PAGES_HOST_NOTE, ...stored.notes],
				};
			} catch (error) {
				console.error("web analytics pages host failed", zone.name, error);
				warnings.push(
					`${zone.name}: ${error instanceof Error ? error.message : String(error)}`,
				);
				return null;
			}
		}),
	);
	return {
		rangeDays,
		zones: [...results, ...pagesResults.filter((zone) => zone !== null)],
		warnings,
		fetchedAt: now.toISOString(),
	};
}

