import { isHtmlLikeClientRequestPath, CloudflareAnalyticsApiError, type CfZoneSummary } from "@/lib/cloudflare-analytics";
import type { WaDailyRow, WaDetail, WaDimRow, WaZoneIngestResult } from "@/lib/web-analytics-ingest";
import {
	getLatestDailyDate,
	listDetailFetchedDates,
	replaceDailyDetail,
	upsertDailyRows,
} from "@/lib/web-analytics-store";

/**
 * ゾーンを持たない Cloudflare Pages ホスト（*.pages.dev）の Web 分析。
 * アカウントの Analytics SQL（events.httpRequests）から、人のアクセス（eyeball）だけを集計する。
 * 保持は約 32 日。日の始まりが保持を超えないよう、さかのぼりは 29 日。
 */

/** 未設定のときに入れるホスト */
export const DEFAULT_PAGES_ANALYTICS_HOSTS = ["kurayoshi-climb.pages.dev"];

/** SQL の保持（32 日）に対して、UTC 日の始まりが範囲外にならない日数 */
export const PAGES_HOST_MAX_BACK_DAYS = 29;

const SQL_GROUP_LIMIT = 10000;
const TOP_PAGES_PER_DAY = 100;
const TOP_ERRORS_PER_DAY = 30;
const REFETCH_RECENT_DAYS = 3;

export const PAGES_HOST_NOTE =
	"Cloudflare Pages のホストです。ゾーンの日次集計ではなく、アカウントの HTTP リクエストのうち人のアクセス（eyeball）だけを集計しています。ページビューは HTML っぽいパスのリクエスト数です。ユニーク訪問者・訪問数・国・端末は取れません。Cloudflare 側の保持は約 31 日で、それより前は蓄積した日だけです。";

const HOST_PATTERN =
	/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export type PagesHostGroup = {
	day: string;
	path: string;
	status: number;
	requests: number;
	bytes: number;
};

export type PagesHostLiveSource = {
	dailyMaxBackDays: number;
	detailMaxBackDays: number;
	fetchDailyRows: (since: string, until: string) => Promise<WaDailyRow[]>;
	fetchDetailWindow: (since: string, until: string) => Promise<WaDetail>;
	wasTruncated: () => boolean;
};

function shiftUtcDate(key: string, days: number): string {
	const base = Date.parse(`${key}T00:00:00.000Z`);
	return new Date(base + days * 86_400_000).toISOString().slice(0, 10);
}

function utcDateKey(date: Date = new Date()): string {
	return date.toISOString().slice(0, 10);
}

function listUtcDates(since: string, until: string): string[] {
	const out: string[] = [];
	for (let key = since; key <= until; key = shiftUtcDate(key, 1)) out.push(key);
	return out;
}

function num(value: unknown): number {
	const parsed = Number(value ?? 0);
	return Number.isFinite(parsed) ? parsed : 0;
}

function dayKey(value: unknown): string {
	const match = String(value ?? "").match(/^(\d{4}-\d{2}-\d{2})/);
	return match?.[1] ?? "";
}

export function pagesHostZoneId(host: string): string {
	return `pages-host:${host}`;
}

export function isPagesHostZone(zone: CfZoneSummary): boolean {
	return zone.id.startsWith("pages-host:");
}

/** 未設定なら既定ホスト。空文字は追加しない（明示的にオフ） */
export function listPagesAnalyticsHosts(env: { CF_ANALYTICS_PAGES_HOSTS?: string }): string[] {
	const raw = env.CF_ANALYTICS_PAGES_HOSTS ?? process.env.CF_ANALYTICS_PAGES_HOSTS;
	if (raw === undefined) return [...DEFAULT_PAGES_ANALYTICS_HOSTS];
	const hosts: string[] = [];
	for (const part of raw.split(",")) {
		const host = part.trim().toLowerCase();
		if (!host || !HOST_PATTERN.test(host)) continue;
		if (!hosts.includes(host)) hosts.push(host);
	}
	return hosts;
}

export function listPagesHostZones(env: { CF_ANALYTICS_PAGES_HOSTS?: string }): CfZoneSummary[] {
	return listPagesAnalyticsHosts(env).map((host) => ({
		id: pagesHostZoneId(host),
		name: host,
		status: "active",
	}));
}

function assertAccountId(accountId: string): string {
	const id = accountId.trim().toLowerCase();
	if (!/^[a-f0-9]{32}$/.test(id)) {
		throw new CloudflareAnalyticsApiError(
			"CF_ACCOUNT_ID が未設定です。Pages ホストの分析にはアカウント ID が必要です。",
		);
	}
	return id;
}

function assertHost(host: string): string {
	const normalized = host.trim().toLowerCase();
	if (!HOST_PATTERN.test(normalized)) {
		throw new CloudflareAnalyticsApiError(`Pages ホスト名が不正です: ${host}`);
	}
	return normalized;
}

function assertDate(value: string): string {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
		throw new CloudflareAnalyticsApiError(`日付が不正です: ${value}`);
	}
	return value;
}

export async function queryPagesHostGroups(
	apiToken: string,
	accountId: string,
	host: string,
	since: string,
	until: string,
): Promise<{ groups: PagesHostGroup[]; truncated: boolean }> {
	const account = assertAccountId(accountId);
	const normalizedHost = assertHost(host);
	const sinceDate = assertDate(since);
	const untilDate = assertDate(until);
	if (untilDate < sinceDate) return { groups: [], truncated: false };

	const response = await fetch(
		`https://api.cloudflare.com/client/v4/accounts/${account}/analytics/sql`,
		{
			method: "POST",
			headers: {
				Authorization: `Bearer ${apiToken}`,
				"Content-Type": "application/json",
				Accept: "application/json",
			},
			body: JSON.stringify({
				query: `
SELECT toDate(timestamp) AS day,
       clientRequestPath AS path,
       edgeResponseStatus AS status,
       COUNT(*) AS requests,
       SUM(edgeResponseBytes) AS bytes
FROM events.httpRequests
WHERE timestamp >= $since
  AND timestamp < $until
  AND clientRequestHttpHost = $host
  AND requestSource = 'eyeball'
GROUP BY day, path, status
ORDER BY requests DESC
LIMIT ${SQL_GROUP_LIMIT}`,
				params: {
					since: `${sinceDate}T00:00:00Z`,
					until: `${shiftUtcDate(untilDate, 1)}T00:00:00Z`,
					host: normalizedHost,
				},
			}),
		},
	);
	const text = await response.text();
	if (!response.ok) {
		if (response.status === 403) {
			throw new CloudflareAnalyticsApiError(
				"アカウントの HTTP 分析を読む権限がありません。CF_ANALYTICS_API_TOKEN に Account Analytics Read を追加してください。",
			);
		}
		const message = text.trim().startsWith("{")
			? `Cloudflare SQL error (${response.status})`
			: text.trim().slice(0, 400) || `Cloudflare SQL error (${response.status})`;
		throw new CloudflareAnalyticsApiError(message);
	}
	const payload = JSON.parse(text) as { data?: Record<string, unknown>[] };
	const groups: PagesHostGroup[] = [];
	for (const row of payload.data ?? []) {
		const day = dayKey(row.day);
		if (!day) continue;
		const path = String(row.path ?? "").trim() || "/";
		groups.push({
			day,
			path,
			status: num(row.status),
			requests: num(row.requests),
			bytes: num(row.bytes),
		});
	}
	return { groups, truncated: (payload.data?.length ?? 0) >= SQL_GROUP_LIMIT };
}

export function groupsToDailyRows(groups: PagesHostGroup[]): WaDailyRow[] {
	const byDay = new Map<string, PagesHostGroup[]>();
	for (const group of groups) {
		const list = byDay.get(group.day) ?? [];
		list.push(group);
		byDay.set(group.day, list);
	}
	return [...byDay.entries()]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([day, rows]) => {
			let requests = 0;
			let bytes = 0;
			let pageViews = 0;
			let status2xx = 0;
			let status3xx = 0;
			let status4xx = 0;
			let status5xx = 0;
			const statusTotals = new Map<string, number>();
			for (const row of rows) {
				requests += row.requests;
				bytes += row.bytes;
				if (isHtmlLikeClientRequestPath(row.path)) pageViews += row.requests;
				if (row.status >= 500) status5xx += row.requests;
				else if (row.status >= 400) status4xx += row.requests;
				else if (row.status >= 300) status3xx += row.requests;
				else status2xx += row.requests;
				const key = String(row.status);
				statusTotals.set(key, (statusTotals.get(key) ?? 0) + row.requests);
			}
			const dims: WaDimRow[] = [...statusTotals.entries()].map(([key, count]) => ({
				kind: "status",
				key,
				requests: count,
				visits: null,
				pageViews: null,
				bytes: null,
			}));
			return {
				date: day,
				requests,
				pageViews,
				bytes,
				cachedRequests: 0,
				cachedBytes: 0,
				threats: 0,
				uniques: 0,
				status2xx,
				status3xx,
				status4xx,
				status5xx,
				dims,
			};
		});
}

export function groupsToDetail(
	host: string,
	groups: PagesHostGroup[],
	options: { pageLimit?: number | null; errorLimit?: number | null } = {},
): WaDetail {
	const pageLimit = options.pageLimit === undefined ? TOP_PAGES_PER_DAY : options.pageLimit;
	const errorLimit = options.errorLimit === undefined ? TOP_ERRORS_PER_DAY : options.errorLimit;
	const pages = new Map<string, { host: string; path: string; requests: number; visits: number }>();
	const errors = new Map<string, { host: string; path: string; status: number; requests: number }>();
	let hostRequests = 0;
	let hostBytes = 0;

	for (const group of groups) {
		hostRequests += group.requests;
		hostBytes += group.bytes;
		if (isHtmlLikeClientRequestPath(group.path)) {
			const key = `${host}\u0000${group.path}`;
			const current = pages.get(key);
			if (current) current.requests += group.requests;
			else pages.set(key, { host, path: group.path, requests: group.requests, visits: 0 });
		}
		if (group.status >= 400) {
			const key = `${host}\u0000${group.path}\u0000${group.status}`;
			const current = errors.get(key);
			if (current) current.requests += group.requests;
			else errors.set(key, { host, path: group.path, status: group.status, requests: group.requests });
		}
	}

	let pageRows = [...pages.values()].sort((a, b) => b.requests - a.requests);
	if (pageLimit !== null) pageRows = pageRows.slice(0, pageLimit);
	let errorRows = [...errors.values()].sort((a, b) => b.requests - a.requests);
	if (errorLimit !== null) errorRows = errorRows.slice(0, errorLimit);

	const dims: WaDimRow[] = [];
	if (hostRequests > 0) {
		dims.push({
			kind: "host",
			key: host,
			requests: hostRequests,
			visits: null,
			pageViews: null,
			bytes: hostBytes,
		});
	}
	return { pages: pageRows, errors: errorRows, dims, truncated: false };
}

export function createPagesHostLiveSource(
	apiToken: string,
	accountId: string,
	host: string,
): PagesHostLiveSource {
	let truncated = false;
	const cache = new Map<string, Promise<PagesHostGroup[]>>();
	const load = (since: string, until: string) => {
		const key = `${since}|${until}`;
		let pending = cache.get(key);
		if (!pending) {
			pending = queryPagesHostGroups(apiToken, accountId, host, since, until).then((result) => {
				if (result.truncated) truncated = true;
				return result.groups;
			});
			cache.set(key, pending);
		}
		return pending;
	};
	return {
		dailyMaxBackDays: PAGES_HOST_MAX_BACK_DAYS,
		detailMaxBackDays: PAGES_HOST_MAX_BACK_DAYS,
		wasTruncated: () => truncated,
		fetchDailyRows: async (since, until) => groupsToDailyRows(await load(since, until)),
		fetchDetailWindow: async (since, until) =>
			groupsToDetail(host, await load(since, until), { pageLimit: null, errorLimit: null }),
	};
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** 1 ホストを日次テーブルへ入れる。since〜until は UTC 日（含む） */
export async function ingestPagesHostZone(
	db: D1Database,
	apiToken: string,
	accountId: string,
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
	const host = zone.name;
	const yesterday = shiftUtcDate(today, -1);
	const oldest = shiftUtcDate(today, -PAGES_HOST_MAX_BACK_DAYS);
	const recent = shiftUtcDate(today, -REFETCH_RECENT_DAYS);

	let dailySince = oldest;
	try {
		const latest = backfill ? null : await getLatestDailyDate(db, zone.id);
		dailySince = latest ? shiftUtcDate(latest, 1) : oldest;
		if (dailySince > recent) dailySince = recent;
		if (dailySince < oldest) dailySince = oldest;
	} catch (error) {
		result.errors.push(`daily-range: ${errorText(error)}`);
		return result;
	}

	const detailSince = oldest;
	let fetched = new Set<string>();
	try {
		fetched = backfill ? new Set() : await listDetailFetchedDates(db, zone.id, detailSince, yesterday);
	} catch (error) {
		result.errors.push(`detail-list: ${errorText(error)}`);
	}
	const detailDates = listUtcDates(detailSince, yesterday).filter(
		(date) => backfill || !fetched.has(date) || date >= recent,
	);
	const querySince = dailySince < (detailDates[0] ?? dailySince) ? dailySince : (detailDates[0] ?? dailySince);
	if (querySince > yesterday && dailySince > yesterday) return result;

	let groups: PagesHostGroup[] = [];
	let truncated = false;
	try {
		const queried = await queryPagesHostGroups(
			apiToken,
			accountId,
			host,
			querySince < oldest ? oldest : querySince,
			yesterday,
		);
		groups = queried.groups;
		truncated = queried.truncated;
	} catch (error) {
		result.errors.push(`sql: ${errorText(error)}`);
		return result;
	}

	if (dailySince <= yesterday) {
		try {
			const rows = groupsToDailyRows(groups).filter((row) => row.date >= dailySince && row.date <= yesterday);
			const finalBefore = shiftUtcDate(utcDateKey(now), -1);
			await upsertDailyRows(db, zone, rows, finalBefore);
			result.dailyRange = { since: dailySince, until: yesterday };
			result.dailyRows = rows.length;
		} catch (error) {
			result.errors.push(`daily: ${errorText(error)}`);
		}
	}

	for (const date of detailDates) {
		try {
			const detail = groupsToDetail(
				host,
				groups.filter((group) => group.day === date),
				{ pageLimit: TOP_PAGES_PER_DAY, errorLimit: TOP_ERRORS_PER_DAY },
			);
			detail.truncated = truncated;
			await replaceDailyDetail(db, zone, date, detail);
			result.detailDays += 1;
			if (truncated) result.truncatedDays.push(date);
		} catch (error) {
			result.errors.push(`detail ${date}: ${errorText(error)}`);
		}
	}
	return result;
}
