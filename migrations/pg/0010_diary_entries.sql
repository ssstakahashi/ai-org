-- 日記。日本時間の暦日（YYYY-MM-DD）ごとに 1 件。同じ日は上書き（upsert）。
CREATE TABLE diary_entries (
	id TEXT PRIMARY KEY,
	entry_date TEXT NOT NULL UNIQUE
		CHECK (entry_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
	body TEXT NOT NULL DEFAULT '',
	source TEXT NOT NULL DEFAULT '',
	author_name TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL DEFAULT (app_now()),
	updated_at TEXT NOT NULL DEFAULT (app_now())
);
