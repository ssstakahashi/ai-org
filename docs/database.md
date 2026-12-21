# データモデル設計

関連: [overview.md](./overview.md) · [architecture.md](./architecture.md) · [interfaces.md](./interfaces.md)

正本は `migrations/pg/*.sql`（PostgreSQL 14）。初期スキーマは `0001_schema.sql`。旧 `migrations/*.sql`（SQLite、0001〜0041）は履歴で、Ubuntu では適用しない。型の要約は [src/lib/types.ts](../src/lib/types.ts)。ORM / Prisma はない。

テーブル数は 37。日時は TEXT のまま（`app_now()` は UTC の `YYYY-MM-DD HH:MM:SS`。アプリが書く ISO 文字列も同じ列に入る）。ID はアプリ側で `prefix_uuid`。`sort_order` / `is_active` / `ok` は INTEGER の 0/1。外部キーは `DEFERRABLE`。

## 1. ER図

### 業務台帳

```mermaid
erDiagram
  employees ||--o{ tasks : assigns
  categories ||--o{ tasks : classifies
  categories ||--o{ pages : classifies
  task_groups ||--o{ tasks : groups
  tasks ||--o{ task_tags : has
  tags ||--o{ task_tags : tagged
  tasks ||--o{ task_links : has
  pages ||--o{ page_tags : has
  tags ||--o{ page_tags : tagged
  tasks ||--o| google_task_sync : maps
```

`tasks.recurrence_series_id` は同一シリーズの論理グループで、自己参照 FK はない。

### X・ブログ

```mermaid
erDiagram
  employees ||--o{ blog_post_comments : authors
  employees ||--o{ x_post_comments : authors
  blog_posts ||--o{ blog_post_comments : has
  x_posts ||--o{ x_post_comments : has
  blog_ideas ||--o{ blog_idea_uses : reused
  blog_ideas ||--o{ blog_idea_tags : has
  tags ||--o{ blog_idea_tags : tagged
```

`tags` は業務台帳と同じマスタ。

Sheets 同期は DB 外（後述）。

### App 管理

```mermaid
erDiagram
  app_groups ||--o{ app_names : groups
  app_types ||--o{ app_names : types
  app_groups ||--o{ apps : groups
  app_types ||--o{ apps : types
  app_names ||--o{ apps : named
  app_names ||--o{ app_requirements : requires
  app_requirements ||--o{ app_requirement_tags : has
  tags ||--o{ app_requirement_tags : tagged
  app_requirements ||--o{ app_requirement_comments : has
  employees ||--o{ app_requirement_comments : authors
  app_requirements ||--o{ app_requirement_images : has
  app_names ||--o| app_test_plans : plans
  app_names ||--o{ app_test_results : tests
  app_crons
```

`app_crons` に apps への FK はない。

### 自動化

```mermaid
erDiagram
  remote_automations ||--o{ automation_runs : logical
  google_task_sync_state
  org_rules
```

`automation_runs` から `remote_automations` への宣言 FK はない。`org_rules` は独立。

### 日記

```mermaid
erDiagram
  diary_entries
```

`diary_entries` は他テーブルへの FK を持たない独立テーブル。

## 2. 主要エンティティ定義

### 組織・業務

- **employees**: AI従業員。`name`, `role`, `area`, `authority`, 色、`sort_order`。
- **categories** / **tags** / **task_groups**: 分類マスタ。
- **tasks**: 業務タスク。`status` は `draft` / `approved` / `scheduled` / `done` / `failed`。期間は `start_at` / `end_at`。
- **task_tags** / **task_links**: タスクのタグと関連 URL。
- **diary_entries**: 日記。日本時間の暦日 `entry_date`（`YYYY-MM-DD`、UNIQUE）ごとに 1 件で、同じ日は上書き（upsert）。`body` は Markdown。`source` と `author_name` は最後に書いた側（画面は空、`/api/v1` は API キー名または指定値）。削除はしない。`created_at` と `updated_at` は UTC の TEXT。マイグレーションは `0010_diary_entries.sql`。
- **pages** / **page_tags**: アプリ内ページ台帳。
- **org_rules**: 組織ルール。職務権限表の固定 id は `rule-authority-matrix`。

`tasks` にはレガシー列 `scheduled_at`, `x_post_id`, `last_error` が残るが、アプリの INSERT / 型では未使用（X は `x_posts` へ分離済み）。

### X投稿・ブログ

- **x_posts**: 投稿文・画像キー・予約。`destination` は `studiofoods`（表示名: @MIERUagri_漫画、既定）/ `agri`（表示名: @MIERUagri）/ `mieru`（表示名: @MIERUkaikei）/ `mieru_manga`（表示名: @MIERUkaikei_漫画）/ `studiofoods_official`（表示名: @studio_foods）。`content_subcategory` は投稿先ごとの分野キー（英小文字・ハイフン可。例: `tax`, `work-tip`）。推奨候補は [src/lib/x-post-content-subcategories.ts](../src/lib/x-post-content-subcategories.ts) に投稿先別で定義し、候補外のキーも保存可。未設定は空文字。
- **x_post_comments**: 投稿済以外の X 投稿への AI コメント。1記事に複数AI・複数件。`employee_id` は任意（AI従業員）。`status` は `open`（未対応）/ `done`（対応済）。投稿済（`done`）への投入は拒否。
- **blog_posts**: 公式ブログ下書き。`status` は `draft` / `approved` / `published` / `rejected`。`destination` は `studiofoods_hp` / `agri_lp`。`category` / `tags` はマスタ FK ではなく TEXT。画像は `thumbnail_key` と `figure_keys`（JSON）。`thumbnail_origin` は `r2` / `blog_image_api`。`body_hash`、`version`、`external_check_date`、`external_check_result`、`rewrite_mark`（notes から切り出した「最終構成」「広報」）、`published_at`、`published_url` を持つ。
- **blog_post_comments**: 未公開下書きへのコメント。1記事に複数。`status` は DB 上 `open` / `done`。`/api/v1` では `done` を `resolved` と出す。`target_body_hash`、`verdict`、`quote`、`reason`、`suggestion`、`resolved_by`、`decision_status`（`needs_decision` / `decided`）を持つ。公開済への投入は拒否。
- **blog_post_audit**: 更新前の行 JSON。`request_id` と `actor` を残す。
- **blog_post_release_checks**: 公開前のサムネ、OGP、カテゴリ確認。
- **blog_site_categories**: 承認を許すカテゴリ名。既存記事の category から初期投入する。
- **ops_alerts**: API 失敗、0 件取り込み、照合の差。`read_at` が空のものを掲示板に出す。
- **board_links**: 掲示板に足したリンク。組み込みのシートリンクは消さない。
- **blog_ideas**: ネタ。`topic` は `sidebusiness` / `agri` / `tax` / `dx` / `process` / `ma` / `admin` / `compare`。本文以外の列は `details`（JSON）。CSV アップロードまたは `/api/v1/blog-ideas` API が入力。CSV は同じ `topic` + `no`（No. が空ならタイトル）で上書き。API は `external_id` でupsert（外部スクリプト用）。`source` はソース識別子（`gemini` 等）、`source_url` はソースへのリンク（Obsidian URI 等）。
- **blog_idea_uses**: ネタの転用先。`medium` は `blog` / `x`。`destination` はブログなら `studiofoods_hp` / `agri_lp`、X なら `studiofoods` / `agri` / `mieru` / `mieru_manga` / `studiofoods_official`。同一ネタに複数可。`(idea_id, medium, destination)` は一意。
- **blog_idea_tags**: ネタとタグマスタ（`tags`。タスク・ページと共通）の中間。CSV の同じ No. 上書きでは残る。

### App 管理

- **app_groups** / **app_types** / **app_names**: マスタ。`app_names` は FK に加え TEXT の冗長カラム（`app_group`, `app_type`）を持つ。
- **apps**: デプロイ先・スタックメモ（`dev_folder`, `frontend`, `db`, URL 等）。同様に TEXT 冗長カラムあり。
- **app_crons**: Cron 登録（論理的に App 関連、FK なし）。
- **app_requirement_status_log**: 要件の追加（`created`）とステータス変更（`status_changed`）の履歴。`actor`（画面は「画面」、bot は API キー名または本文の `actor`）、`actor_kind`（`screen` / `bot`）、`from_status`・`to_status`、`created_at`。要件削除で連動削除。履歴が無い過去分は画面で「記録前」。
- **app_requirements**: App 名に紐づく要件。`status` は `draft` / `approved` / `considering`（検討中。未対応に数えない）/ `in_progress` / `done` / `cancelled`。`created_at` は記録日時。`completed_at` は `done` になった時刻（それ以外は NULL。再度 `done` にしたときは、すでに `done` なら時刻を維持する）。時刻は UTC の TEXT。
- **app_requirement_tags**: 要件とタグマスタ（`tags`。タスク・ページと共通）の中間。1 要件に複数タグ。
- **app_requirement_images**: 要件への添付画像（マイグレーション `0011`）。1 要件に最大 10 枚（アプリ側で守る。件数確認と登録は 1 文）。`image_key` は `MEDIA_ROOT` 内のキー（`app-requirements/<uuid>`、拡張子なし）、`content_type` は先頭バイトで判定した `image/png` / `image/jpeg` / `image/webp`、1 枚 8MB まで。`caption`（200 字まで）、`source`（画面 / API キー名）、`sort_order`。要件を削除すると行は `ON DELETE CASCADE` で消え、ファイルはアプリが消す。
- **app_requirement_comments**: 要件へのコメント。1 要件に複数。本文 `body` は Markdown。`author_name` は本文の作成者（任意で `employee_id`）。`source` は投入元。`status` は `open`（未対応）/ `done`（対応済）。`created_at` と `updated_at` は UTC の TEXT。要件を削除するとコメントも消える（`ON DELETE CASCADE`）。従業員を削除したときは `employee_id` だけ外れる。
- **app_test_plans**: App ごとのテスト計画（1 App 1 行、`body` は Markdown 想定の自由記述）。
- **app_test_results**: テスト結果の時系列記録。`outcome` は `pass` / `fail` / `partial` / `blocked` / `skipped` / `info`。`recorded_at` で並べる。`requirement_id` は任意で、完了（`done`）と判定された要件に紐づける。要件を削除しても結果は残り、紐づけだけ外れる。

### 自動化・Google Tasks

- **remote_automations**: 複合 PK `(source, id)`。`runner` は `program` / `cursor` / `manual`。
- **automation_runs**: 実行履歴。
- **google_task_sync**: `tasks.id` ↔ Google Task。`last_source` は `ai-org` / `google`。
- **google_task_sync_state**: 行は `id='default'` のみ。OAuth リフレッシュトークンを保持。

### Web分析（日次蓄積）

日付は Cloudflare の日次集計と同じ UTC 日（`YYYY-MM-DD`）。取り込みは `npm run cron -- web-analytics`（user systemd `ai-org-web-analytics.timer`、毎日 09:30 JST）。同じ日を取り直したら上書き（upsert）、内訳・ページ・エラーはその日の行を入れ替える。マイグレーション `0013_web_analytics_daily.sql`。

- **web_analytics_daily**: PK `(zone_id, date)`。`zone_name`、`requests`・`page_views`・`bytes`・`cached_requests`・`cached_bytes`・`threats`・`uniques`（日をまたいで足せない）・`status_2xx`〜`status_5xx`。`daily_fetched_at`（日次集計を取り込んだ日時。NULL はページ詳細だけの行）、`is_final`（取り込み時点で 2 日以上前の日）、`detail_fetched_at`（ページ詳細を取り込んだ日時）。
- **web_analytics_daily_dim**: PK `(zone_id, date, kind, key)`。`kind` は `status`（コード別）・`country`（上位 30、`bytes` あり）・`browser`（`page_views`）が日次集計の map、`host`（上位 30）・`device` が adaptive（サンプリング、人のアクセスのみ、`visits` あり）。
- **web_analytics_daily_page**: PK `(zone_id, date, host, path)`。HTML 系ページの日ごと上位 100（`requests`・`visits`）。
- **web_analytics_daily_error**: PK `(zone_id, date, host, path, status)`。4xx/5xx パスの日ごと上位 30。
- **Pages ホスト**（既定 `kurayoshi-climb.pages.dev`）: 同じテーブル。`zone_id` は `pages-host:<hostname>`。元データは Analytics SQL の `events.httpRequests`（`requestSource = eyeball`、保持約 31 日、取り込みは直近 29 日）。`page_views` は HTML っぽいパスのリクエスト数。`uniques`・`cached_*`・`threats` は 0。`visits` は 0（画面では「—」）。`kind` は `status` と `host` のみ（`country` / `browser` / `device` は入れない）。

## 3. Google Sheets（DB 外）

定数は [src/lib/bulletin-board.ts](../src/lib/bulletin-board.ts)、[src/lib/blog-posts-sheets-sync.ts](../src/lib/blog-posts-sheets-sync.ts)、[src/lib/spark-sheet-sync.ts](../src/lib/spark-sheet-sync.ts)。

| 用途 | 定数 | DB との関係 |
|---|---|---|
| ブログ投稿管理（SF HP） | `STUDIOFOODS_HP_BLOG_SHEET_ID` | `blog_posts`（`studiofoods_hp`）と同期 |
| ブログ投稿管理（Agri LP） | `AGRI_LP_BLOG_SHEET_ID` | `blog_posts`（`agri_lp`）と同期 |
| Spark 自動化 | `SPARK_SHEET_ID` | 行 → `remote_automations`（`source=spark`） |
