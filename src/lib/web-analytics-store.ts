import type { CfZoneSummary } from "@/lib/cloudflare-analytics";
import type { WaDailyRow, WaDetail, WaDimRow } from "@/lib/web-analytics-ingest";

/**
 * Web分析の蓄積テーブル（migrations/pg/0013_web_analytics_daily.sql）の読み書き。
 * 日付は UTC 日（YYYY-MM-DD）。BIGINT / SUM は文字列で返るので Number() で数値にする。
 */

function num(value: unknown): number {
	const parsed = Number(value ?? 0);
	return Number.isFinite(parsed) ? parsed : 0;
}

function numOrNull(value: unknown): number | null {
	if (value === null || value === undefined) return null;
	return num(value);
}

const DAILY_UPSERT = `
INSERT INTO web_analytics_daily (
	zone_id, date, zone_name, requests, page_views, bytes, cached_requests, cached_bytes,
	threats, uniques, status_2xx, status_3xx, status_4xx, status_5xx,
	daily_fetched_at, is_final, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, datetime('now'))
ON CONFLICT (zone_id, date) DO UPDATE SET
	zone_name = excluded.zone_name,
	requests = excluded.requests,
	page_views = excluded.page_views,
	bytes = excluded.bytes,
	cached_requests = excluded.cached_requests,
	cached_bytes = excluded.cached_bytes,
	threats = excluded.threats,
	uniques = excluded.uniques,
	status_2xx = excluded.status_2xx,
	status_3xx = excluded.status_3xx,
	status_4xx = excluded.status_4xx,
	status_5xx = excluded.status_5xx,
	daily_fetched_at = excluded.daily_fetched_at,
	is_final = excluded.is_final,
	updated_at = excluded.updated_at
`;

const DIM_INSERT = `
INSERT INTO web_analytics_daily_dim (zone_id, date, kind, key, requests, visits, page_views, bytes)
VALUES (?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (zone_id, date, kind, key) DO UPDATE SET
	requests = excluded.requests,
	visits = excluded.visits,
	page_views = excluded.page_views,
	bytes = excluded.bytes
`;

function dimStatement(db: D1Database, zoneId: string, date: string, dim: WaDimRow) {
	return db
		.prepare(DIM_INSERT)
		.bind(zoneId, date, dim.kind, dim.key, dim.requests, dim.visits, dim.pageViews, dim.bytes);
}

/**
 * 日次合計を upsert し、status / country / browser の内訳をその日ぶん入れ替える。
 * finalBefore より前の日は is_final = 1。
 */
export async function upsertDailyRows(
	db: D1Database,
	zone: CfZoneSummary,
	rows: WaDailyRow[],
	finalBefore: string,
): Promise<void> {
	for (const row of rows) {
		await db.batch([
			db
				.prepare(DAILY_UPSERT)
				.bind(
					zone.id,
					row.date,
					zone.name,
					row.requests,
					row.pageViews,
					row.bytes,
					row.cachedRequests,
					row.cachedBytes,
					row.threats,
					row.uniques,
					row.status2xx,
					row.status3xx,
					row.status4xx,
					row.status5xx,
					row.date < finalBefore ? 1 : 0,
				),
			db
				.prepare(
					"DELETE FROM web_analytics_daily_dim WHERE zone_id = ? AND date = ? AND kind IN ('status', 'country', 'browser')",
				)
				.bind(zone.id, row.date),
			...row.dims.map((dim) => dimStatement(db, zone.id, row.date, dim)),
		]);
	}
}

/** その日のページ・エラー・host / device を入れ替え、detail_fetched_at を記録する */
export async function replaceDailyDetail(
	db: D1Database,
	zone: CfZoneSummary,
	date: string,
	detail: WaDetail,
): Promise<void> {
	await db.batch([
		db
			.prepare(
				`INSERT INTO web_analytics_daily (zone_id, date, zone_name, detail_fetched_at, updated_at)
				 VALUES (?, ?, ?, datetime('now'), datetime('now'))
				 ON CONFLICT (zone_id, date) DO UPDATE SET
					detail_fetched_at = excluded.detail_fetched_at,
					updated_at = excluded.updated_at`,
			)
			.bind(zone.id, date, zone.name),
		db.prepare("DELETE FROM web_analytics_daily_page WHERE zone_id = ? AND date = ?").bind(zone.id, date),
		db.prepare("DELETE FROM web_analytics_daily_error WHERE zone_id = ? AND date = ?").bind(zone.id, date),
		db
			.prepare(
				"DELETE FROM web_analytics_daily_dim WHERE zone_id = ? AND date = ? AND kind IN ('host', 'device')",
			)
			.bind(zone.id, date),
		...detail.pages.map((page) =>
			db
				.prepare(
					`INSERT INTO web_analytics_daily_page (zone_id, date, host, path, requests, visits)
					 VALUES (?, ?, ?, ?, ?, ?)
					 ON CONFLICT (zone_id, date, host, path) DO UPDATE SET
						requests = excluded.requests, visits = excluded.visits`,
				)
				.bind(zone.id, date, page.host, page.path, page.requests, page.visits),
		),
		...detail.errors.map((error) =>
			db
				.prepare(
					`INSERT INTO web_analytics_daily_error (zone_id, date, host, path, status, requests)
					 VALUES (?, ?, ?, ?, ?, ?)
					 ON CONFLICT (zone_id, date, host, path, status) DO UPDATE SET
						requests = excluded.requests`,
				)
				.bind(zone.id, date, error.host, error.path, error.status, error.requests),
		),
		...detail.dims.map((dim) => dimStatement(db, zone.id, date, dim)),
	]);
}

export async function getLatestDailyDate(db: D1Database, zoneId: string): Promise<string | null> {
	const row = await db
		.prepare(
			"SELECT MAX(date) AS latest FROM web_analytics_daily WHERE zone_id = ? AND daily_fetched_at IS NOT NULL",
		)
		.bind(zoneId)
		.first<{ latest: string | null }>();
	return row?.latest ?? null;
}

export async function listDetailFetchedDates(
	db: D1Database,
	zoneId: string,
	since: string,
	until: string,
): Promise<Set<string>> {
	const { results } = await db
		.prepare(
			"SELECT date FROM web_analytics_daily WHERE zone_id = ? AND date >= ? AND date <= ? AND detail_fetched_at IS NOT NULL",
		)
		.bind(zoneId, since, until)
		.all<{ date: string }>();
	return new Set((results ?? []).map((row) => row.date));
}

// ---- 画面用の読み出し ----

export type StoredDay = {
	date: string;
	requests: number;
	pageViews: number;
	bytes: number;
	uniques: number;
	ok: number;
	clientError: number;
	serverError: number;
	hasDaily: boolean;
	hasDetail: boolean;
};

export async function loadStoredDays(
	db: D1Database,
	zoneId: string,
	since: string,
	until: string,
): Promise<StoredDay[]> {
	const { results } = await db
		.prepare(
			`SELECT date, requests, page_views, bytes, uniques, status_2xx, status_3xx, status_4xx, status_5xx,
				daily_fetched_at, detail_fetched_at
			 FROM web_analytics_daily
			 WHERE zone_id = ? AND date >= ? AND date <= ?
			 ORDER BY date ASC`,
		)
		.bind(zoneId, since, until)
		.all<Record<string, unknown>>();
	return (results ?? []).map((row) => ({
		date: String(row.date),
		requests: num(row.requests),
		pageViews: num(row.page_views),
		bytes: num(row.bytes),
		uniques: num(row.uniques),
		ok: num(row.status_2xx) + num(row.status_3xx),
		clientError: num(row.status_4xx),
		serverError: num(row.status_5xx),
		hasDaily: row.daily_fetched_at !== null && row.daily_fetched_at !== undefined,
		hasDetail: row.detail_fetched_at !== null && row.detail_fetched_at !== undefined,
	}));
}

/** ゾーンの最古の日次・ページ詳細の日（無ければ null） */
export async function loadStoredCoverage(
	db: D1Database,
	zoneId: string,
): Promise<{ dailyOldest: string | null; detailOldest: string | null }> {
	const row = await db
		.prepare(
			`SELECT
				MIN(CASE WHEN daily_fetched_at IS NOT NULL THEN date END) AS daily_oldest,
				MIN(CASE WHEN detail_fetched_at IS NOT NULL THEN date END) AS detail_oldest
			 FROM web_analytics_daily WHERE zone_id = ?`,
		)
		.bind(zoneId)
		.first<{ daily_oldest: string | null; detail_oldest: string | null }>();
	return { dailyOldest: row?.daily_oldest ?? null, detailOldest: row?.detail_oldest ?? null };
}

export type StoredPage = { host: string; path: string; requests: number; visits: number };
export type StoredError = { host: string; path: string; status: number; requests: number };
export type StoredDim = { key: string; requests: number; visits: number | null; bytes: number | null };

export async function loadStoredPages(
	db: D1Database,
	zoneId: string,
	since: string,
	until: string,
): Promise<StoredPage[]> {
	if (since > until) return [];
	const { results } = await db
		.prepare(
			`SELECT host, path, SUM(requests) AS requests, SUM(visits) AS visits
			 FROM web_analytics_daily_page
			 WHERE zone_id = ? AND date >= ? AND date <= ?
			 GROUP BY host, path`,
		)
		.bind(zoneId, since, until)
		.all<Record<string, unknown>>();
	return (results ?? []).map((row) => ({
		host: String(row.host ?? ""),
		path: String(row.path ?? ""),
		requests: num(row.requests),
		visits: num(row.visits),
	}));
}

export async function loadStoredErrors(
	db: D1Database,
	zoneId: string,
	since: string,
	until: string,
): Promise<StoredError[]> {
	if (since > until) return [];
	const { results } = await db
		.prepare(
			`SELECT host, path, status, SUM(requests) AS requests
			 FROM web_analytics_daily_error
			 WHERE zone_id = ? AND date >= ? AND date <= ?
			 GROUP BY host, path, status`,
		)
		.bind(zoneId, since, until)
		.all<Record<string, unknown>>();
	return (results ?? []).map((row) => ({
		host: String(row.host ?? ""),
		path: String(row.path ?? ""),
		status: num(row.status),
		requests: num(row.requests),
	}));
}

export async function loadStoredDims(
	db: D1Database,
	zoneId: string,
	kind: WaDimRow["kind"],
	since: string,
	until: string,
): Promise<StoredDim[]> {
	if (since > until) return [];
	const { results } = await db
		.prepare(
			`SELECT key, SUM(requests) AS requests, SUM(visits) AS visits, SUM(bytes) AS bytes
			 FROM web_analytics_daily_dim
			 WHERE zone_id = ? AND kind = ? AND date >= ? AND date <= ?
			 GROUP BY key`,
		)
		.bind(zoneId, kind, since, until)
		.all<Record<string, unknown>>();
	return (results ?? []).map((row) => ({
		key: String(row.key ?? ""),
		requests: num(row.requests),
		visits: numOrNull(row.visits),
		bytes: numOrNull(row.bytes),
	}));
}
