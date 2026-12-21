/**
 * 運用中の自動化カタログ。
 * Cursor Automations と、アプリ／インフラ側のプログラム実行を区別して管理する。
 *
 * 正本は各実装の `@automation` 注釈（規約: .cursor/rules/automation-annotation.mdc）。
 * 同期手順: .cursor/rules/automation-catalog-sync.mdc
 * 「自動化を抽出して」と依頼すると、注釈からこの配列を差分更新する。
 *
 * 外部アプリ分は D1 `remote_automations` に push され、表示時にマージする。
 */

export type AutomationRunner = "cursor" | "program" | "manual";

export type AutomationStatus = "active" | "none" | "manual";

export type AutomationEntry = {
	id: string;
	name: string;
	runner: AutomationRunner;
	status: AutomationStatus;
	/** 何がきっかけで動くか */
	trigger: string;
	/** 何をするか */
	summary: string;
	/** 実装・設定の所在 */
	location: string;
	/** 関連画面があれば */
	href?: string;
	/** 自アプリ固定カタログ用。リモート行は D1 の source を使う */
	source?: string;
};

export const LOCAL_AUTOMATION_SOURCE = "ai-org";

export const RUNNER_LABEL: Record<AutomationRunner, string> = {
	cursor: "Cursor 自動実行",
	program: "プログラム自動実行",
	manual: "手動実行（参考）",
};

export const RUNNER_HINT: Record<AutomationRunner, string> = {
	cursor:
		"Cursor Automations（Cloud Agent）。スケジュールや外部イベントでエージェントが起動し、指示どおり作業する。",
	program:
		"アプリ／インフラのコードが実行する。Cloudflare Workers Cron など、エージェントを介さない定型処理。",
	manual:
		"人が UI から明示的に押したときだけ動く。自動実行ではないが、同じ処理を手動で起動できる入口。",
};

export const STATUS_LABEL: Record<AutomationStatus, string> = {
	active: "稼働中",
	none: "未設定",
	manual: "手動のみ",
};

export const HEALTH_LABEL = {
	ok: "正常",
	degraded: "異常",
	unknown: "未実行",
} as const;

/**
 * @automation から同期される自アプリ一覧。
 * Cursor Automations はリポ外のため、未設定プレースホルダをここに置く。
 */
export const AUTOMATIONS: AutomationEntry[] = [
	{
		id: "x-due-cron",
		name: "X 予約投稿（API・停止中）",
		runner: "program",
		status: "none",
		trigger: "systemd timer（毎分）※API投稿は無効",
		summary:
			"有料X APIを使わない方針のため停止。予約分はスタジオフーズ広報（Grok Bot）がブラウザ経由で投稿する。",
		location: "scripts/run-cron.ts → runXDueCron（no-op） / Grok Bot ルーチン「Xブラウザ投稿」",
		href: "/x-schedule",
		source: LOCAL_AUTOMATION_SOURCE,
	},
	{
		id: "x-due-ui",
		name: "X 予約分をいま投稿",
		runner: "manual",
		status: "manual",
		trigger: "X投稿スケジュール画面のボタン",
		summary: "API投稿停止中。押しても X API は呼ばない。予約はブラウザ投稿ルーチンが処理する。",
		location: "RunDuePostsButton → runDueXPosts",
		href: "/x-schedule",
		source: LOCAL_AUTOMATION_SOURCE,
	},
	{
		id: "x-one-ui",
		name: "X へ単発投稿",
		runner: "manual",
		status: "manual",
		trigger: "予定一覧の行アクション「Xへ投稿」",
		summary: "API投稿停止中。予約はブラウザ投稿ルーチンが処理する。",
		location: "PostXPostNowButton → postXPostNow → publishXPostNow",
		href: "/x-schedule",
		source: LOCAL_AUTOMATION_SOURCE,
	},
	{
		id: "app-requirements-cursor",
		name: "App 要件定義の自動実装",
		runner: "cursor",
		status: "none",
		trigger: "手動 / スケジュール（Cursor Automations で設定）",
		summary:
			"export API から承認済み要件を取得し、dev_folder のリポで実装する。完了判定後の要件にはテスト結果を requirement_id 付きで残せる。",
		location:
			"src/app/api/internal/requirements/route.ts → docs/cursor-automation-app-requirements.md",
		href: "/apps/requirements",
		source: LOCAL_AUTOMATION_SOURCE,
	},
	/**
	 * @automation
	 * id: grokbot-x-browser-post
	 * name: X 予約投稿（ブラウザ・スタジオフーズ広報）
	 * runner: cursor
	 * status: active
	 * trigger: Grok Bot ルーチン（毎日 6:30・1日1回）
	 * summary: ai-org の x_posts で status=予約かつ scheduled_at 到来分を、ブラウザ操作で X に投稿し done にする。X API は使わない。
	 * location: Grok Bot ルーチン「Xブラウザ投稿」 + skill post-x-via-browser
	 * href: /x-schedule
	 */
	{
		id: "grokbot-x-browser-post",
		name: "X 予約投稿（ブラウザ・スタジオフーズ広報）",
		runner: "cursor",
		status: "active",
		trigger: "Grok Bot ルーチン（毎日 6:30・1日1回）",
		summary:
			"ai-org の x_posts で status=予約かつ scheduled_at 到来分を、ブラウザ操作で X に投稿し done にする。X API は使わない。",
		location:
			"Grok Bot ルーチン「Xブラウザ投稿」 → skill post-x-via-browser → /x-schedule",
		href: "/x-schedule",
		source: LOCAL_AUTOMATION_SOURCE,
	},
	/**
	 * @automation
	 * id: x-schedule-ai-comments
	 * name: X投稿へのAIコメント
	 * runner: cursor
	 * status: active
	 * trigger: 投稿済以外の X 投稿に対する AI からの投入
	 * summary: X投稿に、複数のAIが複数コメントを投入する。確認は /x-schedule。対応状況は未対応／対応済。
	 * location: POST /api/internal/x-comments → /x-schedule
	 * href: /x-schedule
	 */
	{
		id: "x-schedule-ai-comments",
		name: "X投稿へのAIコメント",
		runner: "cursor",
		status: "active",
		trigger: "投稿済以外の X 投稿に対する AI からの投入",
		summary:
			"X投稿に、複数のAIが複数コメントを投入する。確認は /x-schedule。対応状況は未対応／対応済。",
		location: "POST /api/internal/x-comments → /x-schedule",
		href: "/x-schedule",
		source: LOCAL_AUTOMATION_SOURCE,
	},
	/**
	 * @automation
	 * id: grokbot-studiofoods-blog-draft
	 * name: スタジオフーズ公式ブログ下書き（月水金）
	 * runner: cursor
	 * status: active
	 * trigger: Grok Bot ルーチン（毎週 月・水・金 9:00 JST）
	 * summary: テーマを5本一巡で選び、下書きを ai-org へ投入する。公開前に /blog-drafts で確認・承認する。
	 * location: Grok Bot ルーチン「ブログ下書き（月水金）」 → POST /api/internal/blog-drafts
	 * href: /blog-drafts
	 */
	{
		id: "grokbot-studiofoods-blog-draft",
		name: "スタジオフーズ公式ブログ下書き（月水金）",
		runner: "cursor",
		status: "active",
		trigger: "Grok Bot ルーチン（毎週 月・水・金 9:00 JST）",
		summary:
			"テーマを5本一巡（AI社員→MIERU→SODATE→農業DX→バックオフィス）で選び、下書きを ai-org へ投入する。公開（コミット／push／デプロイ）前に /blog-drafts で確認・承認する。",
		location:
			"Grok Bot ルーチン「ブログ下書き（月水金）」 → POST /api/internal/blog-drafts → /blog-drafts",
		href: "/blog-drafts",
		source: LOCAL_AUTOMATION_SOURCE,
	},
	/**
	 * @automation
	 * id: blog-draft-ai-comments
	 * name: ブログ下書きへのAIコメント
	 * runner: cursor
	 * status: active
	 * trigger: 公開済以外の下書きに対する AI からの投入
	 * summary: 未公開のブログ下書きに、複数のAIが複数コメントを投入する。確認は /blog-drafts。
	 * location: POST /api/internal/blog-comments → /blog-drafts
	 * href: /blog-drafts
	 */
	{
		id: "blog-draft-ai-comments",
		name: "ブログ下書きへのAIコメント",
		runner: "cursor",
		status: "active",
		trigger: "公開済以外の下書きに対する AI からの投入",
		summary:
			"未公開のブログ下書きに、複数のAIが複数コメントを投入する。確認は /blog-drafts。",
		location: "POST /api/internal/blog-comments → /blog-drafts",
		href: "/blog-drafts",
		source: LOCAL_AUTOMATION_SOURCE,
	},
	/**
	 * @automation
	 * id: blog-hp-sheet-sync-ui
	 * name: スタジオフーズHPブログをスプレッドシートと同期
	 * runner: manual
	 * status: manual
	 * trigger: ブログ下書き画面のボタン
	 * summary: スタジオフーズHPの下書きを指定スプレッドシートと双方向同期する。
	 * location: SyncStudiofoodsHpBlogSheetButton → syncBlogDestinationFromSheet
	 * href: /blog-drafts
	 */
	{
		id: "blog-hp-sheet-sync-ui",
		name: "スタジオフーズHPブログをスプレッドシートと同期",
		runner: "manual",
		status: "manual",
		trigger: "ブログ下書き画面のボタン",
		summary:
			"スタジオフーズHPの下書きを「ブログ記事_投稿管理」スプレッドシートと双方向同期する。画面を開いたときも同じ処理を行う。",
		location: "SyncStudiofoodsHpBlogSheetButton → syncBlogDestinationFromSheet",
		href: "/blog-drafts",
		source: LOCAL_AUTOMATION_SOURCE,
	},
	/**
	 * @automation
	 * id: blog-agri-lp-sheet-sync-ui
	 * name: 農業日誌アプリLPブログをスプレッドシートと同期
	 * runner: manual
	 * status: manual
	 * trigger: ブログ下書き画面のボタン
	 * summary: 農業日誌アプリLPの下書きを指定スプレッドシートと双方向同期する。
	 * location: SyncAgriLpBlogSheetButton → syncBlogDestinationFromSheet
	 * href: /blog-drafts
	 */
	{
		id: "blog-agri-lp-sheet-sync-ui",
		name: "農業日誌アプリLPブログをスプレッドシートと同期",
		runner: "manual",
		status: "manual",
		trigger: "ブログ下書き画面のボタン",
		summary:
			"農業日誌アプリLPの下書きを「農業_ブログ記事_投稿管理」スプレッドシートと双方向同期する。画面を開いたときも同じ処理を行う。",
		location: "SyncAgriLpBlogSheetButton → syncBlogDestinationFromSheet",
		href: "/blog-drafts",
		source: LOCAL_AUTOMATION_SOURCE,
	},
	/**
	 * @automation
	 * id: spark-sheet-sync-ui
	 * name: Google Spark をスプレッドシートから取得
	 * runner: manual
	 * status: manual
	 * trigger: 自動化一覧画面のボタン
	 * summary: Spark（Gemini）が書けないため、指定スプレッドシートの自動化一覧を取得してカタログに載せる。
	 * location: SyncSparkFromSheetButton → syncSparkAutomationsFromSheet
	 * href: /automations
	 */
	{
		id: "spark-sheet-sync-ui",
		name: "Google Spark をスプレッドシートから取得",
		runner: "manual",
		status: "manual",
		trigger: "自動化一覧画面のボタン",
		summary:
			"Spark（Gemini）が書けないため、指定スプレッドシート「Spark_自動化一覧」の内容を取得してカタログに載せる。人はシートを直接編集できる。",
		location: "SyncSparkFromSheetButton → syncSparkAutomationsFromSheet",
		href: "/automations",
		source: LOCAL_AUTOMATION_SOURCE,
	},
	{
		id: "blog-status-reconcile",
		name: "本番ブログと記事ステータスの照合",
		runner: "program",
		status: "active",
		trigger: "systemd timer（1時間ごと）",
		summary:
			"掲載先ごとに、本番一覧の slug と blog_posts の published を突き合わせ、差があれば掲示板へ通知する（スタジオフーズHP と 農業日誌アプリLP）。",
		location: "scripts/run-cron.ts → runBlogStatusReconcile",
		href: "/board",
		source: LOCAL_AUTOMATION_SOURCE,
	},
	{
		id: "google-tasks-sync-cron",
		name: "Google Tasks と業務台帳を同期",
		runner: "program",
		status: "active",
		trigger: "systemd timer（10分ごと）",
		summary:
			"Google Tasks（全リストを取得、新規の台帳タスクはリスト ai-org へ）と業務台帳を双方向同期する。認証未設定なら何もしない。",
		location: "scripts/run-cron.ts → runGoogleTasksCron → syncGoogleTasks",
		href: "/",
		source: LOCAL_AUTOMATION_SOURCE,
	},
	{
		id: "web-analytics-daily-cron",
		name: "Web分析の日次蓄積",
		runner: "program",
		status: "active",
		trigger: "systemd timer（毎日 09:30 JST）",
		summary:
			"Cloudflare の日次集計（合計・ステータス・国・ブラウザ）と、約 31 日で消えるページ別・エラー・ホスト・端末を UTC 日ごとに PostgreSQL へ upsert する。ゾーンに無い Pages ホスト（既定は kurayoshi-climb.pages.dev）はアカウントの HTTP リクエスト（人のアクセス）から同じテーブルへ入れる。直近 3 日は毎回取り直し、抜けた日は自動で埋める。",
		location: "scripts/run-cron.ts web-analytics → runWebAnalyticsCron → runWebAnalyticsIngest",
		href: "/web-analytics",
		source: LOCAL_AUTOMATION_SOURCE,
	},
	{
		id: "google-tasks-sync-ui",
		name: "Google Tasks と業務台帳を同期",
		runner: "manual",
		status: "manual",
		trigger: "業務台帳画面のボタン",
		summary: "Google Tasks（全リストを取得、新規の台帳タスクはリスト ai-org へ）と業務台帳を双方向同期する（手動）。",
		location: "SyncGoogleTasksButton → syncGoogleTasksNow",
		href: "/",
		source: LOCAL_AUTOMATION_SOURCE,
	},
	/**
	 * @automation
	 * id: cursor-automations
	 * name: Cursor Automations
	 * runner: cursor
	 * status: none
	 * trigger: 未設定（スケジュール／Git／Slack 等）
	 * summary: Cursor 上の Cloud Agent による自動実行。本リポジトリ向け Automation は現時点で未登録。
	 * location: Cursor Dashboard → Automations（リポジトリ外の設定）
	 */
	{
		id: "cursor-automations",
		name: "Cursor Automations",
		runner: "cursor",
		status: "none",
		trigger: "未設定（スケジュール／Git／Slack 等）",
		summary:
			"Cursor 上の Cloud Agent による自動実行。本リポジトリ向け Automation は現時点で未登録。追加する場合は Cursor の Automations から設定する。",
		location: "Cursor Dashboard → Automations（リポジトリ外の設定）",
		source: LOCAL_AUTOMATION_SOURCE,
	},
];

export function localAutomationsWithSource() {
	return AUTOMATIONS.map((entry) => ({
		...entry,
		source: entry.source ?? LOCAL_AUTOMATION_SOURCE,
	}));
}
