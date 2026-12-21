interface CloudflareEnv {
	APP_AUTH_PASSWORD?: string;
	APP_AUTH_SECRET?: string;
	X_API_KEY?: string;
	X_API_SECRET?: string;
	X_ACCESS_TOKEN?: string;
	X_ACCESS_TOKEN_SECRET?: string;
	X_BEARER_TOKEN?: string;
	AUTOMATION_INGEST_SECRET?: string;
	API_KEYS?: string;
	ALERT_WEBHOOK_URL?: string;
	BLOG_PUBLIC_INDEX_URL?: string;
	BLOG_PREAPPROVE_CHECKS?: string;
	BLOG_PUBLISH_GATE?: string;
	OLD_URL_REDIRECT_UNTIL?: string;
	GOOGLE_SERVICE_ACCOUNT_EMAIL?: string;
	GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?: string;
	APP_PUBLIC_URL?: string;
	/** OpenClaw Control UI（Cloudflare Tunnel 等で公開した URL） */
	OPENCLAW_CONTROL_UI_URL?: string;
	/** Workers AI（文字起こし）。未設定時は CF_API_TOKEN */
	CF_WORKERS_AI_API_TOKEN?: string;
	/** Web分析。文字起こし用トークンとは別 */
	CF_ANALYTICS_API_TOKEN?: string;
	/** 文字起こしの予備。Web分析では使わない */
	CF_API_TOKEN?: string;
	CLOUDFLARE_API_TOKEN?: string;
	GEMINI_API_KEY?: string;
	GOOGLE_TASKS_IMPERSONATE_EMAIL?: string;
	GOOGLE_TASKS_CLIENT_ID?: string;
	GOOGLE_TASKS_CLIENT_SECRET?: string;
	GOOGLE_TASKS_REFRESH_TOKEN?: string;
	GOOGLE_TASKS_OAUTH_REDIRECT_URI?: string;
	GOOGLE_TASKS_LIST_ID?: string;
	GOOGLE_TASKS_LIST_TITLE?: string;
	GOOGLE_TASKS_DEFAULT_EMPLOYEE_ID?: string;
	BLOG_DRAFTS_SHEET_AUTO_SYNC?: string;
	CF_ACCOUNT_ID?: string;
	/** カンマ区切り（ゾーン apex）。未設定なら active ゾーンをすべて表示 */
	CF_ANALYTICS_ZONE_NAMES?: string;
	/** @deprecated CF_ANALYTICS_ZONE_NAMES と同義 */
	CF_ANALYTICS_ZONES?: string;
	/** カンマ区切り。HTTP ホスト名別表で表示する Host のみ（未設定なら上位をすべて） */
	CF_ANALYTICS_HTTP_HOSTS?: string;
	/**
	 * ゾーンに無い Pages ホスト（カンマ区切り）。未設定なら kurayoshi-climb.pages.dev。
	 * 空文字は追加しない。取得には Account Analytics Read が必要。
	 */
	CF_ANALYTICS_PAGES_HOSTS?: string;
	CF_WORKER_NAME?: string;
	NEXTJS_ENV?: string;
	DATABASE_URL?: string;
	MEDIA_ROOT?: string;
}
