import { BlogRuleError } from "@/lib/blog-post-rules";

export const SALES_TOPICS = ["agri", "freelance", "household", "tax"] as const;
export type SalesTopic = (typeof SALES_TOPICS)[number];

export const WATCH_METHODS = ["search", "category", "tag"] as const;
export type WatchMethod = (typeof WATCH_METHODS)[number];

export const WATCH_FREQUENCIES = ["weekly", "monthly"] as const;
export type WatchFrequency = (typeof WATCH_FREQUENCIES)[number];

export const RUN_TYPES = ["weekly", "manual"] as const;
export type RunType = (typeof RUN_TYPES)[number];

export const RUN_STATUSES = ["running", "completed", "partial", "failed", "cancelled"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const RUN_STAGES = ["collecting", "analyzing", "reporting", "done"] as const;
export type RunStage = (typeof RUN_STAGES)[number];

export const MARKET_ITEM_TYPES = ["product", "article", "magazine"] as const;
export type MarketItemType = (typeof MARKET_ITEM_TYPES)[number];

export const AVAILABILITY_VALUES = ["available", "sold_out", "unavailable", "unknown"] as const;
export type Availability = (typeof AVAILABILITY_VALUES)[number];

export const RELEVANCE_VALUES = ["relevant", "irrelevant"] as const;
export type Relevance = (typeof RELEVANCE_VALUES)[number];

export const SNAPSHOT_SOURCES = ["automated", "manual"] as const;
export type SnapshotSource = (typeof SNAPSHOT_SOURCES)[number];

export const OPPORTUNITY_KINDS = [
	"new_product",
	"improve_existing",
	"pricing",
	"cross_sell",
] as const;
export type OpportunityKind = (typeof OPPORTUNITY_KINDS)[number];

export const OPPORTUNITY_EFFORTS = ["ai_only", "ai_with_human", "human_heavy"] as const;
export type OpportunityEffort = (typeof OPPORTUNITY_EFFORTS)[number];

export const OPPORTUNITY_STATUSES = [
	"proposed",
	"approved",
	"in_production",
	"ready_to_publish",
	"published",
	"on_hold",
	"rejected",
] as const;
export type OpportunityStatus = (typeof OPPORTUNITY_STATUSES)[number];

export const PRODUCT_FORMATS = [
	"google_sheets",
	"notion",
	"excel",
	"pdf",
	"bundle",
	"other",
] as const;
export type ProductFormat = (typeof PRODUCT_FORMATS)[number];

export const PRODUCT_STATUSES = ["planning", "active", "archived"] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const LISTING_TYPES = ["product", "free_article", "paid_article", "magazine"] as const;
export type ListingType = (typeof LISTING_TYPES)[number];

export const LISTING_STATUSES = ["draft", "published", "unpublished", "archived"] as const;
export type ListingStatus = (typeof LISTING_STATUSES)[number];

export const REVISION_STATUSES = ["proposed", "accepted", "rejected"] as const;
export type RevisionStatus = (typeof REVISION_STATUSES)[number];

export const AUTHOR_AGENTS = ["gemini", "muse", "grok", "human"] as const;
export type AuthorAgent = (typeof AUTHOR_AGENTS)[number];

export const PUBLICATION_ACTIONS = ["publish", "update", "unpublish"] as const;
export type PublicationAction = (typeof PUBLICATION_ACTIONS)[number];

export type PublishSync =
	| "synced"
	| "unpublished_changes"
	| "not_published"
	| "drift_detected";

export type PlatformConstraints = {
	min_price_yen?: number;
	max_price_yen?: number;
	max_title_length?: number;
	max_tags?: number;
	max_description_length?: number;
	allowed_hosts?: string[];
	allow_subdomain_of?: string | null;
	schedule?: string;
	collection_rules?: Record<string, unknown>;
};

export type SalesPlatformRow = {
	code: string;
	name: string;
	enabled: boolean;
	constraints: PlatformConstraints;
	created_at: string;
	updated_at: string;
};

export type MarketWatchQueryRow = {
	id: string;
	platform: string;
	topic: SalesTopic;
	query: string;
	method: WatchMethod;
	url: string;
	sorts: string[];
	frequency: WatchFrequency;
	top_n: number;
	enabled: boolean;
	config_version: number;
	created_at: string;
	updated_at: string;
};

export type RunProgress = {
	queries_done: number;
	queries_total: number;
	completed_query_ids: string[];
};

export type RunLease = {
	worker_id?: string;
	expires_at?: string;
};

export type RunErrorEntry = {
	query_id?: string;
	url?: string;
	code: string;
	message: string;
};

export type MarketResearchRunRow = {
	id: string;
	platform: string;
	week: string;
	run_type: RunType;
	status: RunStatus;
	stage: RunStage;
	progress: RunProgress;
	config_snapshot: unknown[];
	started_at: string;
	heartbeat_at: string;
	finished_at: string | null;
	lease: RunLease;
	summary: string;
	errors: RunErrorEntry[];
	created_by: string;
	created_at: string;
	updated_at: string;
};

export type SnapshotRankingEntry = {
	query_id: string;
	sort: string;
	page: number;
	rank: number;
	source_url: string;
};

export type MarketItemRow = {
	id: string;
	platform: string;
	external_id: string;
	item_type: MarketItemType;
	url: string;
	seller_id: string | null;
	seller_name: string | null;
	first_seen_at: string;
	last_seen_at: string;
	watch: boolean;
	is_own: boolean;
	created_at: string;
	updated_at: string;
};

export type MarketSnapshotRow = {
	id: string;
	item_id: string;
	run_id: string;
	run_ids: string[];
	observed_at: string;
	observed_date: string;
	title: string;
	seller_name: string | null;
	price_yen: number | null;
	price_max_yen: number | null;
	price_label: string | null;
	likes: number | null;
	comments_count: number | null;
	tags: string[] | null;
	category: string | null;
	published_at: string | null;
	availability: Availability;
	relevance: Relevance;
	exclusion_reason: string | null;
	rankings: SnapshotRankingEntry[];
	platform_data: Record<string, unknown>;
	source: SnapshotSource;
	created_at: string;
	updated_at: string;
};

export type OpportunityEvidence = {
	item_id?: string;
	platform?: string;
	external_id?: string;
	snapshot_id?: string;
	note: string;
};

export type OpportunityAssessment = {
	fit: number;
	differentiation: number;
	ease: number;
};

export type OpportunityUpdateEntry = {
	run_id?: string;
	author: string;
	note: string;
	evidence?: OpportunityEvidence[];
	client_request_id?: string;
	created_at: string;
};

export type MarketOpportunityRow = {
	id: string;
	title: string;
	kind: OpportunityKind;
	target_platforms: string[];
	hypothesis: string;
	evidence: OpportunityEvidence[];
	proposed_price_yen: Record<string, number>;
	related_product_ids: string[];
	blog_idea_ids: string[];
	effort: OpportunityEffort;
	work_notes: string;
	assessment: OpportunityAssessment;
	score: number;
	score_detail: Record<string, unknown>;
	status: OpportunityStatus;
	decision: Record<string, unknown> | null;
	updates: OpportunityUpdateEntry[];
	version: number;
	created_by: string;
	created_at: string;
	updated_at: string;
};

export type MarketWeeklyReportRow = {
	week: string;
	run_ids: string[];
	body: string;
	author: string;
	version: number;
	created_at: string;
	updated_at: string;
};

export type SalesProductRow = {
	id: string;
	name: string;
	target_audience: string;
	format: ProductFormat;
	opportunity_id: string | null;
	status: ProductStatus;
	created_at: string;
	updated_at: string;
};

export type ListingContent = {
	title: string;
	description: string;
	tags: string[];
	price_yen: number;
	body: string;
	category?: string | null;
	platform_data?: Record<string, unknown>;
};

export type SalesListingRow = {
	id: string;
	product_id: string;
	platform: string;
	listing_type: ListingType;
	external_id: string | null;
	url: string | null;
	status: ListingStatus;
	current_revision_id: string | null;
	version: number;
	published_revision_id: string | null;
	market_item_id: string | null;
	drift_detected: boolean;
	drift_detail: Record<string, unknown> | null;
	created_at: string;
	updated_at: string;
};

export type SalesListingRevisionRow = {
	id: string;
	listing_id: string;
	revision_no: number;
	base_version: number;
	content: ListingContent;
	changed_fields: string[];
	author_agent: AuthorAgent;
	rationale: string;
	evidence: OpportunityEvidence[];
	status: RevisionStatus;
	client_request_id: string | null;
	reviewed_by: string | null;
	reviewed_at: string | null;
	review_comment: string | null;
	accepted_version: number | null;
	created_at: string;
	updated_at: string;
};

export type SalesPublicationRow = {
	id: string;
	listing_id: string;
	revision_id: string;
	action: PublicationAction;
	external_id: string | null;
	url: string | null;
	performed_by: string;
	performed_at: string;
	note: string;
	client_request_id: string | null;
	created_at: string;
	updated_at: string;
};

export type SalesPerformanceRow = {
	id: string;
	listing_id: string;
	week: string;
	orders: number | null;
	gross_yen: number | null;
	fee_yen: number | null;
	views: number | null;
	recorded_by: string;
	note: string;
	created_at: string;
	updated_at: string;
};

export type FieldValidationError = {
	field: string;
	message: string;
};

export const ISO_WEEK_RE = /^(\d{4})-W(0[1-9]|[1-4]\d|5[0-3])$/;
export const SLUG_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

export function throwValidation(fields: FieldValidationError[], message = "入力内容を確認してください"): never {
	throw new BlogRuleError(400, "validation", message, { fields });
}

export function rejectUnknownKeys(
	obj: Record<string, unknown>,
	allowed: readonly string[],
	prefix = "",
): FieldValidationError[] {
	const set = new Set(allowed);
	const errors: FieldValidationError[] = [];
	for (const key of Object.keys(obj)) {
		if (!set.has(key)) {
			errors.push({
				field: prefix ? `${prefix}.${key}` : key,
				message: "未知の項目です",
			});
		}
	}
	return errors;
}

export function computePublishSync(listing: SalesListingRow): PublishSync {
	if (listing.drift_detected) return "drift_detected";
	if (!listing.published_revision_id || listing.status === "draft") return "not_published";
	if (listing.published_revision_id !== listing.current_revision_id) {
		return "unpublished_changes";
	}
	return "synced";
}

export function toIsoString(value: unknown): string {
	if (value instanceof Date) return value.toISOString();
	if (typeof value === "string") return value;
	return "";
}

export function toDateString(value: unknown): string {
	if (value instanceof Date) return value.toISOString().slice(0, 10);
	if (typeof value === "string") return value.slice(0, 10);
	return "";
}

/** Date -> JST YYYY-MM-DD */
export function jstDateFromDate(date: Date): string {
	const jst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
	return jst.toISOString().slice(0, 10);
}

/** Date -> JST ISO week YYYY-Www */
export function jstIsoWeek(date: Date = new Date()): string {
	const jst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
	const tmp = new Date(Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate()));
	const dayNum = tmp.getUTCDay() || 7;
	tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
	const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
	const weekNo = Math.ceil(((tmp.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
	return `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

/** Previous ISO week string from YYYY-Www */
export function previousIsoWeek(week: string): string {
	const m = ISO_WEEK_RE.exec(week);
	if (!m) return week;
	const year = Number(m[1]);
	const wk = Number(m[2]);
	// Thursday of ISO week
	const jan4 = new Date(Date.UTC(year, 0, 4));
	const jan4Day = jan4.getUTCDay() || 7;
	const week1Mon = new Date(jan4.getTime() - (jan4Day - 1) * 86400000);
	const prevMon = new Date(week1Mon.getTime() + (wk - 2) * 7 * 86400000);
	const prevJst = new Date(prevMon.getTime() - 9 * 60 * 60 * 1000 + 12 * 3600000);
	return jstIsoWeek(prevJst);
}

/** ISO week Monday..Sunday date range (YYYY-MM-DD) */
export function isoWeekDateRange(week: string): { start: string; end: string } {
	const m = ISO_WEEK_RE.exec(week);
	if (!m) {
		const today = jstDateFromDate(new Date());
		return { start: today, end: today };
	}
	const year = Number(m[1]);
	const wk = Number(m[2]);
	const jan4 = new Date(Date.UTC(year, 0, 4));
	const jan4Day = jan4.getUTCDay() || 7;
	const week1Mon = new Date(jan4.getTime() - (jan4Day - 1) * 86400000);
	const mon = new Date(week1Mon.getTime() + (wk - 1) * 7 * 86400000);
	const sun = new Date(mon.getTime() + 6 * 86400000);
	return {
		start: mon.toISOString().slice(0, 10),
		end: sun.toISOString().slice(0, 10),
	};
}

/** Remove tracking parameters from URL */
export function normalizeExternalUrl(raw: string): string {
	const parsed = new URL(raw.trim());
	const dropPrefixes = ["utm_", "fbclid", "gclid", "ref", "from"];
	for (const key of Array.from(parsed.searchParams.keys())) {
		if (dropPrefixes.some((p) => key === p || key.startsWith(p))) {
			parsed.searchParams.delete(key);
		}
	}
	parsed.hash = "";
	return parsed.toString();
}

/** Validate URL domain & external_id against platform rules */
export function validatePlatformUrlAndId(
	platform: string,
	externalId: string,
	rawUrl: string,
	constraints?: PlatformConstraints,
): { ok: true; normalizedUrl: string } | { ok: false; message: string } {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl.trim());
	} catch {
		return { ok: false, message: "URL が不正です" };
	}
	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		return { ok: false, message: "URL は http(s) である必要があります" };
	}
	const host = parsed.hostname.toLowerCase();
	if (platform === "booth") {
		if (host !== "booth.pm" && !host.endsWith(".booth.pm")) {
			return { ok: false, message: "BOOTH の URL ドメインではありません" };
		}
		if (!/^\d+$/.test(externalId)) {
			return { ok: false, message: "BOOTH の external_id は数字IDである必要があります" };
		}
		if (!parsed.pathname.includes(`/items/${externalId}`)) {
			return { ok: false, message: "URL の商品IDが external_id と一致しません" };
		}
	} else if (platform === "note") {
		if (host !== "note.com") {
			return { ok: false, message: "note の URL ドメインではありません" };
		}
		if (!/^[nm][a-zA-Z0-9]+$/.test(externalId)) {
			return { ok: false, message: "note の external_id は n... または m... である必要があります" };
		}
		if (!parsed.pathname.includes(`/${externalId}`)) {
			return { ok: false, message: "URL の記事・マガジンIDが external_id と一致しません" };
		}
	} else if (constraints?.allowed_hosts?.length) {
		const allowed = constraints.allowed_hosts.some(
			(h) => host === h || (constraints.allow_subdomain_of && host.endsWith(`.${constraints.allow_subdomain_of}`)),
		);
		if (!allowed) {
			return { ok: false, message: `プラットフォーム ${platform} の許可ドメイン外です` };
		}
	}
	return { ok: true, normalizedUrl: normalizeExternalUrl(rawUrl) };
}

export function normalizeTags(raw: unknown): string[] {
	if (!Array.isArray(raw)) return [];
	const out: string[] = [];
	const seen = new Set<string>();
	for (const entry of raw) {
		if (typeof entry !== "string") continue;
		const cleaned = entry.trim().replace(/^#+/, "").trim();
		if (!cleaned || seen.has(cleaned)) continue;
		seen.add(cleaned);
		out.push(cleaned);
	}
	return out;
}

export function uiBaseUrl(): string {
	return (process.env.APP_BASE_URL?.trim() || "https://ai-org.studiofoods.net").replace(/\/+$/, "");
}

export function stableJsonEqual(a: unknown, b: unknown): boolean {
	return JSON.stringify(sortKeysDeep(a)) === JSON.stringify(sortKeysDeep(b));
}

function sortKeysDeep(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sortKeysDeep);
	if (value && typeof value === "object") {
		const out: Record<string, unknown> = {};
		for (const k of Object.keys(value as Record<string, unknown>).sort()) {
			out[k] = sortKeysDeep((value as Record<string, unknown>)[k]);
		}
		return out;
	}
	return value;
}
