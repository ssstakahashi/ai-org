import {
	CloudflareAnalyticsConfigError,
	isHtmlLikeClientRequestPath,
	resolveAnalyticsZones,
	type CfZoneSummary,
} from "@/lib/cloudflare-analytics";
import { ingestPagesHostZone, listPagesHostZones } from "@/lib/web-analytics-pages-host";
import {
	replaceDailyDetail,
	upsertDailyRows,
	listDetailFetchedDates,
	getLatestDailyDate,
} from "@/lib/web-analytics-store";

/**
 * Web分析の日次蓄積（Cloudflare GraphQL → PostgreSQL）。
 * 日付は Cloudflare の日次集計（httpRequests1dGroups）と同じ UTC 日。
 * - 日次合計と status / country / browser の内訳: 最大 52 週さかのぼれる
 * - ページ・エラー・ホスト・端末（adaptive）: 約 31 日で消えるので毎日取り込む
 */

const GRAPHQL_URL = "https://api.cloudflare.com/client/v4/graphql";

/** 日次集計は 1 回の問い合わせで 52 週 1 日まで。余裕を見て 363 日前まで */
export const WA_DAILY_MAX_BACK_DAYS = 363;
/** adaptive は 4 週 3 日（31 日）まで。日の始まり 00:00 UTC が 31 日を超えないよう 29 日前まで */
export const WA_DETAIL_MAX_BACK_DAYS = 29;
/** 毎回取り直す直近の日数（Cloudflare 側の集計の遅れを上書きする） */
export const WA_REFETCH_RECENT_DAYS = 3;

export const WA_TOP_PAGES_PER_DAY = 100;
export const WA_TOP_ERRORS_PER_DAY = 30;
export const WA_TOP_COUNTRIES_PER_DAY = 30;
export const WA_TOP_HOSTS_PER_DAY = 30;

const PAGE_FETCH_LIMIT = 10000;
const ERROR_FETCH_LIMIT = 1000;

// ---- UTC 日付 ----

export function utcDateKey(date: Date = new Date()): string {
	return date.toISOString().slice(0, 10);
}

export function shiftUtcDate(key: string, days: number): string {
	const base = Date.parse(`${key}T00:00:00.000Z`);
	return new Date(base + days * 86_400_000).toISOString().slice(0, 10);
}

export function utcDayStartIso(key: string): string {
	return `${key}T00:00:00.000Z`;
}

export function listUtcDates(since: string, until: string): string[] {
	const out: string[] = [];
	for (let key = since; key <= until; key = shiftUtcDate(key, 1)) out.push(key);
	return out;
}

// ---- 型 ----

export type WaStatusMapEntry = { edgeResponseStatus: number; requests: number };

export type WaDimRow = {
	kind: "status" | "country" | "browser" | "host" | "device";
	key: string;
	requests: number;
	visits: number | null;
	pageViews: number | null;
	bytes: number | null;
};

export type WaDailyRow = {
	date: string;
	requests: number;
	pageViews: number;
	bytes: number;
	cachedRequests: number;
	cachedBytes: number;
	threats: number;
	uniques: number;
	status2xx: number;
	status3xx: number;
	status4xx: number;
	status5xx: number;
	/** status / country / browser */
	dims: WaDimRow[];
};

export type WaPageRow = { host: string; path: string; requests: number; visits: number };
export type WaErrorRow = { host: string; path: string; status: number; requests: number };

export type WaDetail = {
	pages: WaPageRow[];
	errors: WaErrorRow[];
	/** host / device */
	dims: WaDimRow[];
	/** ページ取得が上限件数に達した（取りこぼしの可能性） */
	truncated: boolean;
};

// ---- GraphQL ----

export async function waGraphql<T>(
	apiToken: string,
	query: string,
	variables: Record<string, unknown>,
): Promise<T> {
	const response = await fetch(GRAPHQL_URL, {
		method: "POST",
		headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
		body: JSON.stringify({ query, variables }),
	});
	const payload = (await response.json().catch(() => ({}))) as {
		data?: T;
		errors?: { message?: string }[];
	};
	if (!response.ok) throw new Error(`GraphQL HTTP error (${response.status})`);
	if (payload.errors?.length) {
		throw new Error(payload.errors.map((error) => error.message).filter(Boolean).join("; "));
	}
	if (!payload.data) throw new Error("GraphQL response had no data");
	return payload.data;
}

const DAILY_FULL_QUERY = `
query WaDaily($zoneTag: string, $since: Date, $until: Date) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      httpRequests1dGroups(
        limit: 1000
        filter: { date_geq: $since, date_leq: $until }
        orderBy: [date_ASC]
      ) {
        dimensions { date }
        uniq { uniques }
        sum {
          requests
          pageViews
          bytes
          cachedRequests
          cachedBytes
          threats
          responseStatusMap { edgeResponseStatus requests }
          countryMap { clientCountryName requests bytes }
          browserMap { uaBrowserFamily pageViews }
        }
      }
    }
  }
}
`;

type DailyFullResult = {
	viewer: {
		zones: {
			httpRequests1dGroups: {
				dimensions: { date: string };
				uniq?: { uniques?: number } | null;
				sum: {
					requests?: number;
					pageViews?: number;
					bytes?: number;
					cachedRequests?: number;
					cachedBytes?: number;
					threats?: number;
					responseStatusMap?: WaStatusMapEntry[] | null;
					countryMap?: { clientCountryName: string; requests: number; bytes: number }[] | null;
					browserMap?: { uaBrowserFamily: string; pageViews: number }[] | null;
				};
			}[];
		}[];
	};
};

/** 日次合計 + status / country / browser の内訳（UTC 日、since〜until を含む） */
export async function fetchDailyRows(
	apiToken: string,
	zoneId: string,
	since: string,
	until: string,
): Promise<WaDailyRow[]> {
	const data = await waGraphql<DailyFullResult>(apiToken, DAILY_FULL_QUERY, {
		zoneTag: zoneId,
		since,
		until,
	});
	const groups = data.viewer.zones[0]?.httpRequests1dGroups ?? [];
	return groups.map((group) => {
		const sum = group.sum;
		const status = { s2: 0, s3: 0, s4: 0, s5: 0 };
		const dims: WaDimRow[] = [];
		const statusTotals = new Map<string, number>();
		for (const entry of sum.responseStatusMap ?? []) {
			const code = entry.edgeResponseStatus ?? 0;
			const requests = entry.requests ?? 0;
			if (code >= 500) status.s5 += requests;
			else if (code >= 400) status.s4 += requests;
			else if (code >= 300) status.s3 += requests;
			else status.s2 += requests;
			const key = String(code);
			statusTotals.set(key, (statusTotals.get(key) ?? 0) + requests);
		}
		for (const [key, requests] of statusTotals) {
			dims.push({ kind: "status", key, requests, visits: null, pageViews: null, bytes: null });
		}
		const countries = new Map<string, { requests: number; bytes: number }>();
		for (const entry of sum.countryMap ?? []) {
			const key = entry.clientCountryName?.trim() || "XX";
			const cur = countries.get(key) ?? { requests: 0, bytes: 0 };
			cur.requests += entry.requests ?? 0;
			cur.bytes += entry.bytes ?? 0;
			countries.set(key, cur);
		}
		[...countries.entries()]
			.sort((a, b) => b[1].requests - a[1].requests)
			.slice(0, WA_TOP_COUNTRIES_PER_DAY)
			.forEach(([key, value]) =>
				dims.push({
					kind: "country",
					key,
					requests: value.requests,
					visits: null,
					pageViews: null,
					bytes: value.bytes,
				}),
			);
		const browsers = new Map<string, number>();
		for (const entry of sum.browserMap ?? []) {
			const key = entry.uaBrowserFamily?.trim() || "Unknown";
			browsers.set(key, (browsers.get(key) ?? 0) + (entry.pageViews ?? 0));
		}
		for (const [key, pageViews] of browsers) {
			dims.push({ kind: "browser", key, requests: 0, visits: null, pageViews, bytes: null });
		}
		return {
			date: group.dimensions.date,
			requests: sum.requests ?? 0,
			pageViews: sum.pageViews ?? 0,
			bytes: sum.bytes ?? 0,
			cachedRequests: sum.cachedRequests ?? 0,
			cachedBytes: sum.cachedBytes ?? 0,
			threats: sum.threats ?? 0,
			uniques: group.uniq?.uniques ?? 0,
			status2xx: status.s2,
			status3xx: status.s3,
			status4xx: status.s4,
			status5xx: status.s5,
			dims,
		};
	});
}

const DETAIL_QUERY = `
query WaDetail($zoneTag: String!, $geq: Time!, $lt: Time!) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      pages: httpRequestsAdaptiveGroups(
        limit: ${PAGE_FETCH_LIMIT}
        orderBy: [count_DESC]
        filter: { datetime_geq: $geq, datetime_lt: $lt, requestSource: "eyeball" }
      ) {
        count
        sum { visits }
        dimensions { clientRequestHTTPHost clientRequestPath }
      }
      errors: httpRequestsAdaptiveGroups(
        limit: ${ERROR_FETCH_LIMIT}
        orderBy: [count_DESC]
        filter: {
          datetime_geq: $geq
          datetime_lt: $lt
          requestSource: "eyeball"
          edgeResponseStatus_geq: 400
        }
      ) {
        count
        dimensions { clientRequestHTTPHost clientRequestPath edgeResponseStatus }
      }
      hosts: httpRequestsAdaptiveGroups(
        limit: 200
        orderBy: [count_DESC]
        filter: { datetime_geq: $geq, datetime_lt: $lt, requestSource: "eyeball" }
      ) {
        count
        sum { visits edgeResponseBytes }
        dimensions { clientRequestHTTPHost }
      }
      devices: httpRequestsAdaptiveGroups(
        limit: 20
        orderBy: [count_DESC]
        filter: { datetime_geq: $geq, datetime_lt: $lt, requestSource: "eyeball" }
      ) {
        count
        sum { visits }
        dimensions { clientDeviceType }
      }
    }
  }
}
`;

type AdaptiveGroup<D> = {
	count: number;
	sum?: { visits?: number; edgeResponseBytes?: number } | null;
	dimensions: D;
};

type DetailResult = {
	viewer: {
		zones: {
			pages: AdaptiveGroup<{ clientRequestHTTPHost: string; clientRequestPath: string }>[];
			errors: AdaptiveGroup<{
				clientRequestHTTPHost: string;
				clientRequestPath: string;
				edgeResponseStatus: number;
			}>[];
			hosts: AdaptiveGroup<{ clientRequestHTTPHost: string }>[];
			devices: AdaptiveGroup<{ clientDeviceType: string }>[];
		}[];
	};
};

/**
 * 指定した時間帯（[geqIso, ltIso)）のページ・エラー・ホスト・端末。
 * pageLimit / errorLimit を null にすると上位で切らない（画面の当日分など）。
 */
export async function fetchDetailWindow(
	apiToken: string,
	zoneId: string,
	geqIso: string,
	ltIso: string,
	options: { pageLimit?: number | null; errorLimit?: number | null } = {},
): Promise<WaDetail> {
	const pageLimit = options.pageLimit === undefined ? WA_TOP_PAGES_PER_DAY : options.pageLimit;
	const errorLimit = options.errorLimit === undefined ? WA_TOP_ERRORS_PER_DAY : options.errorLimit;
	const data = await waGraphql<DetailResult>(apiToken, DETAIL_QUERY, {
		zoneTag: zoneId,
		geq: geqIso,
		lt: ltIso,
	});
	const zone = data.viewer.zones[0];
	const rawPages = zone?.pages ?? [];

	const pageMap = new Map<string, WaPageRow>();
	for (const group of rawPages) {
		const host = group.dimensions.clientRequestHTTPHost?.trim() ?? "";
		const path = group.dimensions.clientRequestPath ?? "";
		if (!path || !isHtmlLikeClientRequestPath(path)) continue;
		const key = `${host}\u0000${path}`;
		const cur = pageMap.get(key);
		if (cur) {
			cur.requests += group.count ?? 0;
			cur.visits += group.sum?.visits ?? 0;
		} else {
			pageMap.set(key, {
				host,
				path,
				requests: group.count ?? 0,
				visits: group.sum?.visits ?? 0,
			});
		}
	}
	let pages = [...pageMap.values()].sort((a, b) => b.requests - a.requests);
	if (pageLimit !== null) pages = pages.slice(0, pageLimit);

	const errorMap = new Map<string, WaErrorRow>();
	for (const group of zone?.errors ?? []) {
		const row = {
			host: group.dimensions.clientRequestHTTPHost?.trim() ?? "",
			path: group.dimensions.clientRequestPath ?? "",
			status: group.dimensions.edgeResponseStatus ?? 0,
			requests: group.count ?? 0,
		};
		const key = `${row.host}\u0000${row.path}\u0000${row.status}`;
		const cur = errorMap.get(key);
		if (cur) cur.requests += row.requests;
		else errorMap.set(key, row);
	}
	let errors = [...errorMap.values()].sort((a, b) => b.requests - a.requests);
	if (errorLimit !== null) errors = errors.slice(0, errorLimit);

	const dims: WaDimRow[] = [];
	const hostMap = new Map<string, WaDimRow>();
	for (const group of zone?.hosts ?? []) {
		const key = group.dimensions.clientRequestHTTPHost?.trim() || "（不明）";
		const cur = hostMap.get(key);
		if (cur) {
			cur.requests += group.count ?? 0;
			cur.visits = (cur.visits ?? 0) + (group.sum?.visits ?? 0);
			cur.bytes = (cur.bytes ?? 0) + (group.sum?.edgeResponseBytes ?? 0);
		} else {
			hostMap.set(key, {
				kind: "host",
				key,
				requests: group.count ?? 0,
				visits: group.sum?.visits ?? 0,
				pageViews: null,
				bytes: group.sum?.edgeResponseBytes ?? 0,
			});
		}
	}
	dims.push(
		...[...hostMap.values()].sort((a, b) => b.requests - a.requests).slice(0, WA_TOP_HOSTS_PER_DAY),
	);
	const deviceMap = new Map<string, WaDimRow>();
	for (const group of zone?.devices ?? []) {
		const key = group.dimensions.clientDeviceType?.trim() || "unknown";
		const cur = deviceMap.get(key);
		if (cur) {
			cur.requests += group.count ?? 0;
			cur.visits = (cur.visits ?? 0) + (group.sum?.visits ?? 0);
		} else {
			deviceMap.set(key, {
				kind: "device",
				key,
				requests: group.count ?? 0,
				visits: group.sum?.visits ?? 0,
				pageViews: null,
				bytes: null,
			});
		}
	}
	dims.push(...deviceMap.values());

	return { pages, errors, dims, truncated: rawPages.length >= PAGE_FETCH_LIMIT };
}

// ---- 取り込み ----

export type WaZoneIngestResult = {
	zone: string;
	dailyRange: { since: string; until: string } | null;
	dailyRows: number;
	detailDays: number;
	truncatedDays: string[];
	errors: string[];
};

export type WaIngestResult = {
	today: string;
	zones: WaZoneIngestResult[];
	ok: boolean;
};

function getToken(env: { CF_ANALYTICS_API_TOKEN?: string }): string {
	const token = (env.CF_ANALYTICS_API_TOKEN ?? process.env.CF_ANALYTICS_API_TOKEN)?.trim();
	if (!token) throw new CloudflareAnalyticsConfigError("CF_ANALYTICS_API_TOKEN が未設定です");
	return token;
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

async function ingestZone(
	db: D1Database,
	apiToken: string,
	zone: CfZoneSummary,
	today: string,
	backfill: boolean,
	now: Date,
): Promise<WaZoneIngestResult> {
	const result: WaZoneIngestResult = {
		zone: zone.name,
		dailyRange: null,
		dailyRows: 0,
		detailDays: 0,
		truncatedDays: [],
		errors: [],
	};
	const yesterday = shiftUtcDate(today, -1);
	const oldestDaily = shiftUtcDate(today, -WA_DAILY_MAX_BACK_DAYS);
	const recent = shiftUtcDate(today, -WA_REFETCH_RECENT_DAYS);

	// 日次: 保存済みの最終日の翌日（直近 3 日は毎回取り直す）〜昨日。未保存・backfill なら 363 日前から
	try {
		const latest = backfill ? null : await getLatestDailyDate(db, zone.id);
		let since = latest ? shiftUtcDate(latest, 1) : oldestDaily;
		if (since > recent) since = recent;
		if (since < oldestDaily) since = oldestDaily;
		if (since <= yesterday) {
			const rows = await fetchDailyRows(apiToken, zone.id, since, yesterday);
			const finalBefore = shiftUtcDate(utcDateKey(now), -1);
			await upsertDailyRows(db, zone, rows, finalBefore);
			result.dailyRange = { since, until: yesterday };
			result.dailyRows = rows.length;
		}
	} catch (error) {
		result.errors.push(`daily: ${errorText(error)}`);
	}

	// ページ詳細: 29 日前〜昨日のうち未取得の日と、直近 3 日（backfill は全日）
	const detailSince = shiftUtcDate(today, -WA_DETAIL_MAX_BACK_DAYS);
	let fetched = new Set<string>();
	try {
		fetched = backfill ? new Set() : await listDetailFetchedDates(db, zone.id, detailSince, yesterday);
	} catch (error) {
		result.errors.push(`detail-list: ${errorText(error)}`);
	}
	for (const date of listUtcDates(detailSince, yesterday)) {
		if (fetched.has(date) && date < recent) continue;
		try {
			const detail = await fetchDetailWindow(
				apiToken,
				zone.id,
				utcDayStartIso(date),
				utcDayStartIso(shiftUtcDate(date, 1)),
			);
			await replaceDailyDetail(db, zone, date, detail);
			result.detailDays += 1;
			if (detail.truncated) result.truncatedDays.push(date);
		} catch (error) {
			result.errors.push(`detail ${date}: ${errorText(error)}`);
		}
	}
	return result;
}

/** 全ゾーンの日次取り込み。backfill=true なら保存済みも含めて取れる範囲を全部取り直す */
export async function runWebAnalyticsIngest(
	env: CloudflareEnv & { DB: D1Database },
	options: { backfill?: boolean; now?: Date } = {},
): Promise<WaIngestResult> {
	const now = options.now ?? new Date();
	const today = utcDateKey(now);
	const apiToken = getToken(env);
	const zones = await resolveAnalyticsZones(env);
	const results: WaZoneIngestResult[] = [];
	for (const zone of zones) {
		results.push(await ingestZone(env.DB, apiToken, zone, today, options.backfill ?? false, now));
	}
	const accountId = (env.CF_ACCOUNT_ID ?? process.env.CF_ACCOUNT_ID)?.trim() ?? "";
	for (const zone of listPagesHostZones(env)) {
		if (!accountId) {
			results.push({
				zone: zone.name,
				dailyRange: null,
				dailyRows: 0,
				detailDays: 0,
				truncatedDays: [],
				errors: ["CF_ACCOUNT_ID が未設定です"],
			});
			continue;
		}
		results.push(
			await ingestPagesHostZone(
				env.DB,
				apiToken,
				accountId,
				zone,
				today,
				options.backfill ?? false,
				now,
			),
		);
	}
	return { today, zones: results, ok: results.every((zone) => zone.errors.length === 0) };
}
