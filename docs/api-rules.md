# ai-org API ルール

自動処理ボット・外部アプリ向けの HTTP API 仕様。画面では **情報 → API ルール**（`/api-rules`）。同内容を API から取得する場合は `GET {{API_V1_BASE}}/rules`（HTML ページ、`X-API-Key`、`reader` 以上）または `GET {{API_V1_BASE}}/spec`（JSON 既定）。`Accept: text/markdown` のときは Markdown 本文のみ返す（`/rules` と `/spec` のどちらでも可）。

OpenAPI / Swagger は無い。リポジトリ上の正本は `docs/api-rules.md`。画面ルート・Server Actions は [interfaces.md](./interfaces.md)。

## 認証

| 対象 | 認証 | 備考 |
|---|---|---|
| ブラウザ画面（本番） | Cookie `ai-org-session`（JWT） | 未ログインは `/login?next=…` |
| `localhost` / `127.0.0.1` | なし | `Host` がローカルのときのみ。Tunnel 経由の公開ホストは JWT 必須 |
| `/api/internal/*` | `Authorization: Bearer` または `x-automation-ingest-secret` | 値は `AUTOMATION_INGEST_SECRET`。**新規の自動処理は `/api/v1` を使う** |
| `/api/v1/*` | ヘッダー `X-API-Key` | ロール: `reader` / `reviewer` / `writer` / `publisher` / `admin`。`API_KEYS`（`名前\|role\|secret` をカンマ区切り）が空のときは `AUTOMATION_INGEST_SECRET` を `admin` として受け付ける |
| その他 `/api/*`（auth 以外） | セッション Cookie | 例: 文字起こし、メディア、リンクプレビュー |

- 認証シークレット未設定の本番は 500（`Auth configuration missing`）。
- Cloudflare Access は使わない。

## 共通（`/api/v1`）

- ベース URL: `{{API_V1_BASE}}`
- 形式: JSON（`Content-Type: application/json`）
- エラー: `{"error":{"code","message","detail"}}`
- 一覧: クエリ `limit`（既定 50、最大 200）、`cursor`、`updated_since`。レスポンスに `total` を含む場合あり
- 書き込み: ヘッダー `X-Request-Id` を履歴に残す（任意。未指定時はサーバー生成）

## Route Handlers（セッション or ingest secret）

| メソッド | パス | 概要 | 認証 |
|---|---|---|---|
| `POST` | `/api/auth/login` | パスワード検証 → セッション Cookie | なし（middleware バイパス） |
| `GET` / `POST` | `/api/auth/logout` | セッション削除 → `/login` | セッション |
| `GET` | `/api/link-preview` | URL の OGP 取得 | セッション |
| `POST` | `/api/transcribe` | 音声文字起こし（Workers AI REST、≤5MB） | セッション |
| `GET` | `/api/media/[...key]` | ローカルディスクのメディア配信 | セッション |
| `GET` | `/api/app-requirement-images/{id}` | 要件の添付画像の配信（画面表示用。パスに拡張子が無いので公開ホストでもログイン必須） | セッション |
| `POST` | `/api/x-post/analyze-image` | 画像から X 投稿文を提案（Gemini） | セッション |
| `POST` | `/api/internal/automation-ingest` | 外部アプリから自動化カタログを push | ingest secret |
| `GET` | `/api/internal/requirements` | 承認済み App 要件を Markdown export | ingest secret |
| `GET` / `POST` | `/api/internal/blog-drafts` | ブログ下書きの一覧（コメント付き） / 外部投入 | ingest secret |
| `GET` / `POST` | `/api/internal/blog-comments` | ブログ下書きコメントの一覧 / 外部投入（公開済は拒否） | ingest secret |
| `GET` | `/api/internal/x-posts` | X投稿一覧（`status` / `destination` で絞り込み可。各投稿に `comments`） | ingest secret |
| `GET` / `POST` | `/api/internal/x-comments` | X投稿コメントの一覧 / 外部投入（投稿済は拒否） | ingest secret |
| `GET` / `POST` | `/api/internal/spark-automations` | Spark 自動化の取得 / シート pull | ingest secret |

## `/api/v1` エンドポイント

| メソッド | パス | ロール | 概要 |
|---|---|---|---|
| `GET` | `/spec` | reader 以上 | このドキュメント（JSON 既定。`Accept: text/markdown` / `text/html` 可） |
| `GET` | `/rules` | reader 以上 | このドキュメント（HTML ページ既定。JSON / Markdown は `Accept` で指定） |
| `GET` | `/company/services`、`/company/services/{id}` | reader 以上 | スタジオフーズのサービス内容・料金・契約条件・利用規約（HAJIMERU は確定版。ほかのサービスは未掲載）・プライバシーポリシー・出典と取得日を JSON と Markdown（`markdown` 項目）で返す。`Accept: text/markdown` または `?format=markdown` で Markdown のみ。`{id}` は `mieru` `sodate` `hajimeru` `dx` `accounting`（無いときは `404` `not_found`）。画面は `/studiofoods-services`。サイトに無い事項は「未掲載」、取得日は `fetched_at`（JST）。HAJIMERU には社内資料（`studiofoods-account-hub` の `apps/web/src/content/service-details.ts`）をもとにした重要事項説明書と利用規約（確定版）を `detail_documents` として加え、Markdown にも載せている |
| `GET` | `/blog-posts` | reader 以上 | 一覧。`destination` `status` `slug` `tag` |
| `GET` | `/blog-posts/count` | reader 以上 | destination・status 別件数 |
| `GET` / `PUT` | `/blog-posts/{slug}` | reader / writer | 取得 / upsert。draft 以外の本文更新は 403。差戻し slug は 409 |
| `PATCH` | `/blog-posts/{slug}/status` | publisher | 状態遷移。`force=true` は admin の公開差し戻し |
| `GET` | `/blog-posts/{slug}/history` | reader 以上 | 更新前の行 |
| `GET` / `POST` | `/blog-posts/{slug}/comments` | reader / reviewer | コメント。API の `resolved` は DB の `done` |
| `PATCH` | `/comments/{id}` | reviewer | open → resolved、`decision_status` |
| `GET` / `POST` / `PUT` / `PATCH` | `/blog-ideas`、`/blog-ideas/{id}` | reader / writer | ネタ。`GET /blog-ideas/count`。`POST` はバッチupsert（最大50件、`external_id` で重複防止）。`PATCH {id}` は部分更新。詳細は `docs/api/blog-ideas.md` |
| `GET` / `PUT` / `DELETE` | `/x-posts` と `/x-posts/{id}` | reader / writer | 固定 ID。`GET /x-posts/{id}` は単体取得（無いときはレコード `not_found`）。更新は `base_updated_at`。`PUT` で省略した項目（`destination`・`status` を含む）は既存値を保持する。`x_post_id`（投稿済み tweet id）も保存できる。`posted` は DB の `done`。`GET /x-posts/count` |
| `GET` | `/x-posts/{id}/comments` | reader 以上 | X投稿コメント。`status=open` または `status=done` で絞り込み可。投稿が無いときはレコード `not_found` |
| `POST` | `/images` | writer | 画像アップロード。multipart/form-data で `image` フィールド。PNG/JPEG/WebP（8MB 以内）を WebP 化して保存し `{"image_key"}` を返す。x-posts の `PUT` で `image_key` に指定 |
| `GET` / `PUT` | `/board/links` | reader / writer | 既存リンクを残して追加。VERSION を返す |
| `GET` / `PUT` | `/employees` | reader / admin | 名簿。ID 維持 |
| `GET` | `/apps/requirement-tags` | reader 以上 | 要件タグの一覧（`id` と `name` など）。`PUT /apps/requirements` の `tag_ids` に使う。「重要」「緊急」は優先度のタグ |
| `GET` / `PUT` | `/apps/names`、`/apps/requirements` | reader / writer | アプリ名と要件。要件の `created_at` は記録日時、`completed_at` は完了日時（`done` のとき。状態が `done` になった時刻をサーバが入れる）。`status` は `draft` / `approved` / `considering`（検討中）/ `in_progress` / `done` / `cancelled`（それ以外は 400。省略時は `draft`）。`considering` は未対応（`draft`・`approved`・`in_progress`）に数えず、毎朝の要件チェックなど未対応の改修対象には含めない。`GET` 各要件に `tag_ids`・`comment_count`・`image_count`（添付画像の枚数）・`created_by`（追加した実行者）・`status_changed_by`・`status_changed_at`（最後にステータスを変えた実行者と日時（UTC）。履歴が無い過去分は `null`）。`PUT` で要件を追加・ステータスを変えると履歴に実行者を記録する（実行者は行の `actor`、無ければ本文全体の `actor`、無ければ API キー名。画面からの変更は「画面」）。`PUT` で任意の `tag_ids`（タグ id またはタグ名の配列）を渡すと紐づけを置換。優先度は専用の項目を持たず、タグ「重要」「緊急」で表す（`tag_ids: ["緊急"]` のようにタグ名で指定でき、無ければ自動作成。置換なので既存のタグも並べて渡す）。画面では一覧カードに色付きバッジで出て、タグで絞り込める |
| `GET` | `/apps/requirements/{id}/status-log` | reader 以上 | 要件の実行履歴（古い順）。`{"entries":[{"id","requirement_id","event","from_status","to_status","actor","actor_kind","created_at"}],"total":n}`。`event` は `created`（追加）か `status_changed`（ステータス変更）、`actor_kind` は `screen`（画面）か `bot`。記録前の過去分は含まれない（空配列）。要件が無いときは `404` `not_found` |
| `GET` / `POST` | `/apps/requirements/{id}/comments` | reader / writer | 要件コメント。本文 `body` は Markdown。`status=open` または `status=done` で絞り込み可。要件が無いときはレコード `not_found`。`POST` の `author_name`（または `author`）と `source` を省略すると API キー名。任意の `employee_id` |
| `GET` / `POST` | `/apps/requirements/{id}/images` | reader / writer | 要件の添付画像（1 要件 10 枚まで、1 枚 8MB まで、PNG・JPEG・WebP。形式は先頭バイトで判定し、WebP 化はしない）。`POST` は `multipart/form-data` の `image`（ファイル、必須）と任意の `caption`（200 字まで）。`source` は API キー名が入る。`201` で `{"image":{…}}`。`GET` は `{"images":[…],"total":n,"max":10,"max_bytes":8388608}`（登録順）。画像の項目は `id`・`requirement_id`・`file_name`・`content_type`・`size_bytes`・`caption`・`source`・`created_at`・`file_path`。要件が無いときは `404` `not_found` |
| `DELETE` | `/apps/requirements/{id}/images/{imageId}` | writer | 画像 1 枚を削除（DB の行とファイル）。`{"deleted":true,"id":"…"}`。画像が無い、または別の要件の画像のときは `404` `not_found` |
| `GET` | `/apps/requirements/{id}/images/{imageId}/file` | reader 以上 | 画像本体（`Content-Type` は `image/png`・`image/jpeg`・`image/webp`）。`file_path` は `/api/v1` からの相対パス。画像が無い、または別の要件の画像のときは `404` `not_found` |
| `PATCH` | `/apps/requirements/{id}/comments/{commentId}` | writer | `status` を `open` または `done` にする。コメントが無い、または別要件のときは `not_found` |
| `GET` / `PUT` | `/apps/test-plans` | reader / writer | App ごとのテスト計画（1 App 1 件。`PUT` は `app_name_id` と `body`。配列は `plans`） |
| `GET` / `PUT` / `DELETE` | `/apps/test-results`、`/apps/test-results/{id}` | reader / writer | テスト結果の一覧・登録・更新・削除。`outcome` は `pass` / `fail` / `partial` / `blocked` / `skipped` / `info`。一覧は `app_name_id`・`requirement_id`・`limit`・`cursor`・`updated_since`（`recorded_at` 基準）。`requirement_id` を付けるのは、対象要件の status が `done` のとき |
| `GET` / `PUT` | `/ledger/tasks`、`/ledger/tasks/{id}` | reader / publisher | 業務台帳。`GET /ledger/tasks/{id}` は単体取得（無いときはレコード `not_found`）。公開タスクを done にする |
| `GET` | `/diary` | reader 以上 | 日記の一覧（新しい日から）。`from` `to`（`YYYY-MM-DD`）、`q`（本文の部分一致）、`limit`（既定 50、最大 200）、`cursor`（前回の `next_cursor`）。`{"entries":[…],"total":n,"next_cursor":"YYYY-MM-DD" または null}` |
| `GET` / `PUT` | `/diary/{date}` | reader / writer | 1 日分の取得と upsert。`{date}` は日本時間の `YYYY-MM-DD` または `today`。`GET` で無い日は `not_found`。`PUT` は `{"body":"…"}` が必須（Markdown。空文字も可、最大 10 万文字）。任意の `source` と `author_name`（省略時は API キー名）、`base_updated_at`（指定すると、その `updated_at` と一致するときだけ更新し、違えば `409 conflict`）。削除はない |
| `GET` | `/export` | reader 以上 | 全件 JSON（`app_requirement_comments` と `diary_entries` を含む） |
| `POST` | `/ingest-reports` | writer | `accepted: 0` のとき理由つきで通知 |

### 画像アップロード例

```bash
# 1. 画像をアップロード
curl -X POST {{API_V1_BASE}}/images \
  -H "X-API-Key: YOUR_WRITER_KEY" \
  -F "image=@screenshot.png"

# レスポンス例:
# {"image_key":"x-posts/550e8400-e29b-41d4-a716-446655440000-screenshot.webp"}

# 2. x-post に画像を設定（PUT で image_key を指定）
curl -X PUT {{API_V1_BASE}}/x-posts/xpost_abc123 \
  -H "X-API-Key: YOUR_WRITER_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "新製品リリース",
    "body": "本日、新製品をリリースしました！",
    "image_key": "x-posts/550e8400-e29b-41d4-a716-446655440000-screenshot.webp",
    "status": "scheduled",
    "scheduled_at": "2026-11-06T12:00:00+09:00",
    "destination": "studiofoods_official",
    "content_subcategory": "tax",
    "x_post_id": "2121709997679677846",
    "base_updated_at": "2026-11-05T23:30:00.000Z"
  }'
```

### X投稿の削除例

```bash
curl -X DELETE {{API_V1_BASE}}/x-posts/xpost_abc123 \
  -H "X-API-Key: YOUR_WRITER_KEY"

# レスポンス例:
# {"ok":true,"id":"xpost_abc123"}
```

### 要件の実行者・検討中の例

```bash
# ステータスを検討中にする（actor を省略すると API キー名で記録される）
curl -sS -X PUT {{API_V1_BASE}}/apps/requirements \
  -H "X-API-Key: YOUR_WRITER_KEY" \
  -H "Content-Type: application/json" \
  -d '{"id":"req_abc","app_name_id":"app_xyz","title":"…","body":"…","status":"considering","actor":"開発AI"}'

# 実行履歴
curl -sS -H "X-API-Key: YOUR_READER_KEY" \
  "{{API_V1_BASE}}/apps/requirements/req_abc/status-log"

# {"entries":[{"id":"rlog_...","requirement_id":"req_abc","event":"status_changed","from_status":"approved","to_status":"considering","actor":"開発AI","actor_kind":"bot","created_at":"2026-12-07 12:00:00"}],"total":1}
```

### 要件コメントの例

```bash
curl -sS \
  -H "X-API-Key: YOUR_READER_KEY" \
  "{{API_V1_BASE}}/apps/requirements/req_abc/comments?status=open"

# {"comments":[{"id":"reqc_...","requirement_id":"req_abc","author_name":"開発AI","source":"cursor","body":"修正確認しました。","status":"open","created_at":"...","updated_at":"...","employee_id":null,"employee_name":null}],"total":1}

curl -sS -X POST {{API_V1_BASE}}/apps/requirements/req_abc/comments \
  -H "X-API-Key: YOUR_WRITER_KEY" \
  -H "Content-Type: application/json" \
  -d '{"author_name":"開発AI","source":"cursor","body":"修正確認しました。根拠: src/foo.ts、commit abc123。"}'

# 201 {"comment":{"id":"reqc_...","requirement_id":"req_abc","status":"open", "...":"..."}}

curl -sS -X PATCH {{API_V1_BASE}}/apps/requirements/req_abc/comments/reqc_abc \
  -H "X-API-Key: YOUR_WRITER_KEY" \
  -H "Content-Type: application/json" \
  -d '{"status":"done"}'
```

要件が無いときは `404` `{"error":{"code":"not_found","message":"要件が見つかりません","detail":{}}}`。

### 要件の添付画像の例

UI の提案には、その画面のスクショを要件に添付する。1 要件 10 枚まで、1 枚 8MB まで、PNG・JPEG・WebP。

```bash
# アップロード（writer）。image は必須、caption は任意
curl -sS -X POST {{API_V1_BASE}}/apps/requirements/req_abc/images \
  -H "X-API-Key: YOUR_WRITER_KEY" \
  -F "image=@screenshot.png" \
  -F "caption=一覧画面の改善案"

# 201 {"image":{"id":"reqimg_...","requirement_id":"req_abc","file_name":"screenshot.png","content_type":"image/png","size_bytes":123456,"caption":"一覧画面の改善案","source":"cursor","created_at":"2026-12-05 08:00:00","file_path":"/apps/requirements/req_abc/images/reqimg_.../file"}}

# 一覧（reader 以上）
curl -sS -H "X-API-Key: YOUR_READER_KEY" \
  {{API_V1_BASE}}/apps/requirements/req_abc/images

# 200 {"images":[{"id":"reqimg_...","...":"..."}],"total":1,"max":10,"max_bytes":8388608}

# 画像本体の取得（reader 以上）。file_path を {{API_V1_BASE}} の後ろにつなぐ
curl -sS -H "X-API-Key: YOUR_READER_KEY" -o screenshot.png \
  {{API_V1_BASE}}/apps/requirements/req_abc/images/reqimg_abc/file

# 削除（writer）
curl -sS -X DELETE -H "X-API-Key: YOUR_WRITER_KEY" \
  {{API_V1_BASE}}/apps/requirements/req_abc/images/reqimg_abc

# 200 {"deleted":true,"id":"reqimg_abc"}
```

エラーは共通形式 `{"error":{"code","message","detail"}}`。

| HTTP | `code` | 条件 |
|---|---|---|
| 400 | `validation` | `image` フィールド（ファイル）が無い、または空 |
| 400 | `unsupported_media_type` | PNG・JPEG・WebP ではない（拡張子や `Content-Type` ではなくファイルの中身で判定） |
| 401 | `unauthorized` | `X-API-Key` が無い、または不正 |
| 403 | `forbidden` | `reader` などで `POST` / `DELETE` した |
| 404 | `not_found` | 要件が無い、画像が無い、画像が別の要件のもの |
| 409 | `image_limit` | その要件に既に 10 枚ある（11 枚目） |
| 413 | `payload_too_large` | 1 枚が 8MB を超える |

画面で見るときの URL は `/api/app-requirement-images/{imageId}`（ブラウザのログイン Cookie が必要。API キーでは開けない）。ボットが中身を読むときは上の `…/images/{imageId}/file` を使う。要件を削除すると画像も消える。

### 日記の例

```bash
curl -sS -H "X-API-Key: YOUR_READER_KEY" \
  "{{API_V1_BASE}}/diary?from=2026-11-01&to=2026-11-30&q=打ち合わせ"

curl -sS -H "X-API-Key: YOUR_READER_KEY" {{API_V1_BASE}}/diary/2026-11-29

curl -sS -X PUT {{API_V1_BASE}}/diary/today \
  -H "X-API-Key: YOUR_WRITER_KEY" \
  -H "Content-Type: application/json" \
  -d '{"body":"## 今日\n- 打ち合わせ","source":"cursor","base_updated_at":"2026-11-29 01:23:45"}'

# 200 {"entry":{"id":"diary_...","entry_date":"2026-11-29","body":"...","source":"cursor","author_name":"...","created_at":"...","updated_at":"..."},"created":false}
```

日付が不正なら `400` `invalid_date`。同じ日を 2 人が書いたときは、`base_updated_at` を付けた側が `409` になる。`source` と `author_name` は最後に書いた側の値になる（画面から保存すると空に戻る）。

## このアプリ外の API

ブログ画像 API（`mieru-storage-backend` の `/api/v1/blog_images`）は ai-org では変更しない。

App 要件 export のクエリと手順: [cursor-automation-app-requirements.md](./cursor-automation-app-requirements.md)。

## 販売プラットフォーム調査・出品管理（`/market-research/*`・`/sales/*`）

- **限定ロール（`API_KEYS`）**: `market_researcher`（Muse：本機能データ＋ネタ帳の読み取り、調査回・観測値・商品化候補・週報の書き込み、改訂案提出）、`content_proposer`（Gemini / Grok：本機能データの読み取り、改訂案提出）。既存 `reader` 以上も読み取り可能。
- **作者判定**: `author_agent` は API キー名（`muse` / `gemini` / `grok`、管理者は `human`）からサーバーが判定。別人指定は 403。
- **承認・公開・初版登録**: 画面（セッション認証）または `admin` ロールのみ。AI キーからは 403。
- **未知の項目**: 400 `validation`。1 リクエスト最大 1MB、スナップショット一括保存は最大 50 件（超過時は 413 `payload_too_large`）。

| メソッド | パス | 権限 | 概要 |
|---|---|---|---|
| `GET` | `/market-research/config?platform=booth` | 読取可 | 有効な調査条件、継続追跡商品、自社出品、収集ルール |
| `PUT` | `/market-research/watch-queries/{id}` | admin | 調査条件の登録・変更 |
| `PUT` / `PATCH` | `/market-research/runs/{id}` | market_researcher / admin | 調査回の開始・再開（30分リース）、進捗・完了・partial・failed（異常時は業務台帳と `ops_alerts` へ自動連携） |
| `GET` | `/market-research/runs`、`/market-research/runs/{id}` | 読取可 | 調査回一覧・詳細 |
| `POST` | `/market-research/runs/{id}/snapshots` | market_researcher / admin | 最大 50 件の観測値一括保存（同日再送は数値保持＋欠損補完＋順位統合、公開差分時は `drift_detected`＋台帳連携） |
| `GET` | `/market-research/items`、`/market-research/items/{id}/snapshots` | 読取可 | 観測対象一覧・時系列スナップショット |
| `GET` | `/market-research/rankings?platform=&week=&topic=` | 読取可 | 注目スコア・急上昇・累積人気・新着初速・価格帯（中央値/Q1/Q3）・タグ傾向 |
| `PUT` / `GET` | `/market-research/opportunities/{id}`、`/market-research/opportunities` | market_researcher / 読取可 | 商品化候補の作成（上書き不可）・一覧 |
| `POST` | `/market-research/opportunities/{id}/updates` | market_researcher / admin | 既存候補への根拠・所見追記（`client_request_id` で重複防止） |
| `POST` | `/market-research/opportunities/{id}/decision` | admin | 承認・保留・却下・工程更新（承認時にネタ帳 `sidebusiness` へ登録可） |
| `PUT` / `GET` | `/market-research/reports/{week}` | market_researcher / 読取可 | 横断週報の保存（更新時は `base_version` 必須・台帳レビュータスク自動作成）・取得 |
| `GET` / `POST` | `/sales/products` | 読取可 / admin | 自社商品一覧・登録 |
| `GET` / `POST` | `/sales/listings` | 読取可 / admin | 自社出品一覧・初版同時作成 |
| `GET` | `/sales/listings/{id}` | 読取可 | 現行版・公開版との同期状態・未審査改訂案（stale 算出付き） |
| `POST` / `GET` | `/sales/listings/{id}/revisions`、`/sales/listings/{id}/revisions/{revision_id}` | proposer / 読取可 | 改訂案提出（`client_request_id` 冪等・`base_version` 楽観的ロック）・履歴・現行版差分 |
| `POST` | `/sales/listings/{id}/revisions/{revision_id}/decision` | admin | 改訂案の採用（`FOR UPDATE` ロック＋stale 拒否 409）・却下 |
| `POST` | `/sales/listings/{id}/publications` | admin | 採用済み版の外部サイト公開・更新・非公開記録 |
| `PUT` | `/sales/listings/{id}/performance/{week}` | admin | 自社の週次実売上（注文数・売上・手数料・閲覧）登録 |

- `GET /x-posts` の一覧ページングカーソルは更新で変わらない `created_at` + `id` を使用（取得中の更新による取りこぼし防止）。
- `GET /export` に販売・市場調査の 13 テーブルを含む。
