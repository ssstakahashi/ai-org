-- App 要件: ステータス「検討中」(considering) の追加と、実行者（誰が追加・ステータス変更したか）の履歴。
-- 既存の要件の行は変更しない。CHECK 制約だけを作り直す。

ALTER TABLE app_requirements DROP CONSTRAINT IF EXISTS app_requirements_status_check;
ALTER TABLE app_requirements
	ADD CONSTRAINT app_requirements_status_check
	CHECK (status IN ('draft', 'approved', 'considering', 'in_progress', 'done', 'cancelled'));

-- 履歴は要件の追加（created）とステータス変更（status_changed）のたびに 1 行足す。
-- actor: 画面は「画面」、bot は API キー名（本文の actor で上書き可）。過去分は行が無い（画面では「記録前」）。
CREATE TABLE IF NOT EXISTS app_requirement_status_log (
	id TEXT PRIMARY KEY,
	seq BIGSERIAL,
	requirement_id TEXT NOT NULL REFERENCES app_requirements(id) ON DELETE CASCADE,
	event TEXT NOT NULL CHECK (event IN ('created', 'status_changed')),
	from_status TEXT NOT NULL DEFAULT '',
	to_status TEXT NOT NULL,
	actor TEXT NOT NULL,
	actor_kind TEXT NOT NULL CHECK (actor_kind IN ('screen', 'bot')),
	created_at TEXT NOT NULL DEFAULT (app_now())
);

CREATE INDEX IF NOT EXISTS idx_app_requirement_status_log_requirement
	ON app_requirement_status_log(requirement_id, created_at, seq);
