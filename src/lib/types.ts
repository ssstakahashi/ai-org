export type TaskStatus = "draft" | "approved" | "scheduled" | "done" | "failed";

export type Employee = {
	id: string;
	name: string;
	role: string;
	/** 担当領域 */
	area: string;
	/** 職務権限 */
	authority: string;
	/** #rrggbb。空文字はデフォルト表示 */
	color: string;
	/** #rrggbb。空文字は color と同じ */
	text_color: string;
	sort_order: number;
	created_at: string;
};

export type Category = {
	id: string;
	name: string;
	/** #rrggbb。空文字はデフォルト表示 */
	color: string;
	sort_order: number;
	created_at: string;
	updated_at: string;
};

/** タスクをまとめるグループ（マスタ） */
export type TaskGroup = {
	id: string;
	name: string;
	/** #rrggbb。空文字はデフォルト表示 */
	color: string;
	sort_order: number;
	created_at: string;
	updated_at: string;
};

export type Tag = {
	id: string;
	name: string;
	/** #rrggbb。空文字はデフォルト表示 */
	color: string;
	/** #rrggbb。空文字は color と同じ */
	text_color: string;
	created_at: string;
};

/** ページ台帳（カテゴリ・タグで分類） */
export type Page = {
	id: string;
	title: string;
	path: string;
	body: string;
	category_id: string | null;
	sort_order: number;
	created_at: string;
	updated_at: string;
};

export type PageWithCategory = Page & {
	category_name: string | null;
	category_color: string | null;
	tags: Tag[];
};

/** 組織ルール（マスタ） */
export type OrgRule = {
	id: string;
	title: string;
	body: string;
	sort_order: number;
	/** 0=無効, 1=有効 */
	is_active: number;
	created_at: string;
	updated_at: string;
};

/** 職務権限表として固定表示する組織ルールの id */
export const AUTHORITY_ORG_RULE_ID = "rule-authority-matrix";

export type Task = {
	id: string;
	employee_id: string;
	title: string;
	body: string;
	image_key: string | null;
	status: TaskStatus;
	start_at: string | null;
	end_at: string | null;
	notes: string;
	category_id: string | null;
	task_group_id: string | null;
	recurrence_series_id: string | null;
	created_at: string;
	updated_at: string;
};

/** 繰り返しタスクの編集・削除の適用範囲 */
export type RecurrenceEditScope = "this" | "future" | "all";

export const RECURRENCE_EDIT_SCOPE_LABEL: Record<RecurrenceEditScope, string> = {
	this: "このタスクのみ",
	future: "これ以降のすべて",
	all: "シリーズ全体",
};

export type TaskLink = {
	id: string;
	task_id: string;
	url: string;
	label: string;
	sort_order: number;
	created_at: string;
};

export type TaskWithEmployee = Task & {
	employee_name: string;
	employee_role: string;
	employee_color: string;
	employee_text_color: string;
	category_name: string | null;
	category_color: string | null;
	task_group_name: string | null;
	task_group_color: string | null;
	tags: Tag[];
	links: TaskLink[];
};

/** X投稿の投稿先アカウント。増やすときは OPTIONS と LABEL を追加する */
export const X_POST_DESTINATION_OPTIONS = [
	"studiofoods",
	"agri",
	"mieru",
	"mieru_manga",
	"studiofoods_official",
] as const;

export type XPostDestination = (typeof X_POST_DESTINATION_OPTIONS)[number];

export const X_POST_DESTINATION_LABEL: Record<XPostDestination, string> = {
	studiofoods: "@MIERUagri_漫画",
	agri: "@MIERUagri",
	mieru: "@MIERUkaikei",
	mieru_manga: "@MIERUkaikei_漫画",
	studiofoods_official: "@studio_foods",
};

export const X_POST_DESTINATION_DEFAULT: XPostDestination = "studiofoods";

/** X投稿（業務タスクとは別テーブル） */
export type XPost = {
	id: string;
	title: string;
	body: string;
	image_key: string | null;
	status: TaskStatus;
	scheduled_at: string | null;
	notes: string;
	destination: XPostDestination;
	/** 投稿先タブ内の分野（キー）。表示は x-post-content-subcategories */
	content_subcategory: string;
	x_post_id: string | null;
	last_error: string;
	created_at: string;
	updated_at: string;
};

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
	draft: "下書き",
	approved: "承認済",
	scheduled: "予約",
	done: "完了",
	failed: "失敗",
};

export const X_POST_STATUS_LABEL = TASK_STATUS_LABEL;

export const X_POST_STATUS_OPTIONS = [
	"draft",
	"approved",
	"scheduled",
	"done",
	"failed",
] as const satisfies readonly TaskStatus[];

/** X投稿への AI コメント（1記事に複数可） */
export type XPostCommentStatus = "open" | "done";

export type XPostComment = {
	id: string;
	x_post_id: string;
	employee_id: string | null;
	author_name: string;
	source: string;
	body: string;
	status: XPostCommentStatus;
	created_at: string;
	employee_name: string | null;
	employee_color: string | null;
	employee_text_color: string | null;
};

export const X_POST_COMMENT_STATUS_OPTIONS = [
	"open",
	"done",
] as const satisfies readonly XPostCommentStatus[];

export const X_POST_COMMENT_STATUS_LABEL: Record<XPostCommentStatus, string> = {
	open: "未対応",
	done: "対応済",
};

export const X_POST_COMMENT_STATUS_CLASS: Record<XPostCommentStatus, string> = {
	open: "status-draft",
	done: "status-done",
};

export type AppRequirementStatus =
	| "draft"
	| "approved"
	| "considering"
	| "in_progress"
	| "done"
	| "cancelled";

export type AppRequirementStatusLogEvent = "created" | "status_changed";
export type AppRequirementStatusLogActorKind = "screen" | "bot";

/** 要件の追加・ステータス変更の履歴（実行者つき） */
export type AppRequirementStatusLogEntry = {
	id: string;
	requirement_id: string;
	event: AppRequirementStatusLogEvent;
	from_status: AppRequirementStatus | "";
	to_status: AppRequirementStatus;
	actor: string;
	actor_kind: AppRequirementStatusLogActorKind;
	created_at: string;
};

/** App ごとの要件定義 */
export type AppRequirement = {
	id: string;
	app_name_id: string;
	title: string;
	body: string;
	status: AppRequirementStatus;
	sort_order: number;
	created_at: string;
	updated_at: string;
	/** status が done になった時刻。done 以外は null */
	completed_at: string | null;
};

export type AppRequirementWithApp = AppRequirement & {
	app_name: string;
	app_name_color: string;
	app_name_text_color: string;
	app_name_icon: string;
	tags: Tag[];
};

export const APP_REQUIREMENT_STATUS_LABEL: Record<AppRequirementStatus, string> = {
	draft: "下書き",
	approved: "承認済",
	considering: "検討中",
	in_progress: "対応中",
	done: "完了",
	cancelled: "取消",
};

export const APP_REQUIREMENT_STATUS_OPTIONS = [
	"draft",
	"approved",
	"in_progress",
	"considering",
	"done",
	"cancelled",
] as const satisfies readonly AppRequirementStatus[];

/** 要件の添付画像の上限と形式（画面とサーバーで共通） */
export const MAX_REQUIREMENT_IMAGES = 10;
export const MAX_REQUIREMENT_IMAGE_BYTES = 8 * 1024 * 1024;
export const REQUIREMENT_IMAGE_ACCEPT = "image/png,image/jpeg,image/webp";

/** App 要件への添付画像（1要件に最大 10 枚）。url は要約表示用のログイン必須パス */
export type AppRequirementImage = {
	id: string;
	requirement_id: string;
	file_name: string;
	content_type: string;
	size_bytes: number;
	caption: string;
	source: string;
	sort_order: number;
	created_at: string;
	url: string;
};

/** App 要件へのコメント（1要件に複数可。本文は Markdown） */
export type AppRequirementCommentStatus = "open" | "done";

export type AppRequirementComment = {
	id: string;
	requirement_id: string;
	employee_id: string | null;
	author_name: string;
	source: string;
	body: string;
	status: AppRequirementCommentStatus;
	created_at: string;
	updated_at: string;
	employee_name: string | null;
	employee_color: string | null;
	employee_text_color: string | null;
};

export const APP_REQUIREMENT_COMMENT_STATUS_OPTIONS = [
	"open",
	"done",
] as const satisfies readonly AppRequirementCommentStatus[];

export const APP_REQUIREMENT_COMMENT_STATUS_LABEL: Record<
	AppRequirementCommentStatus,
	string
> = {
	open: "未対応",
	done: "対応済",
};

export const APP_REQUIREMENT_COMMENT_STATUS_CLASS: Record<
	AppRequirementCommentStatus,
	string
> = {
	open: "status-draft",
	done: "status-done",
};

export type AppTestResultOutcome =
	| "pass"
	| "fail"
	| "partial"
	| "blocked"
	| "skipped"
	| "info";

/** App ごとのテスト計画（1 App 1 件） */
export type AppTestPlan = {
	id: string;
	app_name_id: string;
	body: string;
	created_at: string;
	updated_at: string;
};

export type AppTestPlanWithApp = AppTestPlan & {
	app_name: string;
	app_name_color: string;
	app_name_text_color: string;
	app_name_icon: string;
};

/** App ごとのテスト結果（逐次記録） */
export type AppTestResult = {
	id: string;
	app_name_id: string;
	requirement_id: string | null;
	title: string;
	body: string;
	outcome: AppTestResultOutcome;
	recorded_at: string;
	created_at: string;
	updated_at: string;
};

export type AppTestResultWithApp = AppTestResult & {
	app_name: string;
	app_name_color: string;
	app_name_text_color: string;
	app_name_icon: string;
	requirement_title: string;
};

export const APP_TEST_RESULT_OUTCOME_LABEL: Record<AppTestResultOutcome, string> = {
	pass: "合格",
	fail: "不合格",
	partial: "一部合格",
	blocked: "ブロック",
	skipped: "スキップ",
	info: "記録",
};

export const APP_TEST_RESULT_OUTCOME_OPTIONS = [
	"pass",
	"fail",
	"partial",
	"blocked",
	"skipped",
	"info",
] as const satisfies readonly AppTestResultOutcome[];

/** 公式ブログ下書き（確認・承認） */
export type BlogPostStatus = "draft" | "approved" | "published" | "rejected";

/** ブログ下書きの投稿先 */
export type BlogPostDestination = "studiofoods_hp" | "agri_lp";

export type BlogPost = {
	id: string;
	slug: string;
	title: string;
	excerpt: string;
	body: string;
	category: string;
	tags: string;
	thumbnail_url: string;
	/** R2 に保存した TOP 画像。あれば thumbnail_url より優先して表示する */
	thumbnail_key: string;
	/** 図表・グラフの R2 キー JSON（[{ key, name }]） */
	figure_keys: string;
	published_on: string;
	status: BlogPostStatus;
	destination: BlogPostDestination;
	notes: string;
	source: string;
	created_at: string;
	updated_at: string;
	body_hash?: string;
	thumbnail_origin?: string;
	external_check_date?: string;
	external_check_result?: string;
	rewrite_mark?: string;
	version?: number;
	published_at?: string;
	published_url?: string;
};

/** 未公開ブログ下書きへの AI コメント（1記事に複数可） */
export type BlogPostCommentStatus = "open" | "done";

export type BlogPostComment = {
	id: string;
	blog_post_id: string;
	employee_id: string | null;
	author_name: string;
	source: string;
	body: string;
	status: BlogPostCommentStatus;
	created_at: string;
	target_body_hash?: string;
	verdict?: string;
	quote?: string;
	reason?: string;
	suggestion?: string;
	resolved_by?: string;
	decision_status?: string;
	employee_name: string | null;
	employee_color: string | null;
	employee_text_color: string | null;
};

export const BLOG_POST_COMMENT_STATUS_OPTIONS = [
	"open",
	"done",
] as const satisfies readonly BlogPostCommentStatus[];

export const BLOG_POST_COMMENT_STATUS_LABEL: Record<BlogPostCommentStatus, string> = {
	open: "未対応",
	done: "対応済",
};

export const BLOG_POST_COMMENT_STATUS_ICON: Record<BlogPostCommentStatus, TaskStatus> = {
	open: "draft",
	done: "done",
};

export const BLOG_POST_COMMENT_STATUS_CLASS: Record<BlogPostCommentStatus, string> = {
	open: "status-draft",
	done: "status-done",
};

export const BLOG_POST_STATUS_LABEL: Record<BlogPostStatus, string> = {
	draft: "下書き",
	approved: "承認済",
	published: "公開済",
	rejected: "差戻し",
};

export const BLOG_POST_STATUS_OPTIONS = [
	"draft",
	"approved",
	"published",
	"rejected",
] as const satisfies readonly BlogPostStatus[];

export const BLOG_POST_STATUS_ICON: Record<BlogPostStatus, TaskStatus> = {
	draft: "draft",
	approved: "approved",
	published: "done",
	rejected: "failed",
};

export const BLOG_POST_STATUS_CLASS: Record<BlogPostStatus, string> = {
	draft: "status-draft",
	approved: "status-approved",
	published: "status-done",
	rejected: "status-failed",
};

export const BLOG_POST_DESTINATION_LABEL: Record<BlogPostDestination, string> = {
	studiofoods_hp: "スタジオフーズのHP",
	agri_lp: "農業日誌アプリLP",
};

export const BLOG_POST_DESTINATION_OPTIONS = [
	"studiofoods_hp",
	"agri_lp",
] as const satisfies readonly BlogPostDestination[];

export const BLOG_POST_DESTINATION_DEFAULT: BlogPostDestination = "studiofoods_hp";

/** アプリケーション名マスタ */
export type AppName = {
	id: string;
	name: string;
	/** 背景色 #rrggbb。空文字はデフォルト表示 */
	color: string;
	/** テキスト色 #rrggbb。空文字は背景色またはデフォルト */
	text_color: string;
	/** 先頭表示用アイコン。空文字はなし */
	icon: string;
	app_group_id: string | null;
	app_group: string;
	app_group_color: string;
	app_group_text_color: string;
	app_group_icon: string;
	app_type_id: string | null;
	app_type: string;
	app_type_color: string;
	app_type_text_color: string;
	app_type_icon: string;
	sort_order: number;
	created_at: string;
	updated_at: string;
};

/** アプリグループマスタ */
export type AppGroup = {
	id: string;
	name: string;
	/** 背景色 #rrggbb。空文字はデフォルト表示 */
	color: string;
	/** テキスト色 #rrggbb。空文字は背景色またはデフォルト */
	text_color: string;
	/** 先頭表示用アイコン。空文字はなし */
	icon: string;
	sort_order: number;
	created_at: string;
	updated_at: string;
};

/** AppType マスタ */
export type AppType = {
	id: string;
	name: string;
	/** 背景色 #rrggbb。空文字はデフォルト表示 */
	color: string;
	/** テキスト色 #rrggbb。空文字は背景色またはデフォルト */
	text_color: string;
	/** 先頭表示用アイコン。空文字はなし */
	icon: string;
	sort_order: number;
	created_at: string;
	updated_at: string;
};

/** アプリケーション開発・デプロイ App管理の1行 */
export type AppEntry = {
	id: string;
	sort_order: number;
	app_group_id: string | null;
	app_group: string;
	app_group_color: string;
	app_group_text_color: string;
	app_group_icon: string;
	app_name_id: string | null;
	name: string;
	name_color: string;
	name_text_color: string;
	name_icon: string;
	app_type_id: string | null;
	app_type: string;
	app_type_color: string;
	app_type_text_color: string;
	app_type_icon: string;
	dev_policy: string;
	dev_folder: string;
	frontend: string;
	css: string;
	backend: string;
	db: string;
	storage: string;
	port: string;
	auth: string;
	staging_url: string;
	hosting: string;
	production_url: string;
	owner: string;
	last_deployed_at: string;
	notes: string;
	created_at: string;
	updated_at: string;
};

export type AppCron = {
	id: string;
	sort_order: number;
	environment: string;
	schedule: string;
	kind: string;
	target: string;
	notes: string;
	created_at: string;
	updated_at: string;
};

export const APP_TYPE_OPTIONS = ["App", "個別App", "HP", "ブログ"] as const;
export const DEV_POLICY_OPTIONS = [
	"優先",
	"継続",
	"保留",
	"停止",
	"削除",
] as const;

export type DevPolicyOption = (typeof DEV_POLICY_OPTIONS)[number];

export type DevPolicyMeta = {
	icon: string;
	color: string;
	background: string;
};

export const DEV_POLICY_META: Record<DevPolicyOption, DevPolicyMeta> = {
	優先: { icon: "▲", color: "#9a3412", background: "#ffedd5" },
	継続: { icon: "●", color: "#166534", background: "#dcfce7" },
	保留: { icon: "■", color: "#854d0e", background: "#fef9c3" },
	停止: { icon: "◆", color: "#334155", background: "#e2e8f0" },
	削除: { icon: "×", color: "#991b1b", background: "#fee2e2" },
};

/** 開発方針が定番以外（自由入力）のときの色 */
export const DEV_POLICY_OTHER_META: DevPolicyMeta = {
	icon: "○",
	color: "#64748b",
	background: "#f1f5f9",
};

/** 開発方針が未設定のときの色 */
export const DEV_POLICY_UNSET_META: DevPolicyMeta = {
	icon: "–",
	color: "#94a3b8",
	background: "#ffffff",
};

export function getDevPolicyMeta(value: string): DevPolicyMeta {
	if ((DEV_POLICY_OPTIONS as readonly string[]).includes(value)) {
		return DEV_POLICY_META[value as DevPolicyOption];
	}
	return DEV_POLICY_OTHER_META;
}

export type DevPolicyKind = DevPolicyOption | "unset" | "other";

/** App 一覧の枠色・凡例用。優先・継続・保留・停止・削除・未設定・その他に分ける */
export function getDevPolicyKind(value: string | null | undefined): DevPolicyKind {
	const trimmed = String(value ?? "").trim();
	if (!trimmed) return "unset";
	if ((DEV_POLICY_OPTIONS as readonly string[]).includes(trimmed)) {
		return trimmed as DevPolicyOption;
	}
	return "other";
}

export const DEV_POLICY_KIND_LABEL: Record<DevPolicyKind, string> = {
	優先: "優先",
	継続: "継続",
	保留: "保留",
	停止: "停止",
	削除: "削除",
	unset: "未設定",
	other: "その他",
};

export const DEV_POLICY_KINDS: readonly DevPolicyKind[] = [
	...DEV_POLICY_OPTIONS,
	"unset",
	"other",
];

export function getDevPolicyKindMeta(kind: DevPolicyKind): DevPolicyMeta {
	if (kind === "unset") return DEV_POLICY_UNSET_META;
	if (kind === "other") return DEV_POLICY_OTHER_META;
	return DEV_POLICY_META[kind];
}

/** アプリ名・グループ・AppType マスタで選べるアイコン */
export const APP_MASTER_ICONS = [
	"●",
	"○",
	"◆",
	"◇",
	"▲",
	"△",
	"■",
	"□",
	"★",
	"☆",
	"▶",
	"◀",
	"◎",
	"✦",
	"⬡",
	"⬢",
	"⌂",
	"⚙",
	"⚡",
	"☁",
] as const;

export function normalizeAppMasterIcon(raw: unknown): string {
	const value = String(raw ?? "").trim();
	if (!value) return "";
	if ((APP_MASTER_ICONS as readonly string[]).includes(value)) {
		return value;
	}
	throw new Error("アイコンの選択が不正です");
}

export function formatMasterLabel(name: string, icon?: string | null) {
	const mark = String(icon ?? "").trim();
	return mark ? `${mark} ${name}` : name;
}
