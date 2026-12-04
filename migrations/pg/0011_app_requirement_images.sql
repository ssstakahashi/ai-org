-- App 要件への添付画像（1要件に最大10枚。上限はアプリ側で守る）
-- 画像本体は MEDIA_ROOT の image_key に置く。要件を削除すると行は CASCADE で消える（ファイルはアプリ側で消す）。

CREATE TABLE IF NOT EXISTS app_requirement_images (
	id TEXT PRIMARY KEY,
	requirement_id TEXT NOT NULL REFERENCES app_requirements(id) ON DELETE CASCADE,
	image_key TEXT NOT NULL,
	file_name TEXT NOT NULL DEFAULT '',
	content_type TEXT NOT NULL,
	size_bytes INTEGER NOT NULL DEFAULT 0,
	caption TEXT NOT NULL DEFAULT '',
	source TEXT NOT NULL DEFAULT '',
	sort_order INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL DEFAULT (app_now())
);

CREATE INDEX IF NOT EXISTS idx_app_requirement_images_requirement ON app_requirement_images(requirement_id, sort_order);
