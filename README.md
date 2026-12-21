# ai-org

AI従業員が動く「会社」の司令塔。Ubuntu 上の Next.js アプリで、業務タスク台帳・X投稿・画像・担当エージェントを管理します。

## 構成

| 役割 | 技術 |
|---|---|
| アプリ | Next.js 16（本番 3080 / サーバー dev 3081。Mac ローカルは `npm run dev`） |
| DB | PostgreSQL 14（`DATABASE_URL`） |
| 画像 | ローカルディスク（`MEDIA_ROOT`） |

Ubuntu への配置、D1 / R2 からのコピー、systemd は [deploy/ubuntu/README.md](deploy/ubuntu/README.md)。

初期従業員（Obsidian `115_組織/AI従業員` 準拠）:

- 高橋昌兵（代表）
- 経営企画AI
- 開発AI
- 会計税務AI
- 受託サービスAI
- コンテンツAI
- 政治活動AI

データは用途で分離しています。

| 画面 | テーブル | 用途 |
|---|---|---|
| 業務台帳 `/` | `tasks` | AI従業員の各種業務タスク |
| X投稿スケジュール `/x-schedule` | `x_posts` / `x_post_comments` | 投稿文・画像・予約・投稿結果。投稿済以外へのAIコメント |
| ブログ下書き `/blog-drafts` | `blog_posts` / `blog_post_comments` | AI作成の公式ブログ下書きの確認・承認。未公開記事へのAIコメント |

## 開発

```bash
cd ~/Developer/ai-org/00_private/ai-org
npm install
cp .env.example .env
# DATABASE_URL を PostgreSQL 14 に向ける
npm run pg:migrate
npm run dev
```

http://localhost:3000

音声入力（タスク登録・編集）は Workers AI の REST API です。`.env` に次を追加してください（`CF_ACCOUNT_ID` は `wrangler.jsonc` の値）。

```bash
# Cloudflare ダッシュボード > Workers AI > Use REST API で作成
CF_WORKERS_AI_API_TOKEN=...
```

本番でも文字起こしは同じ REST API です（`CF_WORKERS_AI_API_TOKEN` が必要）。未設定のときだけ `CF_API_TOKEN` を見ます。

**情報 → Web分析**（`/web-analytics`）は Cloudflare GraphQL Analytics でゾーンの HTTP トラフィック（日次）と HTML パス別上位を表示します。文字起こしとは別の `CF_ANALYTICS_API_TOKEN` に **Zone → Read** と **Analytics → Read** を付与し、**Zone Resources** に対象ゾーン（または All zones）を含めてください。権限が無いとゾーン一覧が空になり、集計できません。表示ゾーン（apex）を絞る場合は `CF_ANALYTICS_ZONE_NAMES=example.com`（カンマ区切り）。HTTP ホスト名（サブドメイン・カスタムホスト名）だけ見る場合は `CF_ANALYTICS_HTTP_HOSTS=www.example.com,tenant.example.com`。ゾーンに無い Pages ホストは既定で `kurayoshi-climb.pages.dev` を別タブに出します（`CF_ANALYTICS_PAGES_HOSTS` で変更、空にすると追加しない）。このタブには **Account Analytics Read** と `CF_ACCOUNT_ID` が必要です。

本番 D1 をローカル SQLite へ上書きコピー（Cloudflare ログイン必須。PostgreSQL へ入れる前段）:

```bash
npm run db:pull
# ダンプ SQL を残す場合: npm run db:pull -- --keep
```

ローカル D1 を本番へ上書きコピー（本番データが消えるので注意）:

```bash
npm run db:push
# 確認スキップ: npm run db:push -- --yes
# ダンプ SQL を残す場合: npm run db:push -- --keep
```

※ いずれも相手側の D1 は全消ししてから入れ直します。R2 の画像はコピーしません。

Workers 実行環境での確認:

```bash
npm run preview
```

## 認証

アプリ内のパスワード認証で保護しています（`/login`）。

`src/middleware.ts` がセッション Cookie（`ai-org-session`）を検証します。ローカル `npm run dev` では認証をスキップします。

ログアウトはヘッダーの「ログアウト」から `/api/auth/logout` へ遷移します。

| 変数 | 内容 |
|---|---|
| `APP_AUTH_PASSWORD` | ログインパスワード（`.env` または `/etc/ai-org.env`） |
| `APP_AUTH_SECRET` | セッション署名用シークレット（`.env` または `/etc/ai-org.env`） |

localhost / 127.0.0.1 以外ではこの2つが無いと 500 になります。

**Cloudflare Access は外してください。** Zero Trust のアプリ保護を有効のままにすると、Access とアプリ認証が二重になりログインが不安定になります。

## 自動化の集約（外部 push）

別サーバーのアプリ（例: agri-next-backend）は、ジョブ完了時に次へ POST します。

`POST /api/internal/automation-ingest`

| 変数 | 内容 |
|---|---|
| `AUTOMATION_INGEST_SECRET` | push 認証用共有シークレット |

`AUTOMATION_INGEST_SECRET` は `.env` または `/etc/ai-org.env` に書きます。

アプリ側は共有シークレットのみ検証します（middleware では認証をスキップ）。

対象パス:

- `POST /api/internal/automation-ingest` — 外部アプリからの自動化カタログ push
- `GET /api/internal/requirements` — App 要件定義の export（Cursor Automation 用）
- `POST /api/internal/blog-drafts` — 公式ブログ下書きの投入（Grok Bot 用）
- `GET /api/internal/blog-drafts` — 下書き一覧（`status` で絞り込み可。各記事に `comments` を含む）
- `GET` / `POST /api/internal/blog-comments` — 未公開下書きへの AI コメント一覧 / 投入
- `GET /api/internal/x-posts` — X投稿一覧（`status` / `destination` で絞り込み可。各投稿に `comments` を含む）
- `GET` / `POST /api/internal/x-comments` — 投稿済以外の X 投稿への AI コメント一覧 / 投入
- `GET /api/internal/spark-automations` — Google Spark 自動化の現在値
- `POST /api/internal/spark-automations` — スプレッドシートから Spark 自動化を再取得

### App 要件定義 export

承認済み要件を Markdown で取得します（Cursor Automation が読み取る）。

```bash
curl -sS \
  -H "Authorization: Bearer $AUTOMATION_INGEST_SECRET" \
  "https://<ai-org-host>/api/internal/requirements?all=1"
```

| クエリ | 説明 |
|---|---|
| `all=1` | 全 App |
| `app_name_id=<id>` | App マスタ id で絞り込み |
| `app=<名前>` | App 名で絞り込み |
| `status=approved` | デフォルト（`draft` 等も指定可） |

管理画面: `/apps/requirements`  
セットアップ手順: [docs/cursor-automation-app-requirements.md](./docs/cursor-automation-app-requirements.md)

要件ごとの修正確認や PR の記録は、下の「App 要件のコメント」に書きます。テスト結果（`app_test_results`）はテストの成否用です。

agri 側の適用手順: [integrations/agri-next-backend/README.md](./integrations/agri-next-backend/README.md)

一覧: `/automations`

## ブログ下書きの確認・承認

AI（Grok Bot）が作成した公式ブログの下書きを `/blog-drafts` で確認し、承認します。承認はステータス変更のみで、studiofoods-public への公開（コミット／push／デプロイ）は別作業です。

| ステータス | 意味 |
|---|---|
| 下書き | 確認待ち |
| 承認済 | 人が内容を承認した |
| 公開済 | サイトへ反映済み |
| 差戻し | 修正が必要 |

投入（認証は `AUTOMATION_INGEST_SECRET`）:

```bash
curl -sS -X POST \
  -H "Authorization: Bearer $AUTOMATION_INGEST_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"title":"記事タイトル","slug":"example-slug","body":"本文","category":"経営","tags":["AI","DX"]}' \
  "https://<ai-org-host>/api/internal/blog-drafts"
```

同じ `slug`（または `id`）で再投入すると下書きに戻して上書きします。承認済み一覧の取得は `GET /api/internal/blog-drafts?status=approved` です。

未公開（下書き / 承認済 / 差戻し）の記事には、複数の AI が複数コメントを投入できます。公開済への投入は拒否します。コメントは `status=open`（未対応）で入り、`/blog-drafts` の確認ダイアログで対応済にできます。

```bash
curl -sS -X POST \
  -H "Authorization: Bearer $AUTOMATION_INGEST_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"blog_post_id":"blog_...","employee_id":"emp-dev","source":"grokbot","body":"見出しを短くした方がよいです。"}' \
  "https://<ai-org-host>/api/internal/blog-comments"
```

`slug`（必要なら `destination`）でも指定できます。`employee_id` は AI 従業員マスタの id です。

## X投稿への AI コメント

投稿済以外（下書き / 承認済 / 予約 / 失敗）の X 投稿には、複数の AI が複数コメントを投入できます。投稿済への投入は拒否します。コメントは `status=open`（未対応）で入り、`/x-schedule` の詳細ダイアログで対応済にできます。一覧では件数と未対応数が分かります。

```bash
curl -sS \
  -H "Authorization: Bearer $AUTOMATION_INGEST_SECRET" \
  "https://<ai-org-host>/api/internal/x-posts?status=draft"

curl -sS -X POST \
  -H "Authorization: Bearer $AUTOMATION_INGEST_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"x_post_id":"xpost_...","employee_id":"emp-dev","source":"grokbot","body":"ハッシュタグを1つに絞った方がよいです。"}' \
  "https://<ai-org-host>/api/internal/x-comments"
```

`title`（必要なら `destination`）でも指定できます。`employee_id` は AI 従業員マスタの id です。

## App 要件のコメント

要件ごとに、修正確認（根拠ファイル・コミット）や「PR を作りました」を Markdown で残せます。画面は `/apps/requirements` の各要件（一覧と投稿欄、未対応／対応済）。`status` は `open`（未対応）/ `done`（対応済）です。要件を削除するとコメントも消えます。

`GET` は reader 以上、`POST` と `PATCH` は writer 以上（`writer` と `admin`）。`GET /api/v1/apps/requirements` の各要件には `comment_count` が付きます。

```bash
curl -sS \
  -H "X-API-Key: $API_KEY" \
  "https://<ai-org-host>/api/v1/apps/requirements/req_.../comments"

curl -sS -X POST \
  -H "X-API-Key: $API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"author_name":"開発AI","source":"cursor","body":"修正確認しました。根拠: src/foo.ts、commit abc123。"}' \
  "https://<ai-org-host>/api/v1/apps/requirements/req_.../comments"

curl -sS -X PATCH \
  -H "X-API-Key: $API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"status":"done"}' \
  "https://<ai-org-host>/api/v1/apps/requirements/req_.../comments/reqc_..."
```

`author_name`（または `author`）と `source` を省略すると API キー名になります。任意で `employee_id`。要件が無いときは `404` `not_found` です。

## App 要件の添付画像

要件ごとに画像（スクショなど）を最大 10 枚まで添付できます。1 枚 8MB まで、PNG・JPEG・WebP。画面は `/apps/requirements` の要件詳細（サムネイル、拡大、キャプション、削除）。画像はサーバーの `MEDIA_ROOT` に保存し、画面での閲覧はログイン必須（`/api/app-requirement-images/{id}`）です。

`GET` は reader 以上、`POST` と `DELETE` は writer 以上。`GET /api/v1/apps/requirements` の各要件には `image_count` が付きます。

```bash
curl -sS -X POST \
  -H "X-API-Key: $API_KEY" \
  -F "image=@screenshot.png" -F "caption=一覧画面の改善案" \
  "https://<ai-org-host>/api/v1/apps/requirements/req_.../images"

curl -sS -H "X-API-Key: $API_KEY" \
  "https://<ai-org-host>/api/v1/apps/requirements/req_.../images"

curl -sS -H "X-API-Key: $API_KEY" -o screenshot.png \
  "https://<ai-org-host>/api/v1/apps/requirements/req_.../images/reqimg_.../file"

curl -sS -X DELETE -H "X-API-Key: $API_KEY" \
  "https://<ai-org-host>/api/v1/apps/requirements/req_.../images/reqimg_..."
```

エラーは `400` `validation`（`image` が無い）、`400` `unsupported_media_type`、`404` `not_found`、`409` `image_limit`（11 枚目）、`413` `payload_too_large`（8MB 超）です。詳細は `docs/api-rules.md`。

## X 自動投稿

予約ステータスかつ `scheduled_at` を過ぎた `x_posts` を、毎分の Cron で投稿します。

| 変数 | 内容 |
|---|---|
| `X_API_KEY` | Consumer Key（API Key） |
| `X_API_SECRET` | Consumer Secret |
| `X_ACCESS_TOKEN` | Access Token（Read and write） |
| `X_ACCESS_TOKEN_SECRET` | Access Token Secret |
| `X_BEARER_TOKEN` | 任意（読み取り用） |

値は `.env` または `/etc/ai-org.env` に書きます。

```bash
# .env に書く: X_API_KEY
# .env に書く: X_API_SECRET
# .env に書く: X_ACCESS_TOKEN
# .env に書く: X_ACCESS_TOKEN_SECRET
```

`/x-schedule` から「予約分をいま投稿」または行の「Xへ投稿」でも実行できます。

## Google スプレッドシート（ブログ下書き・Spark）

| 変数 | 内容 |
|---|---|
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | Service Account の client_email |
| `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | Service Account の private_key（PEM。`\n` エスケープ可） |
| `APP_PUBLIC_URL` | 任意。ブログ同期で画像 URL を絶対パスにするときのサイト URL |

ブログ下書きの Sheets 双方向同期および Spark 自動化一覧の取得で利用します。X投稿スケジュール（`/x-schedule`）は DB のみで、スプレッドシートとは同期しません。

## Google Spark 自動化の取得

Spark（Gemini）は ai-org を直接編集できないため、指定スプレッドシートの内容を `/automations` へ取り込みます。人はシートを直接編集できます。

取得元（固定）: [Spark_自動化一覧](https://docs.google.com/spreadsheets/d/1yAQXXH7yYkZ9Xm89tGKoUwqnDFXOZ6XfdXm0T1pQZwA/edit?gid=0#gid=0)

列: `ID` / `自動化タイトル` / `ステータス` / `実行タイミング` / `処理内容・プロンプト`

上記と同じ `GOOGLE_SERVICE_ACCOUNT_EMAIL` / `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` を使い、シートを Service Account に **閲覧者** で共有してください。

`/automations` を開いたとき、および「スプレッドシートから取得」ボタンで再取得します。

```bash
curl -sS -X POST \
  -H "Authorization: Bearer $AUTOMATION_INGEST_SECRET" \
  "https://<ai-org-host>/api/internal/spark-automations"
```

## Google Tasks ↔ 業務台帳

`/` の業務台帳と Google Tasks を双方向同期します（10分ごと Cron、または画面の「Google Tasks と同期」）。

同期するフィールド: タイトル / 本文（Google の notes） / 完了状態 / 期日の日付（`end_at` の日付 ↔ Google `due`。時刻は Google API が持てない）。担当・カテゴリ・タグ・画像・繰り返しは ai-org 側のみです。

Google の完了は台帳の `done`、それ以外は Google では未完了です。Google で未完了に戻したとき、台帳が `done` なら `approved` に戻し、下書き・予約などは上書きしません。

対象リストは既定で名称 `ai-org`（無ければ作成）。`GOOGLE_TASKS_LIST_ID` で固定もできます。

認証は次のいずれかです。Sheets 用サービスアカウントを共有するだけでは Tasks に届きません。

| 変数 | 内容 |
|---|---|
| `GOOGLE_TASKS_CLIENT_ID` / `GOOGLE_TASKS_CLIENT_SECRET` / `GOOGLE_TASKS_REFRESH_TOKEN` | 個人 Gmail 向け OAuth（優先） |
| `GOOGLE_TASKS_IMPERSONATE_EMAIL` | Workspace ドメイン全体委任。既存の `GOOGLE_SERVICE_ACCOUNT_EMAIL` / `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` でこのユーザーになりすます |
| `GOOGLE_TASKS_LIST_TITLE` | 任意。既定 `ai-org` |
| `GOOGLE_TASKS_LIST_ID` | 任意。指定時はリスト名を使わない |
| `GOOGLE_TASKS_DEFAULT_EMPLOYEE_ID` | Google から新規取込したときの担当。未設定なら `sort_order` 先頭の従業員 |

セットアップ:

1. Google Cloud で **Tasks API** を有効化
2. 個人 Google アカウントなら OAuth クライアントを作り、スコープ `https://www.googleapis.com/auth/tasks` のリフレッシュトークンを発行して Secrets に入れる
3. Google Workspace なら管理コンソールでサービスアカウントにドメイン全体委任（同じスコープ）を付け、なりすますユーザーのメールを `GOOGLE_TASKS_IMPERSONATE_EMAIL` に入れる
4. 初回は片方を空にして同期した方が、タイトルだけの重複が起きにくい

```bash
# .env に書く: GOOGLE_TASKS_CLIENT_ID
# .env に書く: GOOGLE_TASKS_CLIENT_SECRET
# .env に書く: GOOGLE_TASKS_REFRESH_TOKEN
# または Workspace:
# .env に書く: GOOGLE_TASKS_IMPERSONATE_EMAIL
```

## デプロイ

本番は Ubuntu + Cloudflare Tunnel です。手順の詳細は [deploy/ubuntu/README.md](deploy/ubuntu/README.md)。

```bash
# 初回のみ: Server Action ID をビルド間で安定させる（必須）
openssl rand -base64 32
# → .env に追記（git には入れない）
# NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=...

bun run deploy              # next build → systemd restart（変更があれば commit → push）
bun run deploy --no-git     # サーバー上だけ再ビルド・再起動
# bun run deploy -- "コミットメッセージ"
```

`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` は **ビルド時** に使います。`.env` または `/etc/ai-org.env` に固定値で置き、`next build` の前に読み込みます（`scripts/check-build-env.sh` が検証）。

Workers（OpenNext）へのデプロイは本番では使いません。移行・検証用のみ `bun run deploy:workers` / `bun run preview`。

D1 `ai-org` と R2 `ai-org-media` は移行元として残しています。リモート D1 マイグレーションが必要なときだけ:

```bash
npx wrangler d1 migrations apply ai-org --remote   # 未適用時のみ
```

### Server Action エラー（`Failed to find Server Action`）

デプロイ後にブラウザが古い JS を保持していると、新規タスク保存などでこのエラーが出ます。

| 対策 | 内容 |
|---|---|
| 即時 | ページを再読み込み（Cmd+Shift+R） |
| ビルド | `.env` の `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` を固定値で維持 |

## これから足すもの

- 従業員ごとのダッシュボード
- AI エージェントからの API 更新
