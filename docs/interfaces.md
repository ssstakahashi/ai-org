# インターフェース仕様

関連: [overview.md](./overview.md) · [architecture.md](./architecture.md) · [database.md](./database.md)

OpenAPI / Swagger は無い。画面は App Router、更新の大半は Server Actions（[src/app/actions.ts](../src/app/actions.ts)）。

## 1. 画面一覧・遷移フロー

ナビ正本は [src/lib/app-nav.ts](../src/lib/app-nav.ts)。`/login`、`/privacy`、`/privacy-policy`、`/terms`、`/about`、および未ログインの `/` ではトップナビを出さない。ログイン後の画面では出す。トップレベルは「業務台帳」の次に「今日のタスク」（`/today`）、その次に「日記」（`/diary`）。「投稿」はドロップダウン（サイドメニューでは見出し）で、小要素はブログ下書き・ネタ・X投稿スケジュール。「情報」はドロップダウン（サイドメニューでは見出し）で、小要素は掲示板・Web分析・OpenClaw・API ルール・会計マニュアル・スタジオフーズのサービス。「組織」はドロップダウン（サイドメニューでは見出し）で、小要素は従業員・組織ルール・自動化一覧。

```mermaid
flowchart TD
  Login["/login"] --> Home["/"]
  Home --> Today["/today"]
  Home --> Diary["/diary"]
  Home --> XSchedule["/x-schedule"]
  Home --> BlogDrafts["/blog-drafts"]
  Home --> BlogIdeas["/blog-ideas"]
  Home --> Board["/board"]
  Home --> WebAnalytics["/web-analytics"]
  Home --> OpenClaw["/openclaw"]
  Home --> ApiRules["/api-rules"]
  Home --> AccountingManual["/accounting-manual"]
  AccountingManual --> AccountingManualEntry["/accounting-manual/{no}"]
  Home --> StudiofoodsServices["/studiofoods-services"]
  Home --> Automations["/automations"]
  Home --> Apps["/apps"]
  Home --> Employees["/employees"]
  Home --> OrgRules["/org-rules"]
  Home --> Pages["/pages"]
  Apps --> AppNames["/apps/names"]
  Apps --> AppGroups["/apps/groups"]
  Apps --> AppTypes["/apps/types"]
  Apps --> AppReqs["/apps/requirements"]
  OrgRules --> Authority["/org-rules/authority"]
  Pages --> PageCats["/pages/categories"]
  Pages --> PageTags["/pages/tags"]
```

| パス | 画面 | ナビ |
|---|---|---|
| `/login` | 先頭はアプリの目的とプライバシーポリシー。その下に、業務画面を開くためのパスワード欄。同意画面のホームページがこの URL でも、ログイン欄だけにはならない | なし |
| `/privacy` | プライバシーポリシー。未ログインで公開。取得する情報、利用目的、保存、第三者提供、Google Tasks の Limited Use を日英で記載。公開 URL は `https://ai-org.studiofoods.net/privacy` | なし |
| `/privacy-policy` | `/privacy` と同じプライバシーポリシー。同意画面のプライバシーポリシー URL をこちらに変えて再確認できる | なし |
| `/terms` | 利用規約。未ログインで公開。公開 URL は `https://ai-org.studiofoods.net/terms` | なし |
| `/about` | 未ログインの `/` と同じアプリ説明。同意画面のホームページ URL をこちらに変えて再確認できる | なし |
| `/robots.txt` | クローラ向け。全パスを許可し、ログインへは飛ばさない | なし |
| `/` | 未ログインではアプリの説明（見出しに目的、主な機能、Google Tasks で扱うデータ、プライバシーポリシーと利用規約への絶対 URL）。ログイン後は業務台帳（カレンダー / ガント / 看板）。タスク追加・編集のタグはキーワード入力で候補を選び、選択済みはチップとして表示し続ける。Google Tasks OAuth callback（`?code=`）もここ。未ログインの callback は `/login?next=` へ | 未ログインはなし。ログイン後はトップ |
| `/today` | 今日のタスク。業務台帳から、期間が今日（日本時間）を含むタスクと、期間の終わりが昨日以前で未完了のタスクを出す。下書きは含めない。未完了行の「完了」で `tasks.status` を `done` にする（Google Tasks 同期も既存の完了処理に乗る） | トップ |
| `/diary` | 日記。日本時間の日付ごとに 1 件（同じ日は上書き）。初期表示は今日で、`?date=YYYY-MM-DD` で日付を指定。前日・翌日・今日と日付入力で移動する。本文は Markdown のテキスト欄で、プレビュー切り替えと「保存」ボタン（自動保存はしない）。保存はほかの更新（API など）と競合したらエラーを出して上書きしない。未保存のまま移動しようとすると確認する。下に、その月の記録一覧（`?month=YYYY-MM` で月を移動）と本文の部分一致検索（`?q=`、新しい 100 件まで）。削除はない。保存は [src/app/diary/actions.ts](../src/app/diary/actions.ts) の `saveDiaryEntry` | トップ |
| `/x-schedule` | X投稿スケジュール（タブ: @MIERUagri_漫画 / @MIERUagri / @MIERUkaikei / @MIERUkaikei_漫画 / @studio_foods）。新規・編集で分野（サブカテゴリー）を選択。一覧の投稿内容に分野をチップ表示。一覧はステータス（すべて／下書き／承認済／予約／完了／失敗）で絞り込み可能。一覧のステータスは全候補をボタン表示し、ワンクリックで更新。投稿済以外の記事の AI コメント確認（未対応／対応済） | トップ（投稿） |
| `/blog-drafts` | ブログ下書きの確認・承認。一覧表に使用予定画像（TOP / 図表）を表示。確認ポップアップは本文中のインライン SVG を画像として表示。未公開記事の AI コメント確認（未対応／対応済）。Sheets 双方向同期はデフォルト無効（環境変数 `BLOG_DRAFTS_SHEET_AUTO_SYNC=1` で有効化）。notes に「本番へは出さない」を含む行は同期時の削除から保護 | トップ（投稿） |
| `/blog-ideas` | ネタの CSV アップロードと参照（タブ: SideBusiness / Agri / 税務 / DX / 業務プロセス改革 / M＆A / 労務 / 3社比較）。一覧に更新日時列を表示し、並び替え（No. 順・タイトル順・カテゴリ順・更新の新旧・SideBusiness のみ参入障壁・副業時収入の多寡。タブごとに localStorage 保存）が選べる。キーワード（タイトル・概要・詳細・タグ名など。空白区切りはすべて含む）、下書き（未転用 / ブログ下書き / X下書き / 両方）、カテゴリ、タグで絞り込め、条件もタブごとに localStorage 保存する。絞り込み中の見出しは「表示件数 / 全件」。一覧の「下書き」列に、未転用 / ブログ下書き / X下書き / 両方を出す。各ネタの転用先（ブログ / X の媒体）とタグ（ページ台帳と同じマスタ）を記録。SideBusiness タブは一覧の上に4象限（縦: 副業時の月収レンジ中央値、横: 参入難易度）を出し、点のクリックで詳細ダイアログを開く。4象限は絞り込み前の全件 | トップ（投稿） |
| `/board` | 掲示板（投稿管理シートのリンク、VERSION 履歴） | トップ（情報） |
| `/web-analytics` | Cloudflare ゾーンの HTTP トラフィック。表示期間は直近 7・14・28・90 日・1 年。日付は UTC 日（「日付(UTC)」）。過去日は DB に蓄積したデータ（`web_analytics_daily*`、毎日 09:30 JST に取り込み）、今日は Cloudflare から直接取得し、蓄積に無い日は取れる範囲で直接取得して補う。ページ別などの詳細は蓄積開始（または Cloudflare の保持 約 31 日）以降の分で、前期ぶんが揃えば前期比、揃わなければ使える期間の前半と後半を比べる。上部に全ドメインのまとめ（リクエスト・ページビュー・転送量・4xx/5xx の割合と前期比、ドメイン別の一覧、注目したいドメイン）。その下にドメインごとのタブ（`?zone=`）を置き、タブ内に指標と前期比、次の改善の候補（データから）、人気ページ、エラー（4xx/5xx）の多いパス、増えた・減ったページ、ホスト名・端末・国別、日別の推移（ユニーク訪問者つき）を出す。ゾーンに無い Pages ホスト（既定 `kurayoshi-climb.pages.dev`）も別タブで出す。こちらは人のアクセスだけを集計し、ページビューは HTML っぽいパスのリクエスト数、ユニーク訪問者・訪問数・国・端末は「—」 | トップ（情報） |
| `/openclaw` | OpenClaw Control UI へリダイレクト。`OPENCLAW_CONTROL_UI_URL` 未設定時は設定手順を表示 | トップ（情報） |
| `/api-rules` | HTTP API ルール（`docs/api-rules.md` と同期。ボットは `GET /api/v1/rules` または `/spec`） | トップ（情報） |
| `/accounting-manual` | 会計マニュアル目次（法人税決算・申告 No.1〜62） | トップ（情報） |
| `/accounting-manual/[no]` | 会計マニュアルの各項目（No.1〜62）。前後の項目と目次へ移動可 | 情報 |
| `/studiofoods-services` | スタジオフーズのサービス・規約の共有ページ（全 AI の参照元）。概要・会社情報、サービスごとの内容・料金・流れ・条件、簡易ツールと導入事例、利用規約（HAJIMERU は社内資料をもとにした確定版。ほかのサービスは未掲載の旨）とプライバシーポリシー、出典と取得日。内容は `src/lib/studiofoods-services-data*.ts` と `studiofoods-services-hajimeru-detail.ts`（公開サイトと社内資料から取得した内容。DB 不使用）。同内容を `GET /api/v1/company/services` で取得できる | トップ（情報） |
| `/automations` | 自動化カタログ / Spark / App Cron | トップ（組織） |
| `/apps` | App リスト（追加・編集の「開発方針」は優先・継続・保留・停止・削除と未設定をボタンで選ぶ。定番以外の値は「その他」の自由入力で保存でき、既存の値は変えない） | トップ（App管理） |
| `/apps/names` | App 名マスタ | App サブタブ |
| `/apps/groups` | AppGroup マスタ | App サブタブ |
| `/apps/types` | AppType マスタ | App サブタブ |
| `/apps/requirements` | App 要件定義（左の App 一覧は要件の未完了件数（下書き・承認済・対応中）・完了件数を表示し、取消は未完了に数えない。選択中の App は状態別（下書き・承認済・対応中・検討中・完了・取消）の件数をボタンで表示し、そのボタンで複数選択の状態フィルタ（絞り込み中は並び替え不可）。並びはステータス順・更新が新しい順・表示順で、並び順・状態フィルタは localStorage 保存。選んだ App は `?app=` で URL に残り、`?app=…&req=…` のリンクで開くとその App を選んで要件の詳細を開く。詳細ダイアログには添付画像（最大 10 枚。サムネイル、クリックで拡大、キャプション、削除、PNG・JPEG・WebP を画面から追加）と、紐づくテスト結果、テスト結果ページへのリンクを出す。一覧カードには画像の枚数を出す。ステータスは下書き・承認済・対応中・検討中・完了・取消で、検討中は未完了に数えない。一覧カードと詳細に「実行: 名前（日時）」（画面からは「画面」、botは API キー名。履歴が無い過去分は「記録前」）、詳細に実行履歴を出す。優先度はタグ「重要」「緊急」で表し、一覧カードに色付きバッジ、ワンクリックの付け外しボタン、追加・編集フォーム上部の選択欄を持つ。ページ上部に、選んでいる App の「重要」「緊急」の件数（完了・取消を除く。検討中は含む。状態フィルタには連動しない）を出し、押すとそのタグで絞り込む。左の App 一覧は、各 App の枠線を太め（3px）にして開発方針の色（優先・継続・保留・停止・削除・未設定（破線）・その他）で塗り分け、色の凡例を出す。選択中の App は背景色・太字・外側のリングで区別する。ステータス保存に失敗したら画面にエラーを表示する。設定の読み込み後に一覧を描画する。App 選択後の要件は、一覧でステータスをボタンから直接変更、タイトル下にタグチップ（複数可）、記録日時、完了したものは完了日時。タイトルクリックで詳細ダイアログを開き、本文は Markdown プレビュー。詳細ダイアログでもステータスをボタンから直接変更できる。フッターの編集から更新。追加・編集でタグを付与（既存マスタまたは新規作成）。各要件のコメントボタンからダイアログを開き、コメント一覧と投稿欄を表示する。名前は従業員マスタから色付きで選択、コメント欄は横幅いっぱい。未対応／対応済を切り替えられる。ボタンには件数を出し、未対応があるときは強調する。完了と判定された要件には、その場でテスト結果を記載できる。各要件の「内容をコピー」と詳細ダイアログの同じボタンで、その 1 件の本文・タグ・コメント・テスト結果を省略せずクリップボードへコピーできる。デフォルトはステータス順・完了は下・表示順は localStorage 保存） | App サブタブ |
| `/apps/test-results` | App テスト計画・テスト結果。左の App 一覧は、要件定義ページと同じ開発方針の枠色と凡例。選んだ App は `?app=` で URL に残り、リンクで開くとその App を選ぶ。結果別（合格・不合格・一部合格・ブロック・スキップ・記録）の件数をボタンで表示し、複数選択の結果フィルタにもなる。結果（outcome）ボタンは詳細ダイアログにも置く。保存に失敗したら画面にエラーを表示し、一覧で途中で切れる長文には「詳細で全文を見る」を出す。要件に紐づく結果は要件名から要件ページ（該当要件の詳細）へリンクする。左の App 一覧は表示順・件数が多い順・少ない順で並び替えでき、絞り込み可（並び・絞り込みは localStorage 保存。表示順のときは DnD）。テスト計画の本文は Markdown プレビュー表示し、Markdown の表（区切り行が無いものも含め、列数が揃っているもの）は表として表示する。編集から更新・保存する。結果一覧は要件定義と同様のカードリスト（横スクロールなし）で、結果（outcome）をボタンから直接変更できる。タイトルクリックで詳細ダイアログを開き、内容は Markdown プレビュー表示。フッターの編集から更新する。要件に紐づく結果はタイトルの下に要件名を出す | App サブタブ |
| `/employees` | AI従業員マスタ | トップ（組織） |
| `/org-rules` | 組織ルール一覧 | トップ（組織） |
| `/org-rules/authority` | 職務権限表 | 組織ルール サブタブ |
| `/pages` | ページ台帳 | トップ |
| `/pages/categories` | カテゴリマスタ | ページ サブタブ |
| `/pages/tags` | タグマスタ | ページ サブタブ |
| `/task-groups` | タスクグループマスタ | ナビ外 |
| `/categories` | `/pages/categories` へリダイレクト | — |
| `/tags` | `/pages/tags` へリダイレクト | — |

ログアウトは `/api/auth/logout`。

### 権限ごとのアクセス制御

ロール別 ACL はない。社内共有パスワード 1 本。

- **本番ホスト**: JWT Cookie `ai-org-session`（httpOnly、SameSite=lax、最大 30 日）。未ログインは `/login?next=…`。未ログインの `/`、`/about`、`/privacy`、`/privacy-policy`、`/terms`、`/robots.txt` はセッション不要で、認証シークレット未設定でも 500 にしない。`/?code=` と `/?error=` はセッションが必要。
- **localhost / 127.0.0.1**（`Host` ヘッダーが上記のとき）: 認証スキップ（[src/middleware.ts](../src/middleware.ts)）。Cloudflare Tunnel 経由の `https://ai-org.studiofoods.net` は `Host` が公開名になるため認証が有効。
- **HTTP API の詳細**（認証・エンドポイント一覧）: [api-rules.md](./api-rules.md)。画面は `/api-rules`、ボットは `GET /api/v1/rules`（HTML 既定）または `GET /api/v1/spec`（JSON 既定、`Accept: text/markdown` 可）。
- **`/api/internal/*`**: セッション対象外。ingest secret（上記 api-rules）。新規の自動処理は `/api/v1` を使う。
- **`/api/v1/*`**: セッション対象外。`X-API-Key` とロール（上記 api-rules）。
- 認証シークレット未設定の本番は 500（`Auth configuration missing`）。
- Cloudflare Access は使わない（二重認証になる）。

## 2. API仕様

HTTP API（Route Handler・`/api/v1`）の正本は [api-rules.md](./api-rules.md)。アプリ内 **情報 → API ルール**（`/api-rules`）、または `GET /api/v1/rules` / `GET /api/v1/spec`（`X-API-Key`、`reader` 以上）で同内容を取得できる。

### Server Actions（要約）

正本は [src/app/actions.ts](../src/app/actions.ts)。ネタのアップロード・転用先・タグは [src/app/blog-ideas/actions.ts](../src/app/blog-ideas/actions.ts)。

| ドメイン | 主な操作 |
|---|---|
| Employees / Categories / Tags / Task groups / Pages | list / create / update / delete（Employees は reorder あり） |
| Org rules | list / get / create / update / body 更新 / delete |
| Tasks | list / create / update / status / delete |
| X posts | list / create / update / status / delete / Sheets 同期 / 予約分投稿 / 即時投稿 / コメント一覧・対応状況 |
| Google Tasks | 今すぐ同期 / 最終実行の取得 / OAuth 完了（全リスト取得、新規はリスト ai-org） |
| Spark | シートから再取得 |
| App names / groups / types / apps / crons / requirements | list / create / update / reorder / delete。要件コメントは list / create / 対応状況の更新。ボットは `/api/v1` の `apps/requirements/{id}/comments`。要件の添付画像は upload / delete（画面）、ボットは `apps/requirements/{id}/images`（一覧・アップロード・削除・`…/file`） |
| App test plans / test results | 画面: list / save plan / create / update / update outcome / delete。ボット: `/api/v1` の `apps/test-plans`・`apps/test-results` |
| Blog | list / create / update / status / delete / コメント一覧・対応状況 / 投稿先シート同期 |
| ネタ | list / CSV アップロード / 転用先（ブログ・X の媒体）の付与と解除 / タグの付与・解除・新規追加 |

即時 X 投稿や「予約分をいま投稿」は Server Action から呼べるが、毎分 Cron（systemd timer）の X API 投稿は停止中。
