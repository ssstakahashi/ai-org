import {
	shiftUtcDate,
	utcDateKey,
	utcDayStartIso,
	WA_DAILY_MAX_BACK_DAYS,
	WA_DETAIL_MAX_BACK_DAYS,
} from "@/lib/web-analytics-ingest";
import {
	isHtmlLikeClientRequestPath,
	type CfZoneSummary,
	type CfZoneTrafficDay,
} from "@/lib/cloudflare-analytics";

/**
 * Web分析ページ用の追加データ（日次のステータス内訳、ページ別の今期・比較期間、端末・国別）。
 * 既存の cloudflare-analytics.ts の取得はそのまま使い、ここでは追加の GraphQL だけを投げる。
 * Cloudflare 側に無いデータ（参照元など）は扱わない。
 */

const GRAPHQL_URL = "https://api.cloudflare.com/client/v4/graphql";

/** ホスト名 + パス別の取得件数（今期・比較期間それぞれ） */
const HOST_PATH_FETCH_LIMIT = 400;
/** 4xx/5xx のパス上位の取得件数 */
const ERROR_PATH_FETCH_LIMIT = 60;

export type CfStatusTotals = {
	/** 2xx・3xx */
	ok: number;
	/** 4xx */
	clientError: number;
	/** 5xx */
	serverError: number;
};

export type CfInsightDay = CfZoneTrafficDay &
	CfStatusTotals & {
		/** その日のユニーク訪問者（日をまたいで足せない） */
		uniques?: number;
	};

export type CfHostPathGroup = {
	count: number;
	sum: { visits: number } | null;
	dimensions: { clientRequestHTTPHost: string; clientRequestPath: string };
};

export type CfPageTraffic = {
	host: string;
	path: string;
	requests: number;
	visits: number;
};

export type CfPageChange = CfPageTraffic & {
	previousRequests: number;
	previousVisits: number;
};

export type CfErrorPath = {
	host: string;
	path: string;
	status: number;
	requests: number;
};

export type CfBreakdownRow = {
	label: string;
	requests: number;
	/** 国別（日次集計の countryMap）は訪問数が無いので null */
	visits: number | null;
};

export type CfDateSpan = { since: string; until: string };

export type CfPageComparison =
	| { mode: "previous"; current: CfDateSpan; previous: CfDateSpan }
	| { mode: "halves"; current: CfDateSpan; previous: CfDateSpan }
	| { mode: "unavailable" };

export type CfZoneInsights = {
	zone: CfZoneSummary;
	/** 今期の日次（古い順） */
	days: CfInsightDay[];
	/** 前期の日次（古い順）。データが無い日は含まない */
	previousDays: CfInsightDay[];
	/** 前期が期間ぶん揃っているか */
	previousComplete: boolean;
	pageComparison: CfPageComparison;
	/** ページ別の今期 vs 比較期間（前期、または期間の前半） */
	pages: CfPageChange[];
	/** 今期全体のページ別（人気ページ用） */
	topPages: CfPageTraffic[];
	errorPaths: CfErrorPath[];
	devices: CfBreakdownRow[];
	countries: CfBreakdownRow[];
	hosts: CfBreakdownRow[];
	/** stored = 過去日は蓄積データ + 今日は直接取得 / live = すべて Cloudflare から直接 */
	source: "stored" | "live";
	/** ページ別などの詳細が使える最初の日（UTC）。null は期間の初日から */
	detailSince: string | null;
	/** 画面に出す注記 */
	notes: string[];
	/** Pages ホストなど、ユニーク訪問者が取れないとき true */
	omitUniques?: boolean;
	/** ページ別の訪問数が取れないとき true */
	omitVisits?: boolean;
};

export type CfWebAnalyticsInsights = {
	rangeDays: number;
	zones: CfZoneInsights[];
	/** 追加取得で失敗したもの（画面に注記する） */
	warnings: string[];
};

type StatusMapEntry = { edgeResponseStatus: number; requests: number };

// 日付は Cloudflare の日次集計と同じ UTC 日
function dateKeyShift(key: string, days: number): string {
	return shiftUtcDate(key, days);
}

function dayStartIso(key: string): string {
	return utcDayStartIso(key);
}

function classifyStatus(status: number): keyof CfStatusTotals {
	if (status >= 500) return "serverError";
	if (status >= 400) return "clientError";
	return "ok";
}

async function graphql<T>(
	apiToken: string,
	query: string,
	variables: Record<string, unknown>,
): Promise<T> {
	const response = await fetch(GRAPHQL_URL, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${apiToken}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify({ query, variables }),
	});
	const payload = (await response.json()) as {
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

const DAILY_STATUS_QUERY = `
query ZoneDailyStatus($zoneTag: string, $since: Date, $until: Date) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      httpRequests1dGroups(
        limit: 1000
        filter: { date_geq: $since, date_leq: $until }
        orderBy: [date_ASC]
      ) {
        dimensions { date }
        sum {
          requests
          pageViews
          bytes
          responseStatusMap { edgeResponseStatus requests }
        }
      }
    }
  }
}
`;

type DailyStatusResult = {
	viewer: {
		zones: {
			httpRequests1dGroups: {
				dimensions: { date: string };
				sum: {
					requests: number;
					pageViews: number;
					bytes: number;
					responseStatusMap?: StatusMapEntry[] | null;
				};
			}[];
		}[];
	};
};

const ADAPTIVE_QUERY = `
query ZoneAdaptiveInsights(
  $zoneTag: String!
  $fullGeq: Time!
  $curGeq: Time!
  $cmpGeq: Time!
  $cmpLt: Time!
  $until: Time!
) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      curPages: httpRequestsAdaptiveGroups(
        limit: ${HOST_PATH_FETCH_LIMIT}
        orderBy: [count_DESC]
        filter: { datetime_geq: $curGeq, datetime_lt: $until, requestSource: "eyeball" }
      ) {
        count
        sum { visits }
        dimensions { clientRequestHTTPHost clientRequestPath }
      }
      cmpPages: httpRequestsAdaptiveGroups(
        limit: ${HOST_PATH_FETCH_LIMIT}
        orderBy: [count_DESC]
        filter: { datetime_geq: $cmpGeq, datetime_lt: $cmpLt, requestSource: "eyeball" }
      ) {
        count
        sum { visits }
        dimensions { clientRequestHTTPHost clientRequestPath }
      }
      fullPages: httpRequestsAdaptiveGroups(
        limit: ${HOST_PATH_FETCH_LIMIT}
        orderBy: [count_DESC]
        filter: { datetime_geq: $fullGeq, datetime_lt: $until, requestSource: "eyeball" }
      ) {
        count
        sum { visits }
        dimensions { clientRequestHTTPHost clientRequestPath }
      }
      errors: httpRequestsAdaptiveGroups(
        limit: ${ERROR_PATH_FETCH_LIMIT}
        orderBy: [count_DESC]
        filter: {
          datetime_geq: $curGeq
          datetime_lt: $until
          requestSource: "eyeball"
          edgeResponseStatus_geq: 400
        }
      ) {
        count
        dimensions { clientRequestHTTPHost clientRequestPath edgeResponseStatus }
      }
      devices: httpRequestsAdaptiveGroups(
        limit: 10
        orderBy: [count_DESC]
        filter: { datetime_geq: $fullGeq, datetime_lt: $until, requestSource: "eyeball" }
      ) {
        count
        sum { visits }
        dimensions { clientDeviceType }
      }
      countries: httpRequestsAdaptiveGroups(
        limit: 10
        orderBy: [count_DESC]
        filter: { datetime_geq: $fullGeq, datetime_lt: $until, requestSource: "eyeball" }
      ) {
        count
        sum { visits }
        dimensions { clientCountryName }
      }
      hosts: httpRequestsAdaptiveGroups(
        limit: 15
        orderBy: [count_DESC]
        filter: { datetime_geq: $fullGeq, datetime_lt: $until, requestSource: "eyeball" }
      ) {
        count
        sum { visits }
        dimensions { clientRequestHTTPHost }
      }
    }
  }
}
`;

type AdaptiveGroup<D> = { count: number; sum?: { visits: number } | null; dimensions: D };

type AdaptiveResult = {
	viewer: {
		zones: {
			curPages: CfHostPathGroup[];
			fullPages: CfHostPathGroup[];
			cmpPages: CfHostPathGroup[];
			errors: AdaptiveGroup<{
				clientRequestHTTPHost: string;
				clientRequestPath: string;
				edgeResponseStatus: number;
			}>[];
			devices: AdaptiveGroup<{ clientDeviceType: string }>[];
			countries: AdaptiveGroup<{ clientCountryName: string }>[];
			hosts: AdaptiveGroup<{ clientRequestHTTPHost: string }>[];
		}[];
	};
};

function toPageRows(groups: CfHostPathGroup[]): Map<string, CfPageTraffic> {
	const map = new Map<string, CfPageTraffic>();
	for (const group of groups) {
		const host = group.dimensions.clientRequestHTTPHost?.trim() ?? "";
		const path = group.dimensions.clientRequestPath ?? "";
		if (!path || !isHtmlLikeClientRequestPath(path)) continue;
		const key = `${host}\u0000${path}`;
		const existing = map.get(key);
		if (existing) {
			existing.requests += group.count ?? 0;
			existing.visits += group.sum?.visits ?? 0;
		} else {
			map.set(key, {
				host,
				path,
				requests: group.count ?? 0,
				visits: group.sum?.visits ?? 0,
			});
		}
	}
	return map;
}

export function mergePageComparison(
	current: CfHostPathGroup[],
	previous: CfHostPathGroup[],
): CfPageChange[] {
	const cur = toPageRows(current);
	const prev = toPageRows(previous);
	const keys = new Set([...cur.keys(), ...prev.keys()]);
	const rows: CfPageChange[] = [];
	for (const key of keys) {
		const c = cur.get(key);
		const p = prev.get(key);
		const base = c ?? p;
		if (!base) continue;
		rows.push({
			host: base.host,
			path: base.path,
			requests: c?.requests ?? 0,
			visits: c?.visits ?? 0,
			previousRequests: p?.requests ?? 0,
			previousVisits: p?.visits ?? 0,
		});
	}
	return rows.sort((a, b) => b.requests - a.requests);
}

function toBreakdown<D>(
	groups: AdaptiveGroup<D>[],
	pick: (dimensions: D) => string,
): CfBreakdownRow[] {
	return groups
		.map((group) => ({
			label: pick(group.dimensions)?.trim() || "（不明）",
			requests: group.count ?? 0,
			visits: group.sum?.visits ?? 0,
		}))
		.sort((a, b) => b.requests - a.requests);
}

const DEVICE_LABEL: Record<string, string> = {
	desktop: "デスクトップ",
	mobile: "モバイル",
	tablet: "タブレット",
};

export function deviceLabel(value: string): string {
	return DEVICE_LABEL[value] ?? value;
}

export type PeriodPlan = {
	today: string;
	currentSince: string;
	previousSince: string;
	previousUntil: string;
	/** adaptive（ホスト・パス別）の保持期間の目安。これより前は取れない */
	adaptiveOldest: string;
};

export function planPeriods(rangeDays: number, now = new Date()): PeriodPlan {
	const today = utcDateKey(now);
	const currentSince = dateKeyShift(today, -(rangeDays - 1));
	const previousUntil = dateKeyShift(currentSince, -1);
	const previousSince = dateKeyShift(previousUntil, -(rangeDays - 1));
	return {
		today,
		currentSince,
		previousSince,
		previousUntil,
		// Cloudflare の adaptive は約 4 週 3 日（31 日）前まで。日の始まりが範囲に入るよう 29 日前まで
		adaptiveOldest: dateKeyShift(today, -WA_DETAIL_MAX_BACK_DAYS),
	};
}

function sumStatus(entries: StatusMapEntry[] | null | undefined): CfStatusTotals {
	const totals: CfStatusTotals = { ok: 0, clientError: 0, serverError: 0 };
	for (const entry of entries ?? []) {
		totals[classifyStatus(entry.edgeResponseStatus)] += entry.requests ?? 0;
	}
	return totals;
}

async function fetchZoneInsights(
	apiToken: string,
	zone: CfZoneSummary,
	rangeDays: number,
	plan: PeriodPlan,
	warnings: string[],
): Promise<CfZoneInsights> {
	// 日次集計は 1 回で 52 週まで
	const dailyOldest = dateKeyShift(plan.today, -WA_DAILY_MAX_BACK_DAYS);
	const dailyPromise = graphql<DailyStatusResult>(apiToken, DAILY_STATUS_QUERY, {
		zoneTag: zone.id,
		since: plan.previousSince < dailyOldest ? dailyOldest : plan.previousSince,
		until: plan.today,
	});

	// ページ別の比較: 前期ぶんまで adaptive の保持期間内なら「前期比」、無理なら「期間の前半 vs 後半」
	let comparison: CfPageComparison;
	let curGeq: string;
	let cmpGeq: string;
	let cmpLt: string;
	if (plan.previousSince >= plan.adaptiveOldest) {
		comparison = {
			mode: "previous",
			current: { since: plan.currentSince, until: plan.today },
			previous: { since: plan.previousSince, until: plan.previousUntil },
		};
		curGeq = dayStartIso(plan.currentSince);
		cmpGeq = dayStartIso(plan.previousSince);
		cmpLt = dayStartIso(plan.currentSince);
	} else {
		const half = Math.floor(rangeDays / 2);
		const secondHalfSince = dateKeyShift(plan.today, -(half - 1));
		const firstHalfUntil = dateKeyShift(secondHalfSince, -1);
		if (plan.currentSince >= plan.adaptiveOldest && half >= 1) {
			comparison = {
				mode: "halves",
				current: { since: secondHalfSince, until: plan.today },
				previous: { since: plan.currentSince, until: firstHalfUntil },
			};
			curGeq = dayStartIso(secondHalfSince);
			cmpGeq = dayStartIso(plan.currentSince);
			cmpLt = dayStartIso(secondHalfSince);
		} else {
			comparison = { mode: "unavailable" };
			curGeq = dayStartIso(plan.currentSince);
			cmpGeq = curGeq;
			cmpLt = curGeq;
		}
	}

	const adaptivePromise = graphql<AdaptiveResult>(apiToken, ADAPTIVE_QUERY, {
		zoneTag: zone.id,
		fullGeq: dayStartIso(plan.currentSince),
		curGeq,
		cmpGeq,
		cmpLt,
		until: dayStartIso(dateKeyShift(plan.today, 1)),
	});

	const [dailyResult, adaptiveResult] = await Promise.allSettled([dailyPromise, adaptivePromise]);

	let allDays: CfInsightDay[] = [];
	if (dailyResult.status === "fulfilled") {
		const groups = dailyResult.value.viewer.zones[0]?.httpRequests1dGroups ?? [];
		allDays = groups.map((group) => ({
			date: group.dimensions.date,
			requests: group.sum.requests ?? 0,
			pageViews: group.sum.pageViews ?? 0,
			bytes: group.sum.bytes ?? 0,
			...sumStatus(group.sum.responseStatusMap),
		}));
	} else {
		warnings.push(`${zone.name}: 日次データの追加取得に失敗しました`);
	}

	const days = allDays.filter((day) => day.date >= plan.currentSince);
	const previousDays = allDays.filter(
		(day) => day.date >= plan.previousSince && day.date <= plan.previousUntil,
	);

	let pages: CfPageChange[] = [];
	let topPages: CfPageTraffic[] = [];
	let errorPaths: CfErrorPath[] = [];
	let devices: CfBreakdownRow[] = [];
	let countries: CfBreakdownRow[] = [];
	let hosts: CfBreakdownRow[] = [];
	if (adaptiveResult.status === "fulfilled") {
		const data = adaptiveResult.value.viewer.zones[0];
		if (data) {
			pages = mergePageComparison(
				data.curPages ?? [],
				comparison.mode === "unavailable" ? [] : (data.cmpPages ?? []),
			);
			topPages = [...toPageRows(data.fullPages ?? []).values()].sort(
				(a, b) => b.requests - a.requests,
			);
			errorPaths = (data.errors ?? []).map((group) => ({
				host: group.dimensions.clientRequestHTTPHost ?? "",
				path: group.dimensions.clientRequestPath ?? "",
				status: group.dimensions.edgeResponseStatus ?? 0,
				requests: group.count ?? 0,
			}));
			devices = toBreakdown(data.devices ?? [], (d) => deviceLabel(d.clientDeviceType));
			countries = toBreakdown(data.countries ?? [], (d) => d.clientCountryName);
			hosts = toBreakdown(data.hosts ?? [], (d) => d.clientRequestHTTPHost);
		}
	} else {
		warnings.push(`${zone.name}: ページ別・端末別などの追加取得に失敗しました`);
	}

	return {
		zone,
		days,
		previousDays,
		previousComplete: previousDays.length >= rangeDays,
		pageComparison: comparison,
		pages,
		topPages,
		errorPaths,
		devices,
		countries,
		hosts,
		source: "live",
		detailSince: null,
		notes: [],
	};
}

/** 蓄積データが無いゾーン用: 従来どおり Cloudflare から直接取得 */
export async function fetchZoneInsightsLive(
	apiToken: string,
	zone: CfZoneSummary,
	rangeDays: number,
	warnings: string[],
	now = new Date(),
): Promise<CfZoneInsights> {
	return fetchZoneInsights(apiToken, zone, rangeDays, planPeriods(rangeDays, now), warnings);
}

export async function fetchWebAnalyticsInsights(
	env: { CF_ANALYTICS_API_TOKEN?: string },
	zones: CfZoneSummary[],
	rangeDays: number,
): Promise<CfWebAnalyticsInsights> {
	const apiToken = (env.CF_ANALYTICS_API_TOKEN ?? process.env.CF_ANALYTICS_API_TOKEN)?.trim();
	const warnings: string[] = [];
	if (!apiToken) {
		return { rangeDays, zones: [], warnings: ["CF_ANALYTICS_API_TOKEN が未設定です"] };
	}
	const plan = planPeriods(rangeDays);
	const results = await Promise.all(
		zones.map((zone) => fetchZoneInsights(apiToken, zone, rangeDays, plan, warnings)),
	);
	return { rangeDays, zones: results, warnings };
}

export type TrafficTotals = {
	requests: number;
	pageViews: number;
	bytes: number;
} & CfStatusTotals;

export function sumInsightDays(days: CfInsightDay[]): TrafficTotals {
	return days.reduce<TrafficTotals>(
		(acc, day) => ({
			requests: acc.requests + day.requests,
			pageViews: acc.pageViews + day.pageViews,
			bytes: acc.bytes + day.bytes,
			ok: acc.ok + day.ok,
			clientError: acc.clientError + day.clientError,
			serverError: acc.serverError + day.serverError,
		}),
		{ requests: 0, pageViews: 0, bytes: 0, ok: 0, clientError: 0, serverError: 0 },
	);
}

/** 前期比（%）。前期が 0 なら null */
export function percentChange(current: number, previous: number): number | null {
	if (previous <= 0) return null;
	return ((current - previous) / previous) * 100;
}
