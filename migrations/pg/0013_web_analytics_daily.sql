-- Web分析: Cloudflare のトラフィックを日ごとに蓄積する（v0.0.105）。
-- 日付は Cloudflare の日次集計と同じ UTC 日（YYYY-MM-DD）。
-- 取り込みは scripts/run-cron.ts web-analytics（systemd ユーザータイマー 毎日 09:30 JST）。
-- 同じ日を取り直したら上書き（upsert）。内訳・ページ・エラーはその日の行を入れ替える。

CREATE TABLE IF NOT EXISTS web_analytics_daily (
	zone_id TEXT NOT NULL,
	date TEXT NOT NULL,
	zone_name TEXT NOT NULL,
	requests BIGINT NOT NULL DEFAULT 0,
	page_views BIGINT NOT NULL DEFAULT 0,
	bytes BIGINT NOT NULL DEFAULT 0,
	cached_requests BIGINT NOT NULL DEFAULT 0,
	cached_bytes BIGINT NOT NULL DEFAULT 0,
	threats BIGINT NOT NULL DEFAULT 0,
	uniques BIGINT NOT NULL DEFAULT 0,
	status_2xx BIGINT NOT NULL DEFAULT 0,
	status_3xx BIGINT NOT NULL DEFAULT 0,
	status_4xx BIGINT NOT NULL DEFAULT 0,
	status_5xx BIGINT NOT NULL DEFAULT 0,
	-- 日次集計（httpRequests1dGroups）を取り込んだ日時。NULL はページ詳細だけ先に入った行
	daily_fetched_at TEXT,
	-- 1 = 取り込み時点でその日が終わって 2 日以上たっていた（Cloudflare 側の集計が確定済みとみなす）
	is_final INTEGER NOT NULL DEFAULT 0,
	-- ページ・エラー・ホスト・端末（httpRequestsAdaptiveGroups、約 31 日で消える）を取り込んだ日時
	detail_fetched_at TEXT,
	updated_at TEXT NOT NULL DEFAULT (app_now()),
	PRIMARY KEY (zone_id, date)
);

CREATE INDEX IF NOT EXISTS idx_web_analytics_daily_date ON web_analytics_daily(date);

-- 日ごとの内訳。status / country / browser は日次集計の map（約 1 年さかのぼれる）、
-- host / device はページ詳細と同じ adaptive（サンプリング、人のアクセスのみ）。
CREATE TABLE IF NOT EXISTS web_analytics_daily_dim (
	zone_id TEXT NOT NULL,
	date TEXT NOT NULL,
	kind TEXT NOT NULL CHECK (kind IN ('status', 'country', 'browser', 'host', 'device')),
	key TEXT NOT NULL,
	requests BIGINT NOT NULL DEFAULT 0,
	visits BIGINT,
	page_views BIGINT,
	bytes BIGINT,
	PRIMARY KEY (zone_id, date, kind, key)
);

CREATE INDEX IF NOT EXISTS idx_web_analytics_daily_dim_zone_kind
	ON web_analytics_daily_dim(zone_id, kind, date);

-- 日ごとの HTML 系ページ上位 100（ホスト名 + パス）
CREATE TABLE IF NOT EXISTS web_analytics_daily_page (
	zone_id TEXT NOT NULL,
	date TEXT NOT NULL,
	host TEXT NOT NULL,
	path TEXT NOT NULL,
	requests BIGINT NOT NULL DEFAULT 0,
	visits BIGINT NOT NULL DEFAULT 0,
	PRIMARY KEY (zone_id, date, host, path)
);

-- 日ごとの 4xx / 5xx パス上位 30
CREATE TABLE IF NOT EXISTS web_analytics_daily_error (
	zone_id TEXT NOT NULL,
	date TEXT NOT NULL,
	host TEXT NOT NULL,
	path TEXT NOT NULL,
	status INTEGER NOT NULL,
	requests BIGINT NOT NULL DEFAULT 0,
	PRIMARY KEY (zone_id, date, host, path, status)
);
