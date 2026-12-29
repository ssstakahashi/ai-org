-- 0014_market_research_sales.sql
-- 販売プラットフォーム調査・出品管理（BOOTH / note）

CREATE TABLE IF NOT EXISTS sales_platforms (
	code TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	enabled BOOLEAN NOT NULL DEFAULT TRUE,
	constraints JSONB NOT NULL DEFAULT '{}'::jsonb,
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS market_watch_queries (
	id TEXT PRIMARY KEY,
	platform TEXT NOT NULL REFERENCES sales_platforms(code),
	topic TEXT NOT NULL CHECK (topic IN ('agri', 'freelance', 'household', 'tax')),
	query TEXT NOT NULL,
	method TEXT NOT NULL CHECK (method IN ('search', 'category', 'tag')),
	url TEXT NOT NULL,
	sorts JSONB NOT NULL DEFAULT '[]'::jsonb,
	frequency TEXT NOT NULL DEFAULT 'weekly' CHECK (frequency IN ('weekly', 'monthly')),
	top_n INTEGER NOT NULL DEFAULT 20 CHECK (top_n > 0 AND top_n <= 200),
	enabled BOOLEAN NOT NULL DEFAULT TRUE,
	config_version INTEGER NOT NULL DEFAULT 1,
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_market_watch_queries_platform
	ON market_watch_queries (platform, enabled);

CREATE TABLE IF NOT EXISTS market_research_runs (
	id TEXT PRIMARY KEY,
	platform TEXT NOT NULL REFERENCES sales_platforms(code),
	week TEXT NOT NULL,
	run_type TEXT NOT NULL CHECK (run_type IN ('weekly', 'manual')),
	status TEXT NOT NULL DEFAULT 'running'
		CHECK (status IN ('running', 'completed', 'partial', 'failed', 'cancelled')),
	stage TEXT NOT NULL DEFAULT 'collecting'
		CHECK (stage IN ('collecting', 'analyzing', 'reporting', 'done')),
	progress JSONB NOT NULL DEFAULT '{"queries_done":0,"queries_total":0,"completed_query_ids":[]}'::jsonb,
	config_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
	started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	finished_at TIMESTAMPTZ,
	lease JSONB NOT NULL DEFAULT '{}'::jsonb,
	summary TEXT NOT NULL DEFAULT '',
	errors JSONB NOT NULL DEFAULT '[]'::jsonb,
	created_by TEXT NOT NULL,
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_market_research_runs_weekly
	ON market_research_runs (platform, week)
	WHERE run_type = 'weekly';

CREATE INDEX IF NOT EXISTS idx_market_research_runs_platform_week
	ON market_research_runs (platform, week, updated_at DESC);

CREATE TABLE IF NOT EXISTS market_items (
	id TEXT PRIMARY KEY,
	platform TEXT NOT NULL REFERENCES sales_platforms(code),
	external_id TEXT NOT NULL,
	item_type TEXT NOT NULL CHECK (item_type IN ('product', 'article', 'magazine')),
	url TEXT NOT NULL,
	seller_id TEXT,
	seller_name TEXT,
	first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	watch BOOLEAN NOT NULL DEFAULT FALSE,
	is_own BOOLEAN NOT NULL DEFAULT FALSE,
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_market_items_platform_external
	ON market_items (platform, external_id);

CREATE INDEX IF NOT EXISTS idx_market_items_platform_own
	ON market_items (platform, is_own, watch);

CREATE TABLE IF NOT EXISTS market_snapshots (
	id TEXT PRIMARY KEY,
	item_id TEXT NOT NULL REFERENCES market_items(id) ON DELETE CASCADE,
	run_id TEXT NOT NULL REFERENCES market_research_runs(id),
	run_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
	observed_at TIMESTAMPTZ NOT NULL,
	observed_date DATE NOT NULL,
	title TEXT NOT NULL,
	seller_name TEXT,
	price_yen INTEGER CHECK (price_yen IS NULL OR price_yen >= 0),
	price_max_yen INTEGER CHECK (price_max_yen IS NULL OR price_max_yen >= 0),
	price_label TEXT,
	likes INTEGER CHECK (likes IS NULL OR likes >= 0),
	comments_count INTEGER CHECK (comments_count IS NULL OR comments_count >= 0),
	tags JSONB,
	category TEXT,
	published_at TEXT,
	availability TEXT NOT NULL DEFAULT 'available'
		CHECK (availability IN ('available', 'sold_out', 'unavailable', 'unknown')),
	relevance TEXT NOT NULL CHECK (relevance IN ('relevant', 'irrelevant')),
	exclusion_reason TEXT,
	rankings JSONB NOT NULL DEFAULT '[]'::jsonb,
	platform_data JSONB NOT NULL DEFAULT '{}'::jsonb,
	source TEXT NOT NULL DEFAULT 'automated' CHECK (source IN ('automated', 'manual')),
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_market_snapshots_item_date
	ON market_snapshots (item_id, observed_date);

CREATE INDEX IF NOT EXISTS idx_market_snapshots_run
	ON market_snapshots (run_id, observed_date DESC);

CREATE INDEX IF NOT EXISTS idx_market_snapshots_item_observed
	ON market_snapshots (item_id, observed_date DESC);

CREATE TABLE IF NOT EXISTS market_opportunities (
	id TEXT PRIMARY KEY,
	title TEXT NOT NULL,
	kind TEXT NOT NULL CHECK (kind IN ('new_product', 'improve_existing', 'pricing', 'cross_sell')),
	target_platforms JSONB NOT NULL DEFAULT '[]'::jsonb,
	hypothesis TEXT NOT NULL,
	evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
	proposed_price_yen JSONB NOT NULL DEFAULT '{}'::jsonb,
	related_product_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
	blog_idea_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
	effort TEXT NOT NULL CHECK (effort IN ('ai_only', 'ai_with_human', 'human_heavy')),
	work_notes TEXT NOT NULL DEFAULT '',
	assessment JSONB NOT NULL DEFAULT '{}'::jsonb,
	score INTEGER NOT NULL DEFAULT 0,
	score_detail JSONB NOT NULL DEFAULT '{}'::jsonb,
	status TEXT NOT NULL DEFAULT 'proposed'
		CHECK (status IN ('proposed', 'approved', 'in_production', 'ready_to_publish', 'published', 'on_hold', 'rejected')),
	decision JSONB,
	updates JSONB NOT NULL DEFAULT '[]'::jsonb,
	version INTEGER NOT NULL DEFAULT 1,
	created_by TEXT NOT NULL,
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_market_opportunities_status
	ON market_opportunities (status, score DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS market_weekly_reports (
	week TEXT PRIMARY KEY,
	run_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
	body TEXT NOT NULL,
	author TEXT NOT NULL,
	version INTEGER NOT NULL DEFAULT 1,
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sales_products (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	target_audience TEXT NOT NULL DEFAULT '',
	format TEXT NOT NULL DEFAULT 'google_sheets'
		CHECK (format IN ('google_sheets', 'notion', 'excel', 'pdf', 'bundle', 'other')),
	opportunity_id TEXT REFERENCES market_opportunities(id) ON DELETE SET NULL,
	status TEXT NOT NULL DEFAULT 'planning' CHECK (status IN ('planning', 'active', 'archived')),
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sales_listings (
	id TEXT PRIMARY KEY,
	product_id TEXT NOT NULL REFERENCES sales_products(id),
	platform TEXT NOT NULL REFERENCES sales_platforms(code),
	listing_type TEXT NOT NULL CHECK (listing_type IN ('product', 'free_article', 'paid_article', 'magazine')),
	external_id TEXT,
	url TEXT,
	status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'unpublished', 'archived')),
	current_revision_id TEXT,
	version INTEGER NOT NULL DEFAULT 1,
	published_revision_id TEXT,
	market_item_id TEXT REFERENCES market_items(id) ON DELETE SET NULL,
	drift_detected BOOLEAN NOT NULL DEFAULT FALSE,
	drift_detail JSONB,
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_listings_platform_external
	ON sales_listings (platform, external_id)
	WHERE external_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sales_listings_product
	ON sales_listings (product_id, platform, status);

CREATE TABLE IF NOT EXISTS sales_listing_revisions (
	id TEXT PRIMARY KEY,
	listing_id TEXT NOT NULL REFERENCES sales_listings(id) ON DELETE CASCADE,
	revision_no INTEGER NOT NULL,
	base_version INTEGER NOT NULL,
	content JSONB NOT NULL,
	changed_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
	author_agent TEXT NOT NULL CHECK (author_agent IN ('gemini', 'muse', 'grok', 'human')),
	rationale TEXT NOT NULL DEFAULT '',
	evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
	status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'accepted', 'rejected')),
	client_request_id TEXT,
	reviewed_by TEXT,
	reviewed_at TIMESTAMPTZ,
	review_comment TEXT,
	accepted_version INTEGER,
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_revisions_listing_no
	ON sales_listing_revisions (listing_id, revision_no);

CREATE INDEX IF NOT EXISTS idx_sales_revisions_listing_status
	ON sales_listing_revisions (listing_id, status);

CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_revisions_author_req
	ON sales_listing_revisions (author_agent, client_request_id)
	WHERE client_request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS sales_publications (
	id TEXT PRIMARY KEY,
	listing_id TEXT NOT NULL REFERENCES sales_listings(id) ON DELETE CASCADE,
	revision_id TEXT NOT NULL REFERENCES sales_listing_revisions(id),
	action TEXT NOT NULL CHECK (action IN ('publish', 'update', 'unpublish')),
	external_id TEXT,
	url TEXT,
	performed_by TEXT NOT NULL,
	performed_at TIMESTAMPTZ NOT NULL,
	note TEXT NOT NULL DEFAULT '',
	client_request_id TEXT,
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_publications_req
	ON sales_publications (listing_id, client_request_id)
	WHERE client_request_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sales_publications_listing
	ON sales_publications (listing_id, performed_at DESC);

CREATE TABLE IF NOT EXISTS sales_performance (
	id TEXT PRIMARY KEY,
	listing_id TEXT NOT NULL REFERENCES sales_listings(id) ON DELETE CASCADE,
	week TEXT NOT NULL,
	orders INTEGER CHECK (orders IS NULL OR orders >= 0),
	gross_yen INTEGER CHECK (gross_yen IS NULL OR gross_yen >= 0),
	fee_yen INTEGER CHECK (fee_yen IS NULL OR fee_yen >= 0),
	views INTEGER CHECK (views IS NULL OR views >= 0),
	recorded_by TEXT NOT NULL,
	note TEXT NOT NULL DEFAULT '',
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_performance_listing_week
	ON sales_performance (listing_id, week);

CREATE TABLE IF NOT EXISTS sales_audit_log (
	id TEXT PRIMARY KEY,
	actor TEXT NOT NULL,
	action TEXT NOT NULL,
	target_type TEXT NOT NULL,
	target_id TEXT NOT NULL,
	before_data JSONB,
	after_data JSONB,
	request_id TEXT,
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sales_audit_log_target
	ON sales_audit_log (target_type, target_id, created_at DESC);

-- 初期マスタ: プラットフォーム
INSERT INTO sales_platforms (code, name, enabled, constraints)
VALUES
	(
		'booth',
		'BOOTH',
		TRUE,
		'{"min_price_yen":0,"max_price_yen":1000000,"max_title_length":200,"max_tags":20,"max_description_length":20000,"allowed_hosts":["booth.pm"],"allow_subdomain_of":"booth.pm","schedule":"weekly_monday_0900_jst","collection_rules":{"min_interval_sec":3,"max_detail_pages_per_week":100,"max_watched_competitors":30,"respect_robots_txt":true,"stop_on_status":[403,429]}}'::jsonb
	),
	(
		'note',
		'note',
		TRUE,
		'{"min_price_yen":0,"max_price_yen":100000,"max_title_length":200,"max_tags":20,"max_description_length":50000,"allowed_hosts":["note.com"],"allow_subdomain_of":null,"schedule":"weekly_monday_0900_jst","collection_rules":{"min_interval_sec":3,"max_detail_pages_per_week":100,"max_watched_competitors":30,"respect_robots_txt":true,"allowed_auto_paths":["/tag/","/hashtag/","/n/","/m/"],"disallow_auto_paths":["/search","/api/"],"stop_on_status":[403,429]}}'::jsonb
	)
ON CONFLICT (code) DO NOTHING;

-- 初期マスタ: 監視キーワード（1章の初期案。画面・APIから変更可能）
INSERT INTO market_watch_queries (id, platform, topic, query, method, url, sorts, frequency, top_n, enabled)
VALUES
	('booth-agri-diary', 'booth', 'agri', '農作業日誌', 'search', 'https://booth.pm/ja/search/%E8%BE%B2%E4%BD%9C%E6%A5%AD%E6%97%A5%E8%AA%8C?sort=popular&in_stock=true&page=1', '["popular","new"]'::jsonb, 'weekly', 20, TRUE),
	('booth-agri-template', 'booth', 'agri', '農業 テンプレート', 'search', 'https://booth.pm/ja/search/%E8%BE%B2%E6%A5%AD%20%E3%83%86%E3%83%B3%E3%83%97%E3%83%AC%E3%83%BC%E3%83%88?sort=popular&in_stock=true&page=1', '["popular","new"]'::jsonb, 'weekly', 20, TRUE),
	('booth-agri-pesticide', 'booth', 'agri', '防除履歴', 'search', 'https://booth.pm/ja/search/%E9%98%B2%E9%99%A4%E5%B1%A5%E6%AD%B4?sort=popular&in_stock=true&page=1', '["popular","new"]'::jsonb, 'weekly', 20, TRUE),
	('booth-freelance-finance', 'booth', 'freelance', '個人事業主 収支管理', 'search', 'https://booth.pm/ja/search/%E5%80%8B%E4%BA%BA%E4%BA%8B%E6%A5%AD%E4%B8%BB%20%E5%8F%8E%E6%94%AF%E7%AE%A1%E7%90%86?sort=popular&in_stock=true&page=1', '["popular","new"]'::jsonb, 'weekly', 20, TRUE),
	('booth-freelance-invoice', 'booth', 'freelance', '請求書 テンプレート', 'search', 'https://booth.pm/ja/search/%E8%AB%8B%E6%B1%82%E6%9B%B8%20%E3%83%86%E3%83%B3%E3%83%97%E3%83%AC%E3%83%BC%E3%83%88?sort=popular&in_stock=true&page=1', '["popular","new"]'::jsonb, 'weekly', 20, TRUE),
	('booth-kakeibo', 'booth', 'household', '家計簿 テンプレート', 'search', 'https://booth.pm/ja/search/%E5%AE%B6%E8%A8%88%E7%B0%BF%20%E3%83%86%E3%83%B3%E3%83%97%E3%83%AC%E3%83%BC%E3%83%88?sort=popular&in_stock=true&page=1', '["popular","new"]'::jsonb, 'weekly', 20, TRUE),
	('booth-nisa', 'booth', 'household', '新NISA 管理 テンプレート', 'search', 'https://booth.pm/ja/search/%E6%96%B0NISA%20%E7%AE%A1%E7%90%86%20%E3%83%86%E3%83%B3%E3%83%97%E3%83%AC%E3%83%BC%E3%83%88?sort=popular&in_stock=true&page=1', '["popular","new"]'::jsonb, 'weekly', 20, TRUE),
	('booth-tax', 'booth', 'tax', '確定申告 テンプレート', 'search', 'https://booth.pm/ja/search/%E7%A2%BA%E5%AE%9A%E7%94%B3%E5%91%8A%20%E3%83%86%E3%83%B3%E3%83%97%E3%83%AC%E3%83%BC%E3%83%88?sort=popular&in_stock=true&page=1', '["popular","new"]'::jsonb, 'weekly', 20, TRUE),
	('note-agri-diary', 'note', 'agri', '農作業日誌', 'tag', 'https://note.com/tag/%E8%BE%B2%E4%BD%9C%E6%A5%AD%E6%97%A5%E8%AA%8C', '["popular","new"]'::jsonb, 'weekly', 20, TRUE),
	('note-agri', 'note', 'agri', '農業', 'tag', 'https://note.com/tag/%E8%BE%B2%E6%A5%AD', '["popular","new"]'::jsonb, 'weekly', 20, TRUE),
	('note-kakeibo', 'note', 'household', '家計簿', 'tag', 'https://note.com/tag/%E5%AE%B6%E8%A8%88%E7%B0%BF', '["popular","new"]'::jsonb, 'weekly', 20, TRUE),
	('note-tax', 'note', 'tax', '確定申告', 'tag', 'https://note.com/tag/%E7%A2%BA%E5%AE%9A%E7%94%B3%E5%91%8A', '["popular","new"]'::jsonb, 'weekly', 20, TRUE),
	('note-freelance', 'note', 'freelance', '個人事業主', 'tag', 'https://note.com/tag/%E5%80%8B%E4%BA%BA%E4%BA%8B%E6%A5%AD%E4%B8%BB', '["popular","new"]'::jsonb, 'weekly', 20, TRUE),
	('note-gsheets', 'note', 'freelance', 'Googleスプレッドシート', 'tag', 'https://note.com/tag/Google%E3%82%B9%E3%83%97%E3%83%AC%E3%83%83%E3%83%89%E3%82%B7%E3%83%BC%E3%83%88', '["popular","new"]'::jsonb, 'weekly', 20, TRUE),
	('note-notion', 'note', 'household', 'Notion', 'tag', 'https://note.com/tag/Notion', '["popular","new"]'::jsonb, 'weekly', 20, TRUE),
	('note-nisa', 'note', 'household', '新NISA', 'tag', 'https://note.com/tag/%E6%96%B0NISA', '["popular","new"]'::jsonb, 'weekly', 20, TRUE)
ON CONFLICT (id) DO NOTHING;
