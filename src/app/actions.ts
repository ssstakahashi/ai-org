"use server";

import { revalidatePath } from "next/cache";
import { runInBackground } from "@/lib/app-env";
import {
	REQUIREMENT_LOG_SCREEN_ACTOR,
	getRequirementStatus,
	listRequirementStatusLog,
	recordRequirementStatusEvent,
} from "@/lib/app-requirement-status-log";
import {
	ensurePriorityTagId,
	isPriorityTagName,
	type PriorityTagName,
} from "@/lib/requirement-priority-tags";
import { getBoundEnv, getDb, getMediaBucket, newId, queryInChunks } from "@/lib/db";
import { copyTaskImage, getUploadFile, getUploadFiles, putBlogPostImage, putTaskImage, putXPostImage } from "@/lib/media-upload";
import {
	addRequirementImage,
	deleteRequirementImage,
	deleteRequirementImageFiles,
	listRequirementImageKeys,
	listRequirementImages,
} from "@/lib/app-requirement-images";
import { BlogRuleError } from "@/lib/blog-post-rules";
import { LOCAL_SOURCE, recordAutomationRun } from "@/lib/automation-ingest";
import { pullSparkAutomationsFromSheet } from "@/lib/spark-sheet-sync";
import { publishDueXPosts, publishXPostNow, type PublishResult } from "@/lib/publish-x-posts";
import { isSheetsSyncConfigured } from "@/lib/google-sheets-sync-env";
import {
	removeBlogPostFromAllSheets,
	syncBlogPostToSheetById,
	syncBlogPostsWithSheet,
	type BlogSheetSyncResult,
} from "@/lib/blog-posts-sheets-sync";
import {
	isGoogleTasksSyncConfigured,
	listGoogleTaskSyncRefs,
	deleteGoogleTasksByRefs,
	pushGoogleTasksByIds,
	saveGoogleTasksOauthRefreshToken,
	syncGoogleTasks,
	type GoogleTasksSyncResult,
} from "@/lib/google-tasks-sync";
import { exchangeGoogleOauthCode } from "@/lib/google-auth";
import type { GoogleTasksLastRun } from "@/lib/google-tasks-sync-format";
import { verifyGoogleTasksOauthState } from "@/lib/app-auth";
import {
	expandRecurrenceDates,
	parseOptionalCount,
	parseOptionalDate,
	parseRecurrenceKind,
	parseWeekdays,
	parseRecurrenceEditScope,
	shiftDateKeepingDuration,
} from "@/lib/recurrence";
import { normalizeColor } from "@/lib/colors";
import { isValidPreviewUrl } from "@/lib/link-preview";
import { parseAppDateTime } from "@/lib/timezone";
import {
	normalizeAppMasterIcon,
	type AppCron,
	type AppEntry,
	type AppGroup,
	type AppName,
	type AppRequirement,
	APP_REQUIREMENT_STATUS_OPTIONS,
	type AppRequirementStatus,
	type AppRequirementImage,
	type AppRequirementStatusLogEntry,
	type AppRequirementWithApp,
	type AppRequirementComment,
	APP_TEST_RESULT_OUTCOME_OPTIONS,
	type AppTestPlanWithApp,
	type AppTestResultOutcome,
	type AppTestResultWithApp,
	type AppType,
	type Category,
	type Employee,
	type OrgRule,
	type PageWithCategory,
	type Tag,
	type TaskGroup,
	type TaskLink,
	TASK_STATUS_LABEL,
	type TaskStatus,
	type RecurrenceEditScope,
	type TaskWithEmployee,
	type XPost,
	type XPostComment,
	X_POST_DESTINATION_DEFAULT,
	type BlogPost,
	type BlogPostComment,
	type BlogPostDestination,
	type BlogPostStatus,
} from "@/lib/types";
import { listBlogPostCommentsFromDb, parseBlogPostCommentStatus, updateBlogPostCommentStatusInDb } from "@/lib/blog-post-comments";
import {
	insertAppRequirementComment,
	listAppRequirementCommentsFromDb,
	parseAppRequirementCommentStatus,
	updateAppRequirementCommentStatusInDb,
} from "@/lib/app-requirement-comments";
import {
	listXPostCommentsFromDb,
	parseXPostCommentStatus,
	updateXPostCommentStatusInDb,
} from "@/lib/x-post-comments";
import {
	BLOG_FIGURE_MAX,
	listBlogPostsFromDb,
	parseBlogFigures,
	parseBlogPostDestination,
	parseBlogPostStatus,
	serializeBlogFigures,
	slugifyBlogSlug,
	type BlogFigure,
} from "@/lib/blog-posts";
import { parseXPostContentSubcategory } from "@/lib/x-post-content-subcategories";
import {
	listXPostsFromDb,
	parseXPostDestination,
} from "@/lib/x-posts";

type TaskRow = Omit<TaskWithEmployee, "tags" | "links">;
type TaskWithTags = Omit<TaskWithEmployee, "links">;
type TaskLinkInput = { url: string; label: string };

export async function listEmployees(): Promise<Employee[]> {
	const db = await getDb();
	const { results } = await db
		.prepare(
			`SELECT id, name, role, area, authority, color, text_color, sort_order, created_at
			 FROM employees
			 ORDER BY sort_order ASC, name ASC`,
		)
		.all<Employee>();
	return results ?? [];
}

export async function createEmployee(formData: FormData) {
	const db = await getDb();
	const name = String(formData.get("name") ?? "").trim();
	const role = String(formData.get("role") ?? "").trim();
	const area = String(formData.get("area") ?? "").trim();
	const authority = String(formData.get("authority") ?? "").trim();
	const color = normalizeColor(formData.get("color"));
	const textColor = normalizeColor(formData.get("text_color"));

	if (!name || !role) {
		throw new Error("名前と役割は必須です");
	}

	const maxSort = await db
		.prepare("SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM employees")
		.first<{ max_sort: number }>();

	const id = newId("emp");
	await db
		.prepare(
			"INSERT INTO employees (id, name, role, area, authority, color, text_color, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
		)
		.bind(id, name, role, area, authority, color, textColor, (maxSort?.max_sort ?? 0) + 10)
		.run();

	revalidateTaskPages();
}

export async function updateEmployee(formData: FormData) {
	const db = await getDb();
	const id = String(formData.get("id") ?? "").trim();
	const name = String(formData.get("name") ?? "").trim();
	const role = String(formData.get("role") ?? "").trim();
	const area = String(formData.get("area") ?? "").trim();
	const authority = String(formData.get("authority") ?? "").trim();
	const color = normalizeColor(formData.get("color"));
	const textColor = normalizeColor(formData.get("text_color"));

	if (!id || !name || !role) {
		throw new Error("id・名前・役割が必要です");
	}

	const existing = await db
		.prepare("SELECT id FROM employees WHERE id = ?")
		.bind(id)
		.first();
	if (!existing) {
		throw new Error("従業員が見つかりません");
	}

	await db
		.prepare(
			"UPDATE employees SET name = ?, role = ?, area = ?, authority = ?, color = ?, text_color = ? WHERE id = ?",
		)
		.bind(name, role, area, authority, color, textColor, id)
		.run();

	revalidateTaskPages();
}

export async function reorderEmployees(ids: string[]) {
	const db = await getDb();
	const orderedIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
	if (orderedIds.length === 0) return;

	const statements = orderedIds.map((id, index) =>
		db
			.prepare("UPDATE employees SET sort_order = ? WHERE id = ?")
			.bind((index + 1) * 10, id),
	);
	await db.batch(statements);
	revalidateTaskPages();
}

export async function deleteEmployee(formData: FormData) {
	const db = await getDb();
	const id = String(formData.get("id") ?? "").trim();
	if (!id) return;

	const countRow = await db
		.prepare("SELECT COUNT(*) AS count FROM tasks WHERE employee_id = ?")
		.bind(id)
		.first<{ count: number }>();
	const taskCount = Number(countRow?.count ?? 0);
	if (taskCount > 0) {
		throw new Error(
			`この従業員にはタスクが ${taskCount} 件あるため削除できません。先にタスクを別担当へ移すか削除してください`,
		);
	}

	await db.prepare("DELETE FROM employees WHERE id = ?").bind(id).run();
	revalidateTaskPages();
}

export async function listCategories(): Promise<Category[]> {
	const db = await getDb();
	const { results } = await db
		.prepare(
			`SELECT id, name, color, sort_order, created_at, updated_at
			 FROM categories
			 ORDER BY sort_order ASC, name ASC`,
		)
		.all<Category>();
	return results ?? [];
}

export async function listTaskGroups(): Promise<TaskGroup[]> {
	const db = await getDb();
	const { results } = await db
		.prepare(
			`SELECT id, name, color, sort_order, created_at, updated_at
			 FROM task_groups
			 ORDER BY sort_order ASC, name ASC`,
		)
		.all<TaskGroup>();
	return results ?? [];
}

export async function listTags(): Promise<Tag[]> {
	const db = await getDb();
	const { results } = await db
		.prepare("SELECT id, name, color, text_color, created_at FROM tags ORDER BY name ASC")
		.all<Tag>();
	return results ?? [];
}

type PageRow = Omit<PageWithCategory, "tags">;

const PAGE_SELECT = `
	SELECT p.id,
	       p.title,
	       p.path,
	       p.body,
	       p.category_id,
	       p.sort_order,
	       p.created_at,
	       p.updated_at,
	       c.name AS category_name,
	       c.color AS category_color
	FROM pages p
	LEFT JOIN categories c ON c.id = p.category_id`;

const PAGE_ORDER = " ORDER BY p.sort_order ASC, p.title ASC";

async function attachPageTags(rows: PageRow[]): Promise<PageWithCategory[]> {
	if (rows.length === 0) return [];

	const db = await getDb();
	const results = await queryInChunks<Tag & { page_id: string }>(
		db,
		rows.map((row) => row.id),
		(placeholders) =>
			`SELECT pt.page_id, tg.id, tg.name, tg.color, tg.text_color, tg.created_at
			 FROM page_tags pt
			 JOIN tags tg ON tg.id = pt.tag_id
			 WHERE pt.page_id IN (${placeholders})
			 ORDER BY tg.name ASC`,
	);

	const byPage = new Map<string, Tag[]>();
	for (const row of results ?? []) {
		const list = byPage.get(row.page_id) ?? [];
		list.push({
			id: row.id,
			name: row.name,
			color: row.color,
			text_color: row.text_color,
			created_at: row.created_at,
		});
		byPage.set(row.page_id, list);
	}

	return rows.map((row) => ({
		...row,
		tags: byPage.get(row.id) ?? [],
	}));
}

export async function listPages(): Promise<PageWithCategory[]> {
	const db = await getDb();
	const { results } = await db.prepare(`${PAGE_SELECT}${PAGE_ORDER}`).all<PageRow>();
	return attachPageTags(results ?? []);
}

export async function listOrgRules(): Promise<OrgRule[]> {
	const db = await getDb();
	const { results } = await db
		.prepare(
			`SELECT id, title, body, sort_order, is_active, created_at, updated_at
			 FROM org_rules
			 ORDER BY sort_order ASC, title ASC`,
		)
		.all<OrgRule>();
	return results ?? [];
}

export async function getOrgRule(id: string): Promise<OrgRule | null> {
	const db = await getDb();
	const row = await db
		.prepare(
			`SELECT id, title, body, sort_order, is_active, created_at, updated_at
			 FROM org_rules
			 WHERE id = ?`,
		)
		.bind(id)
		.first<OrgRule>();
	return row ?? null;
}

function parseIsActive(formData: FormData): number {
	const raw = formData.get("is_active");
	return raw === "1" || raw === "on" ? 1 : 0;
}

function revalidateOrgRulesPage() {
	revalidatePath("/org-rules");
	revalidatePath("/org-rules/authority");
}

const TASK_SELECT = `SELECT
				t.id, t.employee_id, t.title, t.body, t.image_key, t.status,
				t.start_at, t.end_at, t.notes, t.category_id, t.task_group_id,
				t.recurrence_series_id, t.created_at, t.updated_at,
				e.name AS employee_name, e.role AS employee_role, e.color AS employee_color,
				e.text_color AS employee_text_color,
				c.name AS category_name, c.color AS category_color,
				g.name AS task_group_name, g.color AS task_group_color
			 FROM tasks t
			 JOIN employees e ON e.id = t.employee_id
			 LEFT JOIN categories c ON c.id = t.category_id
			 LEFT JOIN task_groups g ON g.id = t.task_group_id`;

const TASK_ORDER = `ORDER BY
				CASE t.status
					WHEN 'scheduled' THEN 0
					WHEN 'approved' THEN 1
					WHEN 'draft' THEN 2
					WHEN 'failed' THEN 3
					ELSE 4
				END,
				COALESCE(t.start_at, t.created_at) ASC`;

function revalidateTaskPages() {
	revalidatePath("/");
	revalidatePath("/today");
	revalidatePath("/x-schedule");
	revalidatePath("/categories");
	revalidatePath("/tags");
	revalidatePath("/task-groups");
	revalidatePath("/pages");
	revalidatePath("/pages/categories");
	revalidatePath("/pages/tags");
	revalidatePath("/employees");
	revalidatePath("/apps");
}

async function queueGoogleTaskSync(taskIds: string[]) {
	if (taskIds.length === 0) return;
	try {
		const env = await getBoundEnv();
		runInBackground(pushGoogleTasksByIds(env, taskIds));
	} catch (error) {
		console.error("google tasks sync queue failed", error);
	}
}

async function queueGoogleTaskRemoval(db: D1Database, taskIds: string[]) {
	if (taskIds.length === 0) return;
	try {
		const refs = await listGoogleTaskSyncRefs(db, taskIds);
		const env = await getBoundEnv();
		runInBackground(deleteGoogleTasksByRefs(env, refs));
	} catch (error) {
		console.error("google tasks delete queue failed", error);
	}
}

function revalidateXPostPages() {
	revalidatePath("/x-schedule");
}

function revalidateBlogPostPages() {
	revalidatePath("/blog-drafts");
	revalidatePath("/pages");
}

async function syncBlogSheetById(postId: string) {
	try {
		const env = await getBoundEnv();
		if (!isSheetsSyncConfigured(env)) return;
		await syncBlogPostToSheetById(env, postId);
	} catch (error) {
		console.error("blog sheet row sync failed", postId, error);
	}
}

async function removeBlogSheetById(postId: string) {
	try {
		const env = await getBoundEnv();
		if (!isSheetsSyncConfigured(env)) return;
		await removeBlogPostFromAllSheets(env, postId);
	} catch (error) {
		console.error("blog sheet row removal failed", postId, error);
	}
}

function revalidateAppsPage() {
	revalidatePath("/apps");
	revalidatePath("/apps/names");
	revalidatePath("/apps/groups");
	revalidatePath("/apps/types");
	revalidatePath("/apps/requirements");
	revalidatePath("/apps/test-results");
}

function parseAppRequirementStatus(raw: unknown): AppRequirementStatus {
	const value = String(raw ?? "").trim();
	if ((APP_REQUIREMENT_STATUS_OPTIONS as readonly string[]).includes(value)) {
		return value as AppRequirementStatus;
	}
	throw new Error("ステータスが不正です");
}

const APP_REQUIREMENT_SELECT = `SELECT
				r.id, r.app_name_id, r.title, r.body, r.status, r.sort_order,
				r.created_at, r.updated_at, r.completed_at,
				n.name AS app_name,
				COALESCE(n.color, '') AS app_name_color,
				COALESCE(n.text_color, '') AS app_name_text_color,
				COALESCE(n.icon, '') AS app_name_icon
			 FROM app_requirements r
			 JOIN app_names n ON n.id = r.app_name_id`;

type AppRequirementRow = Omit<AppRequirementWithApp, "tags">;

async function attachAppRequirementTags(
	rows: AppRequirementRow[],
): Promise<AppRequirementWithApp[]> {
	if (rows.length === 0) return [];

	const db = await getDb();
	const results = await queryInChunks<Tag & { requirement_id: string }>(
		db,
		rows.map((row) => row.id),
		(placeholders) =>
			`SELECT rt.requirement_id, tg.id, tg.name, tg.color, tg.text_color, tg.created_at
			 FROM app_requirement_tags rt
			 JOIN tags tg ON tg.id = rt.tag_id
			 WHERE rt.requirement_id IN (${placeholders})
			 ORDER BY tg.name ASC`,
	);

	const byRequirement = new Map<string, Tag[]>();
	for (const row of results ?? []) {
		const list = byRequirement.get(row.requirement_id) ?? [];
		list.push({
			id: row.id,
			name: row.name,
			color: row.color,
			text_color: row.text_color,
			created_at: row.created_at,
		});
		byRequirement.set(row.requirement_id, list);
	}

	return rows.map((row) => ({
		...row,
		tags: byRequirement.get(row.id) ?? [],
	}));
}

async function syncAppRequirementTags(
	db: Awaited<ReturnType<typeof getDb>>,
	requirementId: string,
	tagIds: string[],
) {
	const statements: D1PreparedStatement[] = [
		db.prepare("DELETE FROM app_requirement_tags WHERE requirement_id = ?").bind(requirementId),
	];
	const insert = db.prepare(
		"INSERT INTO app_requirement_tags (requirement_id, tag_id) VALUES (?, ?)",
	);
	for (const tagId of tagIds) {
		statements.push(insert.bind(requirementId, tagId));
	}
	await db.batch(statements);
}

export async function listAppRequirements(
	appNameId?: string,
): Promise<AppRequirementWithApp[]> {
	const db = await getDb();
	const trimmed = appNameId?.trim();
	const sql = trimmed
		? `${APP_REQUIREMENT_SELECT} WHERE r.app_name_id = ? ORDER BY r.sort_order ASC, r.title ASC`
		: `${APP_REQUIREMENT_SELECT} ORDER BY n.sort_order ASC, n.name ASC, r.sort_order ASC, r.title ASC`;
	const stmt = trimmed ? db.prepare(sql).bind(trimmed) : db.prepare(sql);
	const { results } = await stmt.all<AppRequirementRow>();
	return attachAppRequirementTags(results ?? []);
}

async function resolveAppNameId(
	db: Awaited<ReturnType<typeof getDb>>,
	appNameId: string,
): Promise<string> {
	const row = await db
		.prepare("SELECT id FROM app_names WHERE id = ?")
		.bind(appNameId)
		.first<{ id: string }>();
	if (!row) {
		throw new Error("App マスタが見つかりません");
	}
	return row.id;
}

function readPriorityTagNames(formData: FormData): PriorityTagName[] {
	const names: PriorityTagName[] = [];
	for (const value of formData.getAll("priority_tags")) {
		const name = String(value).trim();
		if (isPriorityTagName(name) && !names.includes(name)) names.push(name);
	}
	return names;
}

async function withPriorityTagIds(
	db: D1Database,
	tagIds: string[],
	formData: FormData,
): Promise<string[]> {
	const ids = new Set(tagIds);
	for (const name of readPriorityTagNames(formData)) {
		ids.add(await ensurePriorityTagId(db, name));
	}
	return [...ids];
}

export async function createAppRequirement(formData: FormData) {
	const db = await getDb();
	const appNameId = formText(formData, "app_name_id");
	const title = formText(formData, "title");
	const body = String(formData.get("body") ?? "").trim();
	const status = parseAppRequirementStatus(formData.get("status") ?? "draft");

	if (!appNameId) {
		throw new Error("App の選択は必須です");
	}
	if (!title) {
		throw new Error("タイトルは必須です");
	}

	await resolveAppNameId(db, appNameId);

	const maxSort = await db
		.prepare(
			"SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM app_requirements WHERE app_name_id = ?",
		)
		.bind(appNameId)
		.first<{ max_sort: number }>();

	const { selectedTagIds, newTagNames } = readPageTagIds(formData);
	const tagIds = await withPriorityTagIds(
		db,
		await resolveTagIds(db, selectedTagIds, newTagNames),
		formData,
	);

	const id = newId("req");
	const statements: D1PreparedStatement[] = [
		db
			.prepare(
				`INSERT INTO app_requirements
					(id, app_name_id, title, body, status, sort_order, completed_at)
				 VALUES (?, ?, ?, ?, ?, ?, CASE WHEN ? = 'done' THEN datetime('now') ELSE NULL END)`,
			)
			.bind(
				id,
				appNameId,
				title,
				body,
				status,
				(maxSort?.max_sort ?? 0) + 10,
				status,
			),
	];
	const tagInsert = db.prepare(
		"INSERT INTO app_requirement_tags (requirement_id, tag_id) VALUES (?, ?)",
	);
	for (const tagId of tagIds) {
		statements.push(tagInsert.bind(id, tagId));
	}
	await db.batch(statements);
	await recordRequirementStatusEvent(db, {
		requirementId: id,
		event: "created",
		fromStatus: "",
		toStatus: status,
		actor: REQUIREMENT_LOG_SCREEN_ACTOR,
		actorKind: "screen",
	});

	revalidateAppsPage();
	revalidatePath("/tags");
}

export async function updateAppRequirement(formData: FormData) {
	const db = await getDb();
	const id = formText(formData, "id");
	const appNameId = formText(formData, "app_name_id");
	const title = formText(formData, "title");
	const body = String(formData.get("body") ?? "").trim();
	const status = parseAppRequirementStatus(formData.get("status"));

	if (!id || !title) {
		throw new Error("id とタイトルが必要です");
	}
	if (!appNameId) {
		throw new Error("App の選択は必須です");
	}

	await resolveAppNameId(db, appNameId);

	const { selectedTagIds, newTagNames } = readPageTagIds(formData);
	const tagIds = await withPriorityTagIds(
		db,
		await resolveTagIds(db, selectedTagIds, newTagNames),
		formData,
	);

	const previousStatus = await getRequirementStatus(db, id);

	await db
		.prepare(
			`UPDATE app_requirements
			 SET app_name_id = ?,
			     title = ?,
			     body = ?,
			     status = ?,
			     completed_at = CASE
			       WHEN ? <> 'done' THEN NULL
			       WHEN status = 'done' THEN completed_at
			       ELSE datetime('now')
			     END,
			     updated_at = datetime('now')
			 WHERE id = ?`,
		)
		.bind(appNameId, title, body, status, status, id)
		.run();

	await syncAppRequirementTags(db, id, tagIds);
	if (previousStatus && previousStatus !== status) {
		await recordRequirementStatusEvent(db, {
			requirementId: id,
			event: "status_changed",
			fromStatus: previousStatus,
			toStatus: status,
			actor: REQUIREMENT_LOG_SCREEN_ACTOR,
			actorKind: "screen",
		});
	}

	revalidateAppsPage();
	revalidatePath("/tags");
}


export async function toggleAppRequirementPriorityTag(
	formData: FormData,
): Promise<{ error?: string }> {
	const db = await getDb();
	const id = formText(formData, "id");
	const name = String(formData.get("tag") ?? "").trim();
	const on = String(formData.get("on") ?? "") === "1";
	if (!id) return { error: "要件 id が必要です" };
	if (!isPriorityTagName(name)) return { error: "タグは「重要」「緊急」のみ指定できます" };

	const requirement = await db
		.prepare("SELECT id FROM app_requirements WHERE id = ?")
		.bind(id)
		.first<{ id: string }>();
	if (!requirement) return { error: "要件が見つかりません" };

	const tagId = await ensurePriorityTagId(db, name);
	if (on) {
		await db
			.prepare("INSERT OR IGNORE INTO app_requirement_tags (requirement_id, tag_id) VALUES (?, ?)")
			.bind(id, tagId)
			.run();
	} else {
		await db
			.prepare("DELETE FROM app_requirement_tags WHERE requirement_id = ? AND tag_id = ?")
			.bind(id, tagId)
			.run();
	}
	await db
		.prepare("UPDATE app_requirements SET updated_at = datetime('now') WHERE id = ?")
		.bind(id)
		.run();

	revalidateAppsPage();
	revalidatePath("/tags");
	return {};
}

export async function updateAppRequirementStatus(formData: FormData) {
	const db = await getDb();
	const id = formText(formData, "id");
	const status = parseAppRequirementStatus(formData.get("status"));

	if (!id) {
		throw new Error("id が必要です");
	}

	const previousStatus = await getRequirementStatus(db, id);

	await db
		.prepare(
			`UPDATE app_requirements
			 SET status = ?,
			     completed_at = CASE
			       WHEN ? <> 'done' THEN NULL
			       WHEN status = 'done' THEN completed_at
			       ELSE datetime('now')
			     END,
			     updated_at = datetime('now')
			 WHERE id = ?`,
		)
		.bind(status, status, id)
		.run();
	if (previousStatus && previousStatus !== status) {
		await recordRequirementStatusEvent(db, {
			requirementId: id,
			event: "status_changed",
			fromStatus: previousStatus,
			toStatus: status,
			actor: REQUIREMENT_LOG_SCREEN_ACTOR,
			actorKind: "screen",
		});
	}

	revalidateAppsPage();
}

export async function deleteAppRequirement(formData: FormData) {
	const db = await getDb();
	const id = formText(formData, "id");
	if (!id) return;

	const imageKeys = await listRequirementImageKeys(db, id);
	await db.prepare("DELETE FROM app_requirements WHERE id = ?").bind(id).run();
	await deleteRequirementImageFiles(imageKeys);
	revalidateAppsPage();
}

export async function listAppRequirementStatusLog(): Promise<AppRequirementStatusLogEntry[]> {
	const db = await getDb();
	return listRequirementStatusLog(db);
}

export async function listAppRequirementImages(): Promise<AppRequirementImage[]> {
	const db = await getDb();
	return listRequirementImages(db);
}

export type AppRequirementImageResult = { ok: true } | { ok: false; error: string };

function requirementImageErrorMessage(error: unknown, fallback: string): string {
	if (error instanceof BlogRuleError) return error.message;
	console.error(fallback, error);
	return fallback;
}

export async function uploadAppRequirementImage(
	formData: FormData,
): Promise<AppRequirementImageResult> {
	const requirementId = formText(formData, "requirement_id");
	const file = getUploadFile(formData, "image");
	if (!file) {
		return { ok: false, error: "画像を選んでください" };
	}
	try {
		const db = await getDb();
		await addRequirementImage(db, {
			requirementId,
			file,
			caption: String(formData.get("caption") ?? ""),
			source: "画面",
		});
		revalidatePath("/apps/requirements");
		return { ok: true };
	} catch (error) {
		return { ok: false, error: requirementImageErrorMessage(error, "画像を保存できませんでした") };
	}
}

export async function deleteAppRequirementImage(
	formData: FormData,
): Promise<AppRequirementImageResult> {
	const requirementId = formText(formData, "requirement_id");
	const imageId = formText(formData, "image_id");
	try {
		const db = await getDb();
		await deleteRequirementImage(db, requirementId, imageId);
		revalidatePath("/apps/requirements");
		return { ok: true };
	} catch (error) {
		return { ok: false, error: requirementImageErrorMessage(error, "画像を削除できませんでした") };
	}
}

export async function listAppRequirementComments(
	requirementIds?: string[],
): Promise<AppRequirementComment[]> {
	const db = await getDb();
	return listAppRequirementCommentsFromDb(db, requirementIds);
}

export async function createAppRequirementComment(formData: FormData) {
	const db = await getDb();
	const requirementId = formText(formData, "requirement_id");
	const body = String(formData.get("body") ?? "").trim();
	const employeeId = formText(formData, "employee_id");
	if (!requirementId) {
		throw new Error("要件が必要です");
	}
	if (!employeeId) {
		throw new Error("名前を選択してください");
	}
	if (!body) {
		throw new Error("コメントは必須です");
	}
	try {
		await insertAppRequirementComment(db, {
			requirement_id: requirementId,
			employee_id: employeeId,
			body,
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : "";
		if (message === "requirement not found") {
			throw new Error("要件が見つかりません");
		}
		if (message === "employee not found") {
			throw new Error("従業員が見つかりません");
		}
		throw error;
	}
	revalidateAppsPage();
}

export async function updateAppRequirementCommentStatus(formData: FormData) {
	const db = await getDb();
	const id = formText(formData, "id");
	const status = parseAppRequirementCommentStatus(formData.get("status"));
	if (!id) {
		throw new Error("id が必要です");
	}
	try {
		await updateAppRequirementCommentStatusInDb(db, id, status);
	} catch (error) {
		const message = error instanceof Error ? error.message : "";
		if (message === "comment not found") {
			throw new Error("コメントが見つかりません");
		}
		throw error;
	}
	revalidateAppsPage();
}

export async function reorderAppRequirements(ids: string[]) {
	const db = await getDb();
	const orderedIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
	if (orderedIds.length === 0) return;

	const statements = orderedIds.map((id, index) =>
		db
			.prepare(
				`UPDATE app_requirements
				 SET sort_order = ?,
				     updated_at = datetime('now')
				 WHERE id = ?`,
			)
			.bind((index + 1) * 10, id),
	);
	await db.batch(statements);
	revalidateAppsPage();
}

function parseAppTestResultOutcome(raw: unknown): AppTestResultOutcome {
	const value = String(raw ?? "").trim();
	if ((APP_TEST_RESULT_OUTCOME_OPTIONS as readonly string[]).includes(value)) {
		return value as AppTestResultOutcome;
	}
	throw new Error("結果が不正です");
}

const APP_TEST_PLAN_SELECT = `SELECT
				p.id, p.app_name_id, p.body, p.created_at, p.updated_at,
				n.name AS app_name,
				COALESCE(n.color, '') AS app_name_color,
				COALESCE(n.text_color, '') AS app_name_text_color,
				COALESCE(n.icon, '') AS app_name_icon
			 FROM app_test_plans p
			 JOIN app_names n ON n.id = p.app_name_id`;

export async function listAppTestPlans(): Promise<AppTestPlanWithApp[]> {
	const db = await getDb();
	const { results } = await db
		.prepare(`${APP_TEST_PLAN_SELECT} ORDER BY n.sort_order ASC, n.name ASC`)
		.all<AppTestPlanWithApp>();
	return results ?? [];
}

export async function saveAppTestPlan(formData: FormData) {
	const db = await getDb();
	const appNameId = formText(formData, "app_name_id");
	const body = String(formData.get("body") ?? "").trim();

	if (!appNameId) {
		throw new Error("App の選択は必須です");
	}

	await resolveAppNameId(db, appNameId);

	const existing = await db
		.prepare("SELECT id FROM app_test_plans WHERE app_name_id = ?")
		.bind(appNameId)
		.first<{ id: string }>();

	if (existing) {
		await db
			.prepare(
				`UPDATE app_test_plans
				 SET body = ?,
				     updated_at = datetime('now')
				 WHERE app_name_id = ?`,
			)
			.bind(body, appNameId)
			.run();
	} else {
		const id = newId("tplan");
		await db
			.prepare(
				`INSERT INTO app_test_plans (id, app_name_id, body)
				 VALUES (?, ?, ?)`,
			)
			.bind(id, appNameId, body)
			.run();
	}

	revalidateAppsPage();
}

const APP_TEST_RESULT_SELECT = `SELECT
				r.id, r.app_name_id, r.requirement_id, r.title, r.body, r.outcome, r.recorded_at,
				r.created_at, r.updated_at,
				n.name AS app_name,
				COALESCE(n.color, '') AS app_name_color,
				COALESCE(n.text_color, '') AS app_name_text_color,
				COALESCE(n.icon, '') AS app_name_icon,
				COALESCE(req.title, '') AS requirement_title
			 FROM app_test_results r
			 JOIN app_names n ON n.id = r.app_name_id
			 LEFT JOIN app_requirements req ON req.id = r.requirement_id`;

export async function listAppTestResults(
	appNameId?: string,
): Promise<AppTestResultWithApp[]> {
	const db = await getDb();
	const trimmed = appNameId?.trim();
	const sql = trimmed
		? `${APP_TEST_RESULT_SELECT} WHERE r.app_name_id = ? ORDER BY r.recorded_at DESC, r.created_at DESC`
		: `${APP_TEST_RESULT_SELECT} ORDER BY n.sort_order ASC, n.name ASC, r.recorded_at DESC, r.created_at DESC`;
	const stmt = trimmed ? db.prepare(sql).bind(trimmed) : db.prepare(sql);
	const { results } = await stmt.all<AppTestResultWithApp>();
	return results ?? [];
}

async function assertDoneRequirementForTestResult(
	db: Awaited<ReturnType<typeof getDb>>,
	requirementId: string,
	appNameId: string,
) {
	const requirement = await db
		.prepare(
			`SELECT id, app_name_id, status, title
			 FROM app_requirements
			 WHERE id = ?`,
		)
		.bind(requirementId)
		.first<{
			id: string;
			app_name_id: string;
			status: string;
			title: string;
		}>();
	if (!requirement) {
		throw new Error("要件が見つかりません");
	}
	if (requirement.app_name_id !== appNameId) {
		throw new Error("要件はこの App の要件ではありません");
	}
	if (requirement.status !== "done") {
		throw new Error("完了と判定された要件にだけテスト結果を記載できます");
	}
	return requirement;
}

export async function createAppTestResult(formData: FormData) {
	const db = await getDb();
	const appNameId = formText(formData, "app_name_id");
	let title = formText(formData, "title");
	const body = String(formData.get("body") ?? "").trim();
	const outcome = parseAppTestResultOutcome(formData.get("outcome") ?? "info");
	const recordedRaw = String(formData.get("recorded_at") ?? "").trim();
	const requirementId = formText(formData, "requirement_id");

	if (!appNameId) {
		throw new Error("App の選択は必須です");
	}

	await resolveAppNameId(db, appNameId);
	const requirement = requirementId
		? await assertDoneRequirementForTestResult(db, requirementId, appNameId)
		: null;
	if (!title) {
		title = requirement?.title ?? "";
	}
	if (!title) {
		throw new Error("タイトルは必須です");
	}

	const recordedAt = recordedRaw
		? parseAppDateTime(recordedRaw).toISOString()
		: new Date().toISOString();

	const id = newId("tres");
	await db
		.prepare(
			`INSERT INTO app_test_results
				(id, app_name_id, requirement_id, title, body, outcome, recorded_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		)
		.bind(id, appNameId, requirement?.id ?? null, title, body, outcome, recordedAt)
		.run();

	revalidateAppsPage();
}

export async function updateAppTestResultOutcome(formData: FormData) {
	const db = await getDb();
	const id = formText(formData, "id");
	const outcome = parseAppTestResultOutcome(formData.get("outcome"));

	if (!id) {
		throw new Error("id が必要です");
	}

	await db
		.prepare(
			`UPDATE app_test_results
			 SET outcome = ?,
			     updated_at = datetime('now')
			 WHERE id = ?`,
		)
		.bind(outcome, id)
		.run();

	revalidateAppsPage();
}

export async function updateAppTestResult(formData: FormData) {
	const db = await getDb();
	const id = formText(formData, "id");
	const appNameId = formText(formData, "app_name_id");
	const title = formText(formData, "title");
	const body = String(formData.get("body") ?? "").trim();
	const outcome = parseAppTestResultOutcome(formData.get("outcome"));
	const recordedRaw = String(formData.get("recorded_at") ?? "").trim();
	const requirementId = formText(formData, "requirement_id");
	const requirementProvided = formData.has("requirement_id");

	if (!id || !title) {
		throw new Error("id とタイトルが必要です");
	}
	if (!appNameId) {
		throw new Error("App の選択は必須です");
	}
	if (!recordedRaw) {
		throw new Error("記録日時は必須です");
	}

	await resolveAppNameId(db, appNameId);
	const current = await db
		.prepare(`SELECT requirement_id FROM app_test_results WHERE id = ?`)
		.bind(id)
		.first<{ requirement_id: string | null }>();
	if (!current) {
		throw new Error("テスト結果が見つかりません");
	}
	const nextRequirementId = requirementProvided
		? requirementId
		: current.requirement_id ?? "";
	const requirement =
		nextRequirementId && nextRequirementId !== (current.requirement_id ?? "")
			? await assertDoneRequirementForTestResult(db, nextRequirementId, appNameId)
			: null;

	const recordedAt = parseAppDateTime(recordedRaw).toISOString();

	await db
		.prepare(
			`UPDATE app_test_results
			 SET app_name_id = ?,
			     requirement_id = ?,
			     title = ?,
			     body = ?,
			     outcome = ?,
			     recorded_at = ?,
			     updated_at = datetime('now')
			 WHERE id = ?`,
		)
		.bind(
			appNameId,
			requirement ? requirement.id : nextRequirementId || null,
			title,
			body,
			outcome,
			recordedAt,
			id,
		)
		.run();

	revalidateAppsPage();
}

export async function deleteAppTestResult(formData: FormData) {
	const db = await getDb();
	const id = formText(formData, "id");
	if (!id) return;

	await db.prepare("DELETE FROM app_test_results WHERE id = ?").bind(id).run();
	revalidateAppsPage();
}

function revalidateAutomationsPage() {
	revalidatePath("/automations");
}

function formText(formData: FormData, key: string) {
	return String(formData.get(key) ?? "").trim();
}

async function attachTags(rows: TaskRow[]): Promise<TaskWithTags[]> {
	if (rows.length === 0) return [];

	const db = await getDb();
	const results = await queryInChunks<Tag & { task_id: string }>(
		db,
		rows.map((row) => row.id),
		(placeholders) =>
			`SELECT tt.task_id, tg.id, tg.name, tg.color, tg.text_color, tg.created_at
			 FROM task_tags tt
			 JOIN tags tg ON tg.id = tt.tag_id
			 WHERE tt.task_id IN (${placeholders})
			 ORDER BY tg.name ASC`,
	);

	const byTask = new Map<string, Tag[]>();
	for (const row of results ?? []) {
		const list = byTask.get(row.task_id) ?? [];
		list.push({
			id: row.id,
			name: row.name,
			color: row.color,
			text_color: row.text_color,
			created_at: row.created_at,
		});
		byTask.set(row.task_id, list);
	}

	return rows.map((row) => ({
		...row,
		tags: byTask.get(row.id) ?? [],
	}));
}

async function attachLinks(rows: TaskWithTags[]): Promise<TaskWithEmployee[]> {
	if (rows.length === 0) return [];

	const db = await getDb();
	const results = await queryInChunks<TaskLink>(
		db,
		rows.map((row) => row.id),
		(placeholders) =>
			`SELECT id, task_id, url, label, sort_order, created_at
			 FROM task_links
			 WHERE task_id IN (${placeholders})
			 ORDER BY sort_order ASC, created_at ASC`,
	);

	const byTask = new Map<string, TaskLink[]>();
	for (const row of results ?? []) {
		const list = byTask.get(row.task_id) ?? [];
		list.push(row);
		byTask.set(row.task_id, list);
	}

	return rows.map((row) => ({
		...row,
		links: byTask.get(row.id) ?? [],
	}));
}

function parseTaskLinksFromForm(formData: FormData): TaskLinkInput[] {
	const raw = String(formData.get("task_links_json") ?? "").trim();
	if (!raw) return [];

	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];

		const links: TaskLinkInput[] = [];
		for (const item of parsed) {
			if (!item || typeof item !== "object") continue;
			const url = String((item as { url?: unknown }).url ?? "").trim();
			const label = String((item as { label?: unknown }).label ?? "").trim();
			if (!url) continue;
			links.push({ url, label });
		}
		return links;
	} catch {
		return [];
	}
}

function validateTaskLinks(links: TaskLinkInput[]) {
	if (links.length > 20) {
		throw new Error("リンクは 20 件までです");
	}
	for (const link of links) {
		if (!isValidPreviewUrl(link.url)) {
			throw new Error(`リンク URL が不正です: ${link.url}`);
		}
	}
}

async function replaceTaskLinks(
	db: Awaited<ReturnType<typeof getDb>>,
	taskId: string,
	links: TaskLinkInput[],
) {
	await db.prepare("DELETE FROM task_links WHERE task_id = ?").bind(taskId).run();
	if (links.length === 0) return;

	const insert = db.prepare(
		`INSERT INTO task_links (id, task_id, url, label, sort_order)
		 VALUES (?, ?, ?, ?, ?)`,
	);
	const statements = links.map((link, index) =>
		insert.bind(newId("tlink"), taskId, link.url, link.label, (index + 1) * 10),
	);
	await db.batch(statements);
}

export async function listTasks(): Promise<TaskWithEmployee[]> {
	const db = await getDb();
	const { results } = await db.prepare(`${TASK_SELECT} ${TASK_ORDER}`).all<TaskRow>();
	const withTags = await attachTags(results ?? []);
	return attachLinks(withTags);
}

async function resolveSeriesTaskIds(
	db: D1Database,
	taskId: string,
	scope: RecurrenceEditScope,
): Promise<string[]> {
	if (scope === "this") return [taskId];

	const task = await db
		.prepare("SELECT recurrence_series_id, start_at FROM tasks WHERE id = ?")
		.bind(taskId)
		.first<{ recurrence_series_id: string | null; start_at: string | null }>();

	if (!task?.recurrence_series_id) return [taskId];

	let query =
		"SELECT id FROM tasks WHERE recurrence_series_id = ?";
	const binds: string[] = [task.recurrence_series_id];

	if (scope === "future") {
		if (task.start_at) {
			query += " AND (start_at IS NULL OR start_at >= ?)";
			binds.push(task.start_at);
		} else {
			query += " AND created_at >= (SELECT created_at FROM tasks WHERE id = ?)";
			binds.push(taskId);
		}
	}

	query += " ORDER BY COALESCE(start_at, created_at) ASC, id ASC";

	const { results } = await db
		.prepare(query)
		.bind(...binds)
		.all<{ id: string }>();

	return results?.map((row) => row.id) ?? [taskId];
}

/** X投稿一覧（スケジュール管理用） */
export async function listXPosts(): Promise<XPost[]> {
	const db = await getDb();
	return listXPostsFromDb(db);
}

export async function listXPostComments(postIds?: string[]): Promise<XPostComment[]> {
	const db = await getDb();
	return listXPostCommentsFromDb(db, postIds);
}

export async function updateXPostCommentStatus(formData: FormData) {
	const db = await getDb();
	const id = formText(formData, "id");
	const status = parseXPostCommentStatus(formData.get("status"));
	if (!id) {
		throw new Error("id が必要です");
	}
	await updateXPostCommentStatusInDb(db, id, status);
	revalidateXPostPages();
}

function parseNewTagNames(raw: string): string[] {
	return [
		...new Set(
			raw
				.split(/[,、]/)
				.map((name) => name.trim())
				.filter(Boolean),
		),
	];
}

async function resolveTagIds(
	db: D1Database,
	selectedIds: string[],
	newNames: string[],
): Promise<string[]> {
	const ids = new Set(selectedIds.filter(Boolean));

	for (const name of newNames) {
		const existing = await db
			.prepare("SELECT id FROM tags WHERE lower(name) = lower(?)")
			.bind(name)
			.first<{ id: string }>();

		if (existing) {
			ids.add(existing.id);
			continue;
		}

		const id = newId("tag");
		await db
			.prepare("INSERT INTO tags (id, name, color) VALUES (?, ?, ?)")
			.bind(id, name, "")
			.run();
		ids.add(id);
	}

	return [...ids];
}

export async function createTask(formData: FormData): Promise<{ error?: string }> {
	const db = await getDb();

	const title = String(formData.get("title") ?? "").trim();
	const body = String(formData.get("body") ?? "").trim();
	const notes = String(formData.get("notes") ?? "").trim();
	const employeeId = String(formData.get("employee_id") ?? "").trim();
	const categoryIdRaw = String(formData.get("category_id") ?? "").trim();
	const taskGroupIdRaw = String(formData.get("task_group_id") ?? "").trim();
	const startAtRaw = String(formData.get("start_at") ?? "").trim();
	const endAtRaw = String(formData.get("end_at") ?? "").trim();
	const status = (String(formData.get("status") ?? "draft") as TaskStatus) || "draft";
	const selectedTagIds = formData.getAll("tag_ids").map((value) => String(value).trim());
	const newTagNames = parseNewTagNames(String(formData.get("new_tags") ?? ""));
	const recurrence = parseRecurrenceKind(String(formData.get("recurrence") ?? "none"));
	const weekdays = parseWeekdays(formData.getAll("weekdays").map((value) => String(value)));
	let recurUntil: Date | null = null;
	let recurCount: number | null = null;
	try {
		recurUntil = parseOptionalDate(String(formData.get("recur_until") ?? ""));
		recurCount = parseOptionalCount(String(formData.get("recur_count") ?? ""));
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { error: message };
	}

	if (!title || !employeeId) {
		return { error: "タイトルと担当従業員は必須です" };
	}

	const employee = await db
		.prepare("SELECT id FROM employees WHERE id = ?")
		.bind(employeeId)
		.first();
	if (!employee) {
		return { error: "担当従業員が見つかりません" };
	}

	const categoryId = categoryIdRaw || null;
	if (categoryId) {
		const category = await db
			.prepare("SELECT id FROM categories WHERE id = ?")
			.bind(categoryId)
			.first();
		if (!category) {
			return { error: "カテゴリが見つかりません" };
		}
	}

	const taskGroupId = taskGroupIdRaw || null;
	if (taskGroupId) {
		const taskGroup = await db
			.prepare("SELECT id FROM task_groups WHERE id = ?")
			.bind(taskGroupId)
			.first();
		if (!taskGroup) {
			return { error: "タスクグループが見つかりません" };
		}
	}

	let imageKey: string | null = null;
	const upload = getUploadFile(formData, "image");
	if (upload) {
		const stored = await putTaskImage(upload);
		if ("error" in stored) {
			return { error: stored.error };
		}
		imageKey = stored.key;
	} else {
		const duplicateImageKey = String(formData.get("duplicate_image_key") ?? "").trim();
		if (duplicateImageKey) {
			const copied = await copyTaskImage(duplicateImageKey);
			if ("error" in copied) {
				return { error: copied.error };
			}
			imageKey = copied.key;
		}
	}

	let startAt: Date | null = null;
	let endAt: Date | null = null;
	try {
		if (startAtRaw) startAt = parseAppDateTime(startAtRaw);
		if (endAtRaw) endAt = parseAppDateTime(endAtRaw);
	} catch {
		return { error: "日時の形式が不正です" };
	}

	if (startAt && !endAt) endAt = new Date(startAt);
	if (endAt && !startAt) startAt = new Date(endAt);
	if (startAt && endAt && startAt.getTime() > endAt.getTime()) {
		return { error: "終了は開始以降にしてください" };
	}

	if (recurrence !== "none" && !startAt) {
		return { error: "繰り返しタスクには開始日時が必要です" };
	}

	const baseStart = startAt ?? new Date();
	const baseEnd = endAt ?? new Date(baseStart);
	let occurrences: Date[];
	try {
		occurrences = expandRecurrenceDates({
			kind: recurrence,
			anchor: baseStart,
			weekdays,
			until: recurUntil,
			count: recurCount,
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { error: message };
	}

	const tagIds = await resolveTagIds(db, selectedTagIds, newTagNames);
	const taskLinks = parseTaskLinksFromForm(formData);
	try {
		validateTaskLinks(taskLinks);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { error: message };
	}
	const recurrenceSeriesId = recurrence !== "none" && occurrences.length > 1 ? newId("rser") : null;
	const insert = db.prepare(
		`INSERT INTO tasks
			(id, employee_id, title, body, image_key, status, start_at, end_at, notes, category_id, task_group_id, recurrence_series_id)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
	);
	const tagInsert = db.prepare("INSERT INTO task_tags (task_id, tag_id) VALUES (?, ?)");

	const statements: D1PreparedStatement[] = [];
	const createdIds: string[] = [];
	let firstTaskId: string | null = null;
	for (let index = 0; index < occurrences.length; index++) {
		const occurrence = occurrences[index];
		const { start, end } = shiftDateKeepingDuration(baseStart, baseEnd, occurrence);
		const id = newId("task");
		createdIds.push(id);
		if (index === 0) firstTaskId = id;

		statements.push(
			insert.bind(
				id,
				employeeId,
				title,
				body,
				index === 0 ? imageKey : null,
				status,
				startAt || endAt ? start.toISOString() : null,
				startAt || endAt ? end.toISOString() : null,
				notes,
				categoryId,
				taskGroupId,
				recurrenceSeriesId,
			),
		);

		for (const tagId of tagIds) {
			statements.push(tagInsert.bind(id, tagId));
		}
	}

	try {
		await db.batch(statements);
		if (firstTaskId && taskLinks.length > 0) {
			await replaceTaskLinks(db, firstTaskId, taskLinks);
		}
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { error: `タスクの保存に失敗しました: ${message}` };
	}

	try {
		revalidateTaskPages();
	} catch (error) {
		console.error("revalidateTaskPages failed", error);
	}
	await queueGoogleTaskSync(createdIds);
	return {};
}

export async function updateTask(formData: FormData): Promise<{ error?: string }> {
	const db = await getDb();

	const id = String(formData.get("id") ?? "").trim();
	const title = String(formData.get("title") ?? "").trim();
	const body = String(formData.get("body") ?? "").trim();
	const notes = String(formData.get("notes") ?? "").trim();
	const employeeId = String(formData.get("employee_id") ?? "").trim();
	const categoryIdRaw = String(formData.get("category_id") ?? "").trim();
	const taskGroupIdRaw = String(formData.get("task_group_id") ?? "").trim();
	const startAtRaw = String(formData.get("start_at") ?? "").trim();
	const endAtRaw = String(formData.get("end_at") ?? "").trim();
	const status = (String(formData.get("status") ?? "approved") as TaskStatus) || "approved";
	const selectedTagIds = formData.getAll("tag_ids").map((value) => String(value).trim());
	const newTagNames = parseNewTagNames(String(formData.get("new_tags") ?? ""));
	const clearImage = String(formData.get("clear_image") ?? "") === "1";
	const editScope = parseRecurrenceEditScope(String(formData.get("edit_scope") ?? "this"));

	if (!id) {
		return { error: "id が必要です" };
	}
	if (!title || !employeeId) {
		return { error: "タイトルと担当従業員は必須です" };
	}

	const targetIds = await resolveSeriesTaskIds(db, id, editScope);
	const applyDatesAndImage = editScope === "this";

	const existing = await db
		.prepare("SELECT image_key FROM tasks WHERE id = ?")
		.bind(id)
		.first<{ image_key: string | null }>();
	if (!existing) {
		return { error: "タスクが見つかりません" };
	}

	const employee = await db
		.prepare("SELECT id FROM employees WHERE id = ?")
		.bind(employeeId)
		.first();
	if (!employee) {
		return { error: "担当従業員が見つかりません" };
	}

	const categoryId = categoryIdRaw || null;
	if (categoryId) {
		const category = await db
			.prepare("SELECT id FROM categories WHERE id = ?")
			.bind(categoryId)
			.first();
		if (!category) {
			return { error: "カテゴリが見つかりません" };
		}
	}

	const taskGroupId = taskGroupIdRaw || null;
	if (taskGroupId) {
		const taskGroup = await db
			.prepare("SELECT id FROM task_groups WHERE id = ?")
			.bind(taskGroupId)
			.first();
		if (!taskGroup) {
			return { error: "タスクグループが見つかりません" };
		}
	}

	let imageKey = existing.image_key;
	if (applyDatesAndImage) {
		if (clearImage && imageKey) {
			try {
				const media = await getMediaBucket();
				await media.delete(imageKey);
			} catch {
				// 削除失敗でもレコード更新は続行
			}
			imageKey = null;
		}

		const upload = getUploadFile(formData, "image");
		if (upload) {
			const stored = await putTaskImage(upload);
			if ("error" in stored) {
				return { error: stored.error };
			}
			if (imageKey && imageKey !== stored.key) {
				try {
					const media = await getMediaBucket();
					await media.delete(imageKey);
				} catch {
					// 旧画像の削除失敗は無視
				}
			}
			imageKey = stored.key;
		}
	}

	let startAt: Date | null = null;
	let endAt: Date | null = null;
	if (applyDatesAndImage) {
		try {
			if (startAtRaw) startAt = parseAppDateTime(startAtRaw);
			if (endAtRaw) endAt = parseAppDateTime(endAtRaw);
		} catch {
			return { error: "日時の形式が不正です" };
		}

		if (startAt && !endAt) endAt = new Date(startAt);
		if (endAt && !startAt) startAt = new Date(endAt);
		if (startAt && endAt && startAt.getTime() > endAt.getTime()) {
			return { error: "終了は開始以降にしてください" };
		}
	}

	const tagIds = await resolveTagIds(db, selectedTagIds, newTagNames);
	const taskLinks = parseTaskLinksFromForm(formData);
	try {
		validateTaskLinks(taskLinks);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { error: message };
	}
	const statements: D1PreparedStatement[] = [];

	if (applyDatesAndImage) {
		statements.push(
			db
				.prepare(
					`UPDATE tasks
					 SET employee_id = ?,
					     title = ?,
					     body = ?,
					     image_key = ?,
					     status = ?,
					     start_at = ?,
					     end_at = ?,
					     notes = ?,
					     category_id = ?,
					     task_group_id = ?,
					     updated_at = datetime('now')
					 WHERE id = ?`,
				)
				.bind(
					employeeId,
					title,
					body,
					imageKey,
					status,
					startAt ? startAt.toISOString() : null,
					endAt ? endAt.toISOString() : null,
					notes,
					categoryId,
					taskGroupId,
					id,
				),
		);
	} else {
		const bulkUpdate = db.prepare(
			`UPDATE tasks
			 SET employee_id = ?,
			     title = ?,
			     body = ?,
			     status = ?,
			     notes = ?,
			     category_id = ?,
			     task_group_id = ?,
			     updated_at = datetime('now')
			 WHERE id = ?`,
		);
		for (const taskId of targetIds) {
			statements.push(
				bulkUpdate.bind(
					employeeId,
					title,
					body,
					status,
					notes,
					categoryId,
					taskGroupId,
					taskId,
				),
			);
		}
	}

	const tagDelete = db.prepare("DELETE FROM task_tags WHERE task_id = ?");
	const tagInsert = db.prepare("INSERT INTO task_tags (task_id, tag_id) VALUES (?, ?)");
	for (const taskId of applyDatesAndImage ? [id] : targetIds) {
		statements.push(tagDelete.bind(taskId));
		for (const tagId of tagIds) {
			statements.push(tagInsert.bind(taskId, tagId));
		}
	}

	try {
		await db.batch(statements);
		if (applyDatesAndImage) {
			await replaceTaskLinks(db, id, taskLinks);
		}
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { error: `タスクの更新に失敗しました: ${message}` };
	}

	try {
		revalidateTaskPages();
	} catch (error) {
		console.error("revalidateTaskPages failed", error);
	}
	await queueGoogleTaskSync(applyDatesAndImage ? [id] : targetIds);
	return {};
}

export async function createXPost(
	formData: FormData,
): Promise<{ error?: string }> {
	const db = await getDb();

	const title = String(formData.get("title") ?? "").trim();
	const body = String(formData.get("body") ?? "").trim();
	const notes = String(formData.get("notes") ?? "").trim();
	const scheduledAtRaw = String(formData.get("scheduled_at") ?? "").trim();
	const status =
		(String(formData.get("status") ?? "draft").trim() as TaskStatus) || "draft";
	const upload = getUploadFile(formData, "image");
	let destination: ReturnType<typeof parseXPostDestination>;
	try {
		destination = parseXPostDestination(formData.get("destination"), {
			fallback: X_POST_DESTINATION_DEFAULT,
		});
	} catch (error) {
		return { error: error instanceof Error ? error.message : "投稿先が不正です" };
	}

	let contentSubcategory: string;
	try {
		contentSubcategory = parseXPostContentSubcategory(
			formData.get("content_subcategory"),
			destination,
		);
	} catch (error) {
		return {
			error: error instanceof Error ? error.message : "サブカテゴリーが不正です",
		};
	}

	if (!title) {
		return { error: "タイトルは必須です" };
	}

	let imageKey: string | null = null;
	if (upload) {
		const stored = await putXPostImage(upload);
		if ("error" in stored) return { error: stored.error };
		imageKey = stored.key;
	}

	let scheduledAt: string | null = null;
	if (scheduledAtRaw) {
		try {
			scheduledAt = parseAppDateTime(scheduledAtRaw).toISOString();
		} catch {
			return { error: "予約日時の形式が不正です" };
		}
	}

	if (status === "scheduled" && !scheduledAt) {
		return { error: "予約ステータスには予約日時が必要です" };
	}

	try {
		const id = newId("xpost");
		await db
			.prepare(
				`INSERT INTO x_posts
					(id, title, body, image_key, status, scheduled_at, notes, destination, content_subcategory)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.bind(
				id,
				title,
				body,
				imageKey,
				status,
				scheduledAt,
				notes,
				destination,
				contentSubcategory,
			)
			.run();
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { error: `投稿の保存に失敗しました: ${message}` };
	}

	try {
		revalidateXPostPages();
	} catch (error) {
		console.error("revalidateXPostPages failed", error);
	}
	return {};
}

type XPostFormState = { error: string | null; ok: boolean };

export async function createXPostFormAction(
	_prev: XPostFormState,
	formData: FormData,
): Promise<XPostFormState> {
	const result = await createXPost(formData);
	if (result.error) return { error: result.error, ok: false };
	return { error: null, ok: true };
}

export async function updateXPost(
	formData: FormData,
): Promise<{ error?: string }> {
	const db = await getDb();
	const id = String(formData.get("id") ?? "").trim();
	const title = String(formData.get("title") ?? "").trim();
	const body = String(formData.get("body") ?? "").trim();
	const notes = String(formData.get("notes") ?? "").trim();
	const scheduledAtRaw = String(formData.get("scheduled_at") ?? "").trim();
	const status =
		(String(formData.get("status") ?? "scheduled").trim() as TaskStatus) || "scheduled";
	const upload = getUploadFile(formData, "image");
	const clearImage = String(formData.get("clear_image") ?? "") === "1";
	let destination: ReturnType<typeof parseXPostDestination>;
	try {
		destination = parseXPostDestination(formData.get("destination"));
	} catch (error) {
		return { error: error instanceof Error ? error.message : "投稿先が不正です" };
	}

	let contentSubcategory: string;
	try {
		contentSubcategory = parseXPostContentSubcategory(
			formData.get("content_subcategory"),
			destination,
		);
	} catch (error) {
		return {
			error: error instanceof Error ? error.message : "サブカテゴリーが不正です",
		};
	}

	if (!id) {
		return { error: "id が必要です" };
	}
	if (!title) {
		return { error: "タイトルは必須です" };
	}

	const existing = await db
		.prepare("SELECT image_key FROM x_posts WHERE id = ?")
		.bind(id)
		.first<{ image_key: string | null }>();
	if (!existing) {
		return { error: "投稿が見つかりません" };
	}

	let imageKey = existing.image_key;
	if (clearImage && imageKey) {
		try {
			const media = await getMediaBucket();
			await media.delete(imageKey);
		} catch {
			// 削除失敗でもレコード更新は続行
		}
		imageKey = null;
	}

	if (upload) {
		const stored = await putXPostImage(upload);
		if ("error" in stored) return { error: stored.error };
		if (imageKey && imageKey !== stored.key) {
			try {
				const media = await getMediaBucket();
				await media.delete(imageKey);
			} catch {
				// 旧画像の削除失敗は無視
			}
		}
		imageKey = stored.key;
	}

	let scheduledAt: string | null = null;
	if (scheduledAtRaw) {
		try {
			scheduledAt = parseAppDateTime(scheduledAtRaw).toISOString();
		} catch {
			return { error: "予約日時の形式が不正です" };
		}
	}

	if (status === "scheduled" && !scheduledAt) {
		return { error: "予約ステータスには予約日時が必要です" };
	}

	try {
		await db
			.prepare(
				`UPDATE x_posts
				 SET title = ?,
				     body = ?,
				     image_key = ?,
				     status = ?,
				     scheduled_at = ?,
				     notes = ?,
				     destination = ?,
				     content_subcategory = ?,
				     last_error = '',
				     updated_at = datetime('now')
				 WHERE id = ?`,
			)
			.bind(
				title,
				body,
				imageKey,
				status,
				scheduledAt,
				notes,
				destination,
				contentSubcategory,
				id,
			)
			.run();
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { error: `投稿の更新に失敗しました: ${message}` };
	}

	try {
		revalidateXPostPages();
	} catch (error) {
		console.error("revalidateXPostPages failed", error);
	}
	return {};
}

export async function updateXPostFormAction(
	_prev: XPostFormState,
	formData: FormData,
): Promise<XPostFormState> {
	const result = await updateXPost(formData);
	if (result.error) return { error: result.error, ok: false };
	return { error: null, ok: true };
}

export async function createCategory(formData: FormData) {
	const db = await getDb();
	const name = String(formData.get("name") ?? "").trim();
	const color = normalizeColor(formData.get("color"));
	if (!name) {
		throw new Error("カテゴリ名は必須です");
	}

	const existing = await db
		.prepare("SELECT id FROM categories WHERE lower(name) = lower(?)")
		.bind(name)
		.first();
	if (existing) {
		throw new Error("同じ名前のカテゴリが既にあります");
	}

	const maxSort = await db
		.prepare("SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM categories")
		.first<{ max_sort: number }>();

	const id = newId("cat");
	await db
		.prepare(
			`INSERT INTO categories (id, name, color, sort_order)
			 VALUES (?, ?, ?, ?)`,
		)
		.bind(id, name, color, (maxSort?.max_sort ?? 0) + 10)
		.run();

	revalidateTaskPages();
}

export async function updateCategory(formData: FormData) {
	const db = await getDb();
	const id = String(formData.get("id") ?? "").trim();
	const name = String(formData.get("name") ?? "").trim();
	const color = normalizeColor(formData.get("color"));
	const sortOrderRaw = String(formData.get("sort_order") ?? "").trim();

	if (!id || !name) {
		throw new Error("id とカテゴリ名が必要です");
	}

	const duplicate = await db
		.prepare("SELECT id FROM categories WHERE lower(name) = lower(?) AND id != ?")
		.bind(name, id)
		.first();
	if (duplicate) {
		throw new Error("同じ名前のカテゴリが既にあります");
	}

	const sortOrder = Number.parseInt(sortOrderRaw, 10);
	await db
		.prepare(
			`UPDATE categories
			 SET name = ?,
			     color = ?,
			     sort_order = ?,
			     updated_at = datetime('now')
			 WHERE id = ?`,
		)
		.bind(name, color, Number.isFinite(sortOrder) ? sortOrder : 0, id)
		.run();

	revalidateTaskPages();
}

export async function deleteCategory(formData: FormData) {
	const db = await getDb();
	const id = String(formData.get("id") ?? "").trim();
	if (!id) return;

	await db
		.prepare("UPDATE tasks SET category_id = NULL, updated_at = datetime('now') WHERE category_id = ?")
		.bind(id)
		.run();
	await db
		.prepare("UPDATE pages SET category_id = NULL, updated_at = datetime('now') WHERE category_id = ?")
		.bind(id)
		.run();
	await db.prepare("DELETE FROM categories WHERE id = ?").bind(id).run();
	revalidateTaskPages();
}

export async function createTaskGroup(formData: FormData) {
	const db = await getDb();
	const name = String(formData.get("name") ?? "").trim();
	const color = normalizeColor(formData.get("color"));
	if (!name) {
		throw new Error("タスクグループ名は必須です");
	}

	const existing = await db
		.prepare("SELECT id FROM task_groups WHERE lower(name) = lower(?)")
		.bind(name)
		.first();
	if (existing) {
		throw new Error("同じ名前のタスクグループが既にあります");
	}

	const maxSort = await db
		.prepare("SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM task_groups")
		.first<{ max_sort: number }>();

	const id = newId("tgrp");
	await db
		.prepare(
			`INSERT INTO task_groups (id, name, color, sort_order)
			 VALUES (?, ?, ?, ?)`,
		)
		.bind(id, name, color, (maxSort?.max_sort ?? 0) + 10)
		.run();

	revalidateTaskPages();
}

export async function updateTaskGroup(formData: FormData) {
	const db = await getDb();
	const id = String(formData.get("id") ?? "").trim();
	const name = String(formData.get("name") ?? "").trim();
	const color = normalizeColor(formData.get("color"));
	const sortOrderRaw = String(formData.get("sort_order") ?? "").trim();

	if (!id || !name) {
		throw new Error("id とタスクグループ名が必要です");
	}

	const duplicate = await db
		.prepare("SELECT id FROM task_groups WHERE lower(name) = lower(?) AND id != ?")
		.bind(name, id)
		.first();
	if (duplicate) {
		throw new Error("同じ名前のタスクグループが既にあります");
	}

	const sortOrder = Number.parseInt(sortOrderRaw, 10);
	await db
		.prepare(
			`UPDATE task_groups
			 SET name = ?,
			     color = ?,
			     sort_order = ?,
			     updated_at = datetime('now')
			 WHERE id = ?`,
		)
		.bind(name, color, Number.isFinite(sortOrder) ? sortOrder : 0, id)
		.run();

	revalidateTaskPages();
}

export async function deleteTaskGroup(formData: FormData) {
	const db = await getDb();
	const id = String(formData.get("id") ?? "").trim();
	if (!id) return;

	await db
		.prepare(
			"UPDATE tasks SET task_group_id = NULL, updated_at = datetime('now') WHERE task_group_id = ?",
		)
		.bind(id)
		.run();
	await db.prepare("DELETE FROM task_groups WHERE id = ?").bind(id).run();
	revalidateTaskPages();
}

export async function createOrgRule(formData: FormData) {
	const db = await getDb();
	const title = String(formData.get("title") ?? "").trim();
	const body = String(formData.get("body") ?? "").trim();
	const isActive = parseIsActive(formData);

	if (!title) {
		throw new Error("タイトルは必須です");
	}
	if (!body) {
		throw new Error("本文は必須です");
	}

	const maxSort = await db
		.prepare("SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM org_rules")
		.first<{ max_sort: number }>();

	const id = newId("rule");
	await db
		.prepare(
			`INSERT INTO org_rules (id, title, body, sort_order, is_active)
			 VALUES (?, ?, ?, ?, ?)`,
		)
		.bind(id, title, body, (maxSort?.max_sort ?? 0) + 10, isActive)
		.run();

	revalidateOrgRulesPage();
}

export async function updateOrgRule(formData: FormData) {
	const db = await getDb();
	const id = String(formData.get("id") ?? "").trim();
	const title = String(formData.get("title") ?? "").trim();
	const body = String(formData.get("body") ?? "").trim();
	const sortOrderRaw = String(formData.get("sort_order") ?? "").trim();
	const isActive = parseIsActive(formData);

	if (!id || !title) {
		throw new Error("id とタイトルが必要です");
	}
	if (!body) {
		throw new Error("本文は必須です");
	}

	const sortOrder = Number.parseInt(sortOrderRaw, 10);
	await db
		.prepare(
			`UPDATE org_rules
			 SET title = ?,
			     body = ?,
			     sort_order = ?,
			     is_active = ?,
			     updated_at = datetime('now')
			 WHERE id = ?`,
		)
		.bind(title, body, Number.isFinite(sortOrder) ? sortOrder : 0, isActive, id)
		.run();

	revalidateOrgRulesPage();
}

export async function updateOrgRuleBody(formData: FormData) {
	const db = await getDb();
	const id = String(formData.get("id") ?? "").trim();
	const body = String(formData.get("body") ?? "").trim();

	if (!id) {
		throw new Error("id が必要です");
	}
	if (!body) {
		throw new Error("本文は必須です");
	}

	const existing = await db
		.prepare("SELECT id FROM org_rules WHERE id = ?")
		.bind(id)
		.first();
	if (!existing) {
		throw new Error("組織ルールが見つかりません");
	}

	await db
		.prepare(
			`UPDATE org_rules
			 SET body = ?,
			     updated_at = datetime('now')
			 WHERE id = ?`,
		)
		.bind(body, id)
		.run();

	revalidateOrgRulesPage();
}

export async function deleteOrgRule(formData: FormData) {
	const db = await getDb();
	const id = String(formData.get("id") ?? "").trim();
	if (!id) return;

	await db.prepare("DELETE FROM org_rules WHERE id = ?").bind(id).run();
	revalidateOrgRulesPage();
}

export async function createTag(formData: FormData) {
	const db = await getDb();
	const name = String(formData.get("name") ?? "").trim();
	const color = normalizeColor(formData.get("color"));
	const textColor = normalizeColor(formData.get("text_color"));
	if (!name) {
		throw new Error("タグ名は必須です");
	}

	const existing = await db
		.prepare("SELECT id FROM tags WHERE lower(name) = lower(?)")
		.bind(name)
		.first();
	if (existing) {
		throw new Error("同じ名前のタグが既にあります");
	}

	const id = newId("tag");
	await db
		.prepare("INSERT INTO tags (id, name, color, text_color) VALUES (?, ?, ?, ?)")
		.bind(id, name, color, textColor)
		.run();
	revalidateTaskPages();
}

export async function updateTag(formData: FormData) {
	const db = await getDb();
	const id = String(formData.get("id") ?? "").trim();
	const name = String(formData.get("name") ?? "").trim();
	const color = normalizeColor(formData.get("color"));
	const textColor = normalizeColor(formData.get("text_color"));

	if (!id || !name) {
		throw new Error("id とタグ名が必要です");
	}

	const duplicate = await db
		.prepare("SELECT id FROM tags WHERE lower(name) = lower(?) AND id != ?")
		.bind(name, id)
		.first();
	if (duplicate) {
		throw new Error("同じ名前のタグが既にあります");
	}

	const existing = await db.prepare("SELECT id FROM tags WHERE id = ?").bind(id).first();
	if (!existing) {
		throw new Error("タグが見つかりません");
	}

	await db
		.prepare("UPDATE tags SET name = ?, color = ?, text_color = ? WHERE id = ?")
		.bind(name, color, textColor, id)
		.run();

	revalidateTaskPages();
	revalidatePath("/blog-ideas");
}

export async function deleteTag(formData: FormData) {
	const db = await getDb();
	const id = String(formData.get("id") ?? "").trim();
	if (!id) return;

	await db.prepare("DELETE FROM task_tags WHERE tag_id = ?").bind(id).run();
	await db.prepare("DELETE FROM page_tags WHERE tag_id = ?").bind(id).run();
	await db.prepare("DELETE FROM blog_idea_tags WHERE tag_id = ?").bind(id).run();
	await db.prepare("DELETE FROM app_requirement_tags WHERE tag_id = ?").bind(id).run();
	await db.prepare("DELETE FROM tags WHERE id = ?").bind(id).run();
	revalidateTaskPages();
	revalidatePath("/blog-ideas");
}

function readPageTagIds(formData: FormData): { selectedTagIds: string[]; newTagNames: string[] } {
	const selectedTagIds = formData
		.getAll("tag_ids")
		.map((value) => String(value).trim())
		.filter(Boolean);
	const newTagNames = parseNewTagNames(String(formData.get("new_tags") ?? ""));
	return { selectedTagIds, newTagNames };
}

export async function createPage(formData: FormData) {
	const db = await getDb();
	const title = String(formData.get("title") ?? "").trim();
	const path = String(formData.get("path") ?? "").trim();
	const body = String(formData.get("body") ?? "").trim();
	const categoryId = String(formData.get("category_id") ?? "").trim() || null;
	const { selectedTagIds, newTagNames } = readPageTagIds(formData);

	if (!title) {
		throw new Error("タイトルは必須です");
	}

	const maxSort = await db
		.prepare("SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM pages")
		.first<{ max_sort: number }>();

	const id = newId("page");
	const tagIds = await resolveTagIds(db, selectedTagIds, newTagNames);
	const statements: D1PreparedStatement[] = [
		db
			.prepare(
				`INSERT INTO pages (id, title, path, body, category_id, sort_order)
				 VALUES (?, ?, ?, ?, ?, ?)`,
			)
			.bind(id, title, path, body, categoryId, (maxSort?.max_sort ?? 0) + 10),
	];

	const tagInsert = db.prepare("INSERT INTO page_tags (page_id, tag_id) VALUES (?, ?)");
	for (const tagId of tagIds) {
		statements.push(tagInsert.bind(id, tagId));
	}

	await db.batch(statements);
	revalidateTaskPages();
}

export async function updatePage(formData: FormData) {
	const db = await getDb();
	const id = String(formData.get("id") ?? "").trim();
	const title = String(formData.get("title") ?? "").trim();
	const path = String(formData.get("path") ?? "").trim();
	const body = String(formData.get("body") ?? "").trim();
	const categoryId = String(formData.get("category_id") ?? "").trim() || null;
	const sortOrderRaw = String(formData.get("sort_order") ?? "").trim();
	const { selectedTagIds, newTagNames } = readPageTagIds(formData);

	if (!id || !title) {
		throw new Error("id とタイトルが必要です");
	}

	const sortOrder = Number.parseInt(sortOrderRaw, 10);
	const tagIds = await resolveTagIds(db, selectedTagIds, newTagNames);
	const statements: D1PreparedStatement[] = [
		db
			.prepare(
				`UPDATE pages
				 SET title = ?,
				     path = ?,
				     body = ?,
				     category_id = ?,
				     sort_order = ?,
				     updated_at = datetime('now')
				 WHERE id = ?`,
			)
			.bind(
				title,
				path,
				body,
				categoryId,
				Number.isFinite(sortOrder) ? sortOrder : 0,
				id,
			),
		db.prepare("DELETE FROM page_tags WHERE page_id = ?").bind(id),
	];

	const tagInsert = db.prepare("INSERT INTO page_tags (page_id, tag_id) VALUES (?, ?)");
	for (const tagId of tagIds) {
		statements.push(tagInsert.bind(id, tagId));
	}

	await db.batch(statements);
	revalidateTaskPages();
}

export async function deletePage(formData: FormData) {
	const db = await getDb();
	const id = String(formData.get("id") ?? "").trim();
	if (!id) return;

	await db.prepare("DELETE FROM page_tags WHERE page_id = ?").bind(id).run();
	await db.prepare("DELETE FROM pages WHERE id = ?").bind(id).run();
	revalidateTaskPages();
}

export async function setTaskStatus(
	id: string,
	status: TaskStatus,
): Promise<{ error?: string }> {
	const taskId = id.trim();
	const nextStatus = String(status ?? "").trim();

	if (!taskId || !nextStatus) {
		return { error: "id と status が必要です" };
	}
	if (!(nextStatus in TASK_STATUS_LABEL)) {
		return { error: "不正なステータスです" };
	}

	try {
		const db = await getDb();
		const result = await db
			.prepare(
				`UPDATE tasks
				 SET status = ?, updated_at = datetime('now')
				 WHERE id = ?`,
			)
			.bind(nextStatus, taskId)
			.run();
		if (!result.success) {
			return { error: "完了の保存に失敗しました" };
		}
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { error: message || "完了の保存に失敗しました" };
	}

	try {
		revalidateTaskPages();
	} catch {
		// DB は更新済み。呼び出し側の refresh に任せる
	}
	await queueGoogleTaskSync([taskId]);
	return {};
}

export async function updateTaskStatus(formData: FormData) {
	const result = await setTaskStatus(
		String(formData.get("id") ?? ""),
		String(formData.get("status") ?? "") as TaskStatus,
	);
	if (result.error) {
		throw new Error(result.error);
	}
}

export async function deleteTask(formData: FormData) {
	const db = await getDb();
	const id = String(formData.get("id") ?? "").trim();
	if (!id) return;

	const editScope = parseRecurrenceEditScope(String(formData.get("edit_scope") ?? "this"));
	const targetIds = await resolveSeriesTaskIds(db, id, editScope);

	const imageRows = await db
		.prepare(
			`SELECT image_key FROM tasks
			 WHERE id IN (${targetIds.map(() => "?").join(", ")})
			   AND image_key IS NOT NULL`,
		)
		.bind(...targetIds)
		.all<{ image_key: string }>();

	if (imageRows.results?.length) {
		const media = await getMediaBucket();
		for (const row of imageRows.results) {
			try {
				await media.delete(row.image_key);
			} catch {
				// 削除失敗でもレコード削除は続行
			}
		}
	}

	const statements: D1PreparedStatement[] = [];
	for (const taskId of targetIds) {
		statements.push(db.prepare("DELETE FROM task_tags WHERE task_id = ?").bind(taskId));
		statements.push(db.prepare("DELETE FROM task_links WHERE task_id = ?").bind(taskId));
		statements.push(db.prepare("DELETE FROM tasks WHERE id = ?").bind(taskId));
	}

	await queueGoogleTaskRemoval(db, targetIds);

	if (statements.length > 0) {
		await db.batch(statements);
	}
	revalidateTaskPages();
}

export async function updateXPostStatus(formData: FormData) {
	const db = await getDb();
	const id = String(formData.get("id") ?? "").trim();
	const status = String(formData.get("status") ?? "").trim() as TaskStatus;

	if (!id || !status) {
		throw new Error("id と status が必要です");
	}

	await db
		.prepare(
			`UPDATE x_posts
			 SET status = ?, last_error = '', updated_at = datetime('now')
			 WHERE id = ?`,
		)
		.bind(status, id)
		.run();

	revalidateXPostPages();
}

export async function deleteXPost(formData: FormData) {
	const db = await getDb();
	const id = String(formData.get("id") ?? "").trim();
	if (!id) return;

	const row = await db
		.prepare("SELECT image_key FROM x_posts WHERE id = ?")
		.bind(id)
		.first<{ image_key: string | null }>();

	if (row?.image_key) {
		const media = await getMediaBucket();
		await media.delete(row.image_key);
	}

	await db.prepare("DELETE FROM x_post_comments WHERE x_post_id = ?").bind(id).run();
	await db.prepare("DELETE FROM x_posts WHERE id = ?").bind(id).run();
	revalidateXPostPages();
}

/** 業務台帳と Google Tasks を手動で双方向同期 */
export async function syncGoogleTasksNow(): Promise<
	GoogleTasksSyncResult & { fatalError?: string }
> {
	const env = await getBoundEnv();
	const startedAt = new Date().toISOString();
	try {
		if (!(await isGoogleTasksSyncConfigured(env))) {
			throw new Error(
				"Google Tasks の認証が未設定です。OAuth または Workspace ドメイン委任を設定してください。",
			);
		}
		const result = await syncGoogleTasks(env);
		const errorText = result.errors.join("; ").slice(0, 2000);
		await recordAutomationRun(env.DB, {
			source: LOCAL_SOURCE,
			automationId: "google-tasks-sync-ui",
			ok: result.errors.length === 0,
			startedAt,
			finishedAt: new Date().toISOString(),
			error: errorText || null,
			meta: {
				pulled: result.pulled,
				createdLocal: result.createdLocal,
				updatedLocal: result.updatedLocal,
				deletedLocal: result.deletedLocal,
				createdGoogle: result.createdGoogle,
				updatedGoogle: result.updatedGoogle,
				deletedGoogle: result.deletedGoogle,
				deferredGoogle: result.deferredGoogle,
			},
		});
		return result;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		await recordAutomationRun(env.DB, {
			source: LOCAL_SOURCE,
			automationId: "google-tasks-sync-ui",
			ok: false,
			startedAt,
			finishedAt: new Date().toISOString(),
			error: message,
		});
		return {
			skipped: true,
			reason: message,
			pulled: 0,
			createdLocal: 0,
			updatedLocal: 0,
			deletedLocal: 0,
			createdGoogle: 0,
			updatedGoogle: 0,
			deletedGoogle: 0,
			deferredGoogle: 0,
			errors: [message],
			fatalError: message,
		};
	}
}

function asCount(value: unknown): number {
	const n = typeof value === "number" ? value : Number(value);
	return Number.isFinite(n) ? n : 0;
}

/** 直近の Google Tasks 同期結果（手動／Cron） */
export async function getGoogleTasksLastRun(): Promise<GoogleTasksLastRun | null> {
	try {
		const db = await getDb();
		const row = await db
			.prepare(
				`SELECT automation_id, ok, finished_at, error, meta_json
				 FROM automation_runs
				 WHERE source = ? AND automation_id IN ('google-tasks-sync-ui', 'google-tasks-sync-cron')
				 ORDER BY finished_at DESC
				 LIMIT 1`,
			)
			.bind(LOCAL_SOURCE)
			.first<{
				automation_id: string;
				ok: number;
				finished_at: string;
				error: string | null;
				meta_json: string | null;
			}>();
		if (!row) return null;

		let counts: GoogleTasksLastRun["counts"] = null;
		if (row.meta_json) {
			try {
				const meta = JSON.parse(row.meta_json) as Record<string, unknown>;
				counts = {
					pulled: asCount(meta.pulled),
					createdLocal: asCount(meta.createdLocal),
					updatedLocal: asCount(meta.updatedLocal),
					deletedLocal: asCount(meta.deletedLocal),
					createdGoogle: asCount(meta.createdGoogle),
					updatedGoogle: asCount(meta.updatedGoogle),
					deletedGoogle: asCount(meta.deletedGoogle),
					deferredGoogle: asCount(meta.deferredGoogle),
				};
			} catch {
				counts = null;
			}
		}

		return {
			automationId: row.automation_id,
			ok: row.ok === 1,
			finishedAt: row.finished_at,
			error: row.error,
			counts,
		};
	} catch (error) {
		console.error("getGoogleTasksLastRun failed", error);
		return null;
	}
}

export async function completeGoogleTasksOAuth(
	code: string,
	state: string,
): Promise<{ error?: string }> {
	const env = await getBoundEnv();
	try {
		const secret = env.APP_AUTH_SECRET?.trim();
		if (!secret) return { error: "APP_AUTH_SECRET が未設定です" };
		await verifyGoogleTasksOauthState(state, secret);
		const refreshToken = await exchangeGoogleOauthCode(env, code.trim());
		await saveGoogleTasksOauthRefreshToken(env.DB, refreshToken);
		try {
			revalidateTaskPages();
		} catch (error) {
			console.error("revalidateTaskPages failed", error);
		}
		return {};
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error("google tasks oauth failed", message);
		return { error: message };
	}
}

/** Spark_自動化一覧スプレッドシートから Google Spark の内容を取得 */
export async function syncSparkAutomationsFromSheet(): Promise<{
	count: number;
	fatalError?: string;
}> {
	const env = await getBoundEnv();
	const startedAt = new Date().toISOString();
	try {
		const result = await pullSparkAutomationsFromSheet(env);
		await recordAutomationRun(env.DB, {
			source: LOCAL_SOURCE,
			automationId: "spark-sheet-sync-ui",
			ok: true,
			startedAt,
			finishedAt: new Date().toISOString(),
			error: null,
			meta: { count: result.count },
		});
		revalidateAutomationsPage();
		return { count: result.count };
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		await recordAutomationRun(env.DB, {
			source: LOCAL_SOURCE,
			automationId: "spark-sheet-sync-ui",
			ok: false,
			startedAt,
			finishedAt: new Date().toISOString(),
			error: message,
		});
		return { count: 0, fatalError: message };
	}
}

/** 予約時刻を過ぎた X 投稿をまとめて実行 */
export async function runDueXPosts(): Promise<PublishResult & { fatalError?: string }> {
	const env = await getBoundEnv();
	const startedAt = new Date().toISOString();
	try {
		const result = await publishDueXPosts(env);
		await recordAutomationRun(env.DB, {
			source: LOCAL_SOURCE,
			automationId: "x-due-ui",
			ok: result.failed === 0,
			startedAt,
			finishedAt: new Date().toISOString(),
			error:
				result.failed > 0
					? result.errors.map((e) => e.message).join("; ").slice(0, 2000)
					: null,
			meta: {
				attempted: result.attempted,
				succeeded: result.succeeded,
				failed: result.failed,
			},
		});
		revalidateXPostPages();
		return result;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		await recordAutomationRun(env.DB, {
			source: LOCAL_SOURCE,
			automationId: "x-due-ui",
			ok: false,
			startedAt,
			finishedAt: new Date().toISOString(),
			error: message,
		});
		return { attempted: 0, succeeded: 0, failed: 0, errors: [], fatalError: message };
	}
}

export type PostXPostNowResult = { ok: true } | { ok: false; error: string };

/**
 * @automation
 * id: x-one-ui
 * name: X へ単発投稿
 * runner: manual
 * status: manual
 * trigger: 予定一覧の行アクション「Xへ投稿」
 * summary: 指定の x_posts 1件を予約時刻を待たず投稿する（承認済・予約・失敗が対象）。
 * location: PostXPostNowButton → postXPostNow → publishXPostNow
 * href: /x-schedule
 */
export async function postXPostNow(formData: FormData): Promise<PostXPostNowResult> {
	const id = String(formData.get("id") ?? "").trim();
	if (!id) {
		return { ok: false, error: "id が必要です" };
	}
	const env = await getBoundEnv();
	const startedAt = new Date().toISOString();
	try {
		await publishXPostNow(env, id);
		await recordAutomationRun(env.DB, {
			source: LOCAL_SOURCE,
			automationId: "x-one-ui",
			ok: true,
			startedAt,
			finishedAt: new Date().toISOString(),
			meta: { postId: id },
		});
		revalidateXPostPages();
		return { ok: true };
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		await recordAutomationRun(env.DB, {
			source: LOCAL_SOURCE,
			automationId: "x-one-ui",
			ok: false,
			startedAt,
			finishedAt: new Date().toISOString(),
			error: message,
			meta: { postId: id },
		});
		return { ok: false, error: message };
	}
}

async function resolveAppName(
	db: Awaited<ReturnType<typeof getDb>>,
	appNameId: string,
): Promise<AppName> {
	const row = await db
		.prepare(
			`SELECT n.id, n.name, n.color, n.text_color, n.icon,
			        n.app_group_id, COALESCE(g.name, n.app_group) AS app_group,
			        COALESCE(g.color, '') AS app_group_color,
			        COALESCE(g.text_color, '') AS app_group_text_color,
			        COALESCE(g.icon, '') AS app_group_icon,
			        n.app_type_id, COALESCE(t.name, n.app_type) AS app_type,
			        COALESCE(t.color, '') AS app_type_color,
			        COALESCE(t.text_color, '') AS app_type_text_color,
			        COALESCE(t.icon, '') AS app_type_icon,
			        n.sort_order, n.created_at, n.updated_at
			 FROM app_names n
			 LEFT JOIN app_groups g ON g.id = n.app_group_id
			 LEFT JOIN app_types t ON t.id = n.app_type_id
			 WHERE n.id = ?`,
		)
		.bind(appNameId)
		.first<AppName>();
	if (!row) {
		throw new Error("App マスタが見つかりません");
	}
	return row;
}

async function syncAppsFromAppName(
	db: Awaited<ReturnType<typeof getDb>>,
	appName: AppName,
) {
	await db
		.prepare(
			`UPDATE apps
			 SET app_group_id = ?,
			     app_group = ?,
			     app_type_id = ?,
			     app_type = ?,
			     updated_at = datetime('now')
			 WHERE app_name_id = ?`,
		)
		.bind(
			appName.app_group_id,
			appName.app_group,
			appName.app_type_id,
			appName.app_type,
			appName.id,
		)
		.run();
}

async function resolveAppGroup(
	db: Awaited<ReturnType<typeof getDb>>,
	appGroupId: string,
): Promise<AppGroup> {
	const row = await db
		.prepare(
			`SELECT id, name, sort_order, created_at, updated_at
			 FROM app_groups WHERE id = ?`,
		)
		.bind(appGroupId)
		.first<AppGroup>();
	if (!row) {
		throw new Error("AppGroup マスタが見つかりません");
	}
	return row;
}

async function resolveAppType(
	db: Awaited<ReturnType<typeof getDb>>,
	appTypeId: string,
): Promise<AppType> {
	const row = await db
		.prepare(
			`SELECT id, name, color, text_color, icon, sort_order, created_at, updated_at
			 FROM app_types WHERE id = ?`,
		)
		.bind(appTypeId)
		.first<AppType>();
	if (!row) {
		throw new Error("AppType マスタが見つかりません");
	}
	return row;
}

type MasterKind = "names" | "groups" | "types";

const MASTER_CONFIG = {
	names: {
		table: "app_names",
		fkColumn: "app_name_id",
		idPrefix: "appname",
		label: "App",
		syncColumn: "name",
		hasColor: true,
		hasIcon: true,
	},
	groups: {
		table: "app_groups",
		fkColumn: "app_group_id",
		idPrefix: "appgroup",
		label: "AppGroup",
		syncColumn: "app_group",
		hasColor: true,
		hasIcon: true,
	},
	types: {
		table: "app_types",
		fkColumn: "app_type_id",
		idPrefix: "apptype",
		label: "AppType",
		syncColumn: "app_type",
		hasColor: true,
		hasIcon: true,
	},
} as const;

async function listMasterRows<T>(kind: MasterKind): Promise<T[]> {
	const db = await getDb();
	const { table, hasColor, hasIcon } = MASTER_CONFIG[kind];
	const columns = [
		"id",
		"name",
		...(hasColor ? ["color", "text_color"] : []),
		...(hasIcon ? ["icon"] : []),
		"sort_order",
		"created_at",
		"updated_at",
	].join(", ");
	const { results } = await db
		.prepare(
			`SELECT ${columns}
			 FROM ${table}
			 ORDER BY sort_order ASC, name ASC`,
		)
		.all<T>();
	return results ?? [];
}

async function createMasterRow(kind: MasterKind, formData: FormData) {
	const db = await getDb();
	const { table, idPrefix, label, hasColor, hasIcon } = MASTER_CONFIG[kind];
	const name = formText(formData, "name");
	if (!name) {
		throw new Error(`${label}は必須です`);
	}

	const existing = await db
		.prepare(`SELECT id FROM ${table} WHERE lower(name) = lower(?)`)
		.bind(name)
		.first();
	if (existing) {
		throw new Error(`同じ${label}が既にあります`);
	}

	const maxSort = await db
		.prepare(`SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM ${table}`)
		.first<{ max_sort: number }>();

	const id = newId(idPrefix);
	const sortOrder = (maxSort?.max_sort ?? 0) + 10;
	const color = hasColor ? normalizeColor(formData.get("color")) : "";
	const textColor = hasColor ? normalizeColor(formData.get("text_color")) : "";
	const icon = hasIcon ? normalizeAppMasterIcon(formData.get("icon")) : "";

	if (hasColor && hasIcon) {
		await db
			.prepare(
				`INSERT INTO ${table} (id, name, color, text_color, icon, sort_order)
				 VALUES (?, ?, ?, ?, ?, ?)`,
			)
			.bind(id, name, color, textColor, icon, sortOrder)
			.run();
	} else if (hasColor) {
		await db
			.prepare(
				`INSERT INTO ${table} (id, name, color, text_color, sort_order)
				 VALUES (?, ?, ?, ?, ?)`,
			)
			.bind(id, name, color, textColor, sortOrder)
			.run();
	} else {
		await db
			.prepare(`INSERT INTO ${table} (id, name, sort_order) VALUES (?, ?, ?)`)
			.bind(id, name, sortOrder)
			.run();
	}

	revalidateAppsPage();
}

async function updateMasterRow(kind: MasterKind, formData: FormData) {
	const db = await getDb();
	const { table, fkColumn, syncColumn, label, hasColor, hasIcon } = MASTER_CONFIG[kind];
	const id = formText(formData, "id");
	const name = formText(formData, "name");
	if (!id || !name) {
		throw new Error(`id と${label}が必要です`);
	}

	const duplicate = await db
		.prepare(`SELECT id FROM ${table} WHERE lower(name) = lower(?) AND id != ?`)
		.bind(name, id)
		.first();
	if (duplicate) {
		throw new Error(`同じ${label}が既にあります`);
	}

	const color = hasColor ? normalizeColor(formData.get("color")) : "";
	const textColor = hasColor ? normalizeColor(formData.get("text_color")) : "";
	const icon = hasIcon ? normalizeAppMasterIcon(formData.get("icon")) : "";

	if (hasColor && hasIcon) {
		await db
			.prepare(
				`UPDATE ${table}
				 SET name = ?,
				     color = ?,
				     text_color = ?,
				     icon = ?,
				     updated_at = datetime('now')
				 WHERE id = ?`,
			)
			.bind(name, color, textColor, icon, id)
			.run();
	} else if (hasColor) {
		await db
			.prepare(
				`UPDATE ${table}
				 SET name = ?,
				     color = ?,
				     text_color = ?,
				     updated_at = datetime('now')
				 WHERE id = ?`,
			)
			.bind(name, color, textColor, id)
			.run();
	} else {
		await db
			.prepare(
				`UPDATE ${table}
				 SET name = ?,
				     updated_at = datetime('now')
				 WHERE id = ?`,
			)
			.bind(name, id)
			.run();
	}

	await db
		.prepare(
			`UPDATE apps
			 SET ${syncColumn} = ?, updated_at = datetime('now')
			 WHERE ${fkColumn} = ?`,
		)
		.bind(name, id)
		.run();

	revalidateAppsPage();
}

async function reorderMasterRows(kind: MasterKind, ids: string[]) {
	const db = await getDb();
	const { table } = MASTER_CONFIG[kind];
	const orderedIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
	if (orderedIds.length === 0) return;

	const statements = orderedIds.map((id, index) =>
		db
			.prepare(
				`UPDATE ${table} SET sort_order = ?, updated_at = datetime('now') WHERE id = ?`,
			)
			.bind((index + 1) * 10, id),
	);
	await db.batch(statements);
	revalidateAppsPage();
}

async function deleteMasterRow(kind: MasterKind, formData: FormData) {
	const db = await getDb();
	const { table, fkColumn, label } = MASTER_CONFIG[kind];
	const id = formText(formData, "id");
	if (!id) return;

	const inUseApps = await db
		.prepare(`SELECT id FROM apps WHERE ${fkColumn} = ? LIMIT 1`)
		.bind(id)
		.first();
	const inUseNames =
		kind === "groups" || kind === "types"
			? await db
					.prepare(`SELECT id FROM app_names WHERE ${fkColumn} = ? LIMIT 1`)
					.bind(id)
					.first()
			: null;
	if (inUseApps || inUseNames) {
		throw new Error(`この${label}は App 管理で使用中のため削除できません`);
	}

	await db.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id).run();
	revalidateAppsPage();
}

const APP_NAME_LIST_SQL = `
	SELECT n.id, n.name, n.color, n.text_color, n.icon,
	       n.app_group_id, COALESCE(g.name, n.app_group) AS app_group,
	       COALESCE(g.color, '') AS app_group_color,
	       COALESCE(g.text_color, '') AS app_group_text_color,
	       COALESCE(g.icon, '') AS app_group_icon,
	       n.app_type_id, COALESCE(t.name, n.app_type) AS app_type,
	       COALESCE(t.color, '') AS app_type_color,
	       COALESCE(t.text_color, '') AS app_type_text_color,
	       COALESCE(t.icon, '') AS app_type_icon,
	       n.sort_order, n.created_at, n.updated_at
	 FROM app_names n
	 LEFT JOIN app_groups g ON g.id = n.app_group_id
	 LEFT JOIN app_types t ON t.id = n.app_type_id
	 ORDER BY n.sort_order ASC, n.name ASC`;

export async function listAppNames(): Promise<AppName[]> {
	const db = await getDb();
	const { results } = await db.prepare(APP_NAME_LIST_SQL).all<AppName>();
	return results ?? [];
}

export async function createAppName(formData: FormData) {
	const db = await getDb();
	const name = formText(formData, "name");
	if (!name) {
		throw new Error("App は必須です");
	}

	const existing = await db
		.prepare("SELECT id FROM app_names WHERE lower(name) = lower(?)")
		.bind(name)
		.first();
	if (existing) {
		throw new Error("同じ App が既にあります");
	}

	const appGroupId = formText(formData, "app_group_id");
	const appGroup = appGroupId ? await resolveAppGroup(db, appGroupId) : null;
	const appTypeId = formText(formData, "app_type_id");
	const appType = appTypeId ? await resolveAppType(db, appTypeId) : null;

	const maxSort = await db
		.prepare("SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM app_names")
		.first<{ max_sort: number }>();

	const id = newId("appname");
	const sortOrder = (maxSort?.max_sort ?? 0) + 10;
	const color = normalizeColor(formData.get("color"));
	const textColor = normalizeColor(formData.get("text_color"));
	const icon = normalizeAppMasterIcon(formData.get("icon"));

	await db
		.prepare(
			`INSERT INTO app_names (
				id, name, color, text_color, icon,
				app_group_id, app_group, app_type_id, app_type, sort_order
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		)
		.bind(
			id,
			name,
			color,
			textColor,
			icon,
			appGroup?.id ?? null,
			appGroup?.name ?? "",
			appType?.id ?? null,
			appType?.name ?? "",
			sortOrder,
		)
		.run();

	revalidateAppsPage();
}

export async function updateAppName(formData: FormData) {
	const db = await getDb();
	const id = formText(formData, "id");
	const name = formText(formData, "name");
	if (!id || !name) {
		throw new Error("id と App が必要です");
	}

	const duplicate = await db
		.prepare("SELECT id FROM app_names WHERE lower(name) = lower(?) AND id != ?")
		.bind(name, id)
		.first();
	if (duplicate) {
		throw new Error("同じ App が既にあります");
	}

	const appGroupId = formText(formData, "app_group_id");
	const appGroup = appGroupId ? await resolveAppGroup(db, appGroupId) : null;
	const appTypeId = formText(formData, "app_type_id");
	const appType = appTypeId ? await resolveAppType(db, appTypeId) : null;

	const color = normalizeColor(formData.get("color"));
	const textColor = normalizeColor(formData.get("text_color"));
	const icon = normalizeAppMasterIcon(formData.get("icon"));

	await db
		.prepare(
			`UPDATE app_names
			 SET name = ?,
			     color = ?,
			     text_color = ?,
			     icon = ?,
			     app_group_id = ?,
			     app_group = ?,
			     app_type_id = ?,
			     app_type = ?,
			     updated_at = datetime('now')
			 WHERE id = ?`,
		)
		.bind(
			name,
			color,
			textColor,
			icon,
			appGroup?.id ?? null,
			appGroup?.name ?? "",
			appType?.id ?? null,
			appType?.name ?? "",
			id,
		)
		.run();

	await db
		.prepare(
			`UPDATE apps
			 SET name = ?, updated_at = datetime('now')
			 WHERE app_name_id = ?`,
		)
		.bind(name, id)
		.run();

	const appName = await resolveAppName(db, id);
	await syncAppsFromAppName(db, appName);

	revalidateAppsPage();
}

export async function reorderAppNames(ids: string[]) {
	await reorderMasterRows("names", ids);
}

export async function deleteAppName(formData: FormData) {
	await deleteMasterRow("names", formData);
}

export async function listAppGroups(): Promise<AppGroup[]> {
	return listMasterRows<AppGroup>("groups");
}

export async function createAppGroup(formData: FormData) {
	await createMasterRow("groups", formData);
}

export async function updateAppGroup(formData: FormData) {
	await updateMasterRow("groups", formData);
}

export async function reorderAppGroups(ids: string[]) {
	await reorderMasterRows("groups", ids);
}

export async function deleteAppGroup(formData: FormData) {
	await deleteMasterRow("groups", formData);
}

export async function listAppTypes(): Promise<AppType[]> {
	return listMasterRows<AppType>("types");
}

export async function createAppType(formData: FormData) {
	await createMasterRow("types", formData);
}

export async function updateAppType(formData: FormData) {
	await updateMasterRow("types", formData);
}

export async function reorderAppTypes(ids: string[]) {
	await reorderMasterRows("types", ids);
}

export async function deleteAppType(formData: FormData) {
	await deleteMasterRow("types", formData);
}

export async function listApps(): Promise<AppEntry[]> {
	const db = await getDb();
	const { results } = await db
		.prepare(
			`SELECT a.id, a.sort_order,
			        a.app_group_id, COALESCE(g.name, a.app_group) AS app_group,
			        COALESCE(g.color, '') AS app_group_color,
			        COALESCE(g.text_color, '') AS app_group_text_color,
			        COALESCE(g.icon, '') AS app_group_icon,
			        a.app_name_id, COALESCE(n.name, a.name) AS name,
			        COALESCE(n.color, '') AS name_color,
			        COALESCE(n.text_color, '') AS name_text_color,
			        COALESCE(n.icon, '') AS name_icon,
			        a.app_type_id, COALESCE(t.name, a.app_type) AS app_type,
			        COALESCE(t.color, '') AS app_type_color,
			        COALESCE(t.text_color, '') AS app_type_text_color,
			        COALESCE(t.icon, '') AS app_type_icon,
			        a.dev_policy, a.dev_folder,
			        a.frontend, a.css, a.backend, a.db, a.storage, a.port, a.auth,
			        a.staging_url, a.hosting, a.production_url, a.owner, a.last_deployed_at, a.notes,
			        a.created_at, a.updated_at
			 FROM apps a
			 LEFT JOIN app_names n ON n.id = a.app_name_id
			 LEFT JOIN app_groups g ON g.id = a.app_group_id
			 LEFT JOIN app_types t ON t.id = a.app_type_id
			 ORDER BY a.sort_order ASC, name ASC`,
		)
		.all<AppEntry>();
	return results ?? [];
}

export async function createApp(formData: FormData) {
	const db = await getDb();
	const appNameId = formText(formData, "app_name_id");
	if (!appNameId) {
		throw new Error("App は必須です");
	}
	const appName = await resolveAppName(db, appNameId);

	const maxSort = await db
		.prepare("SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM apps")
		.first<{ max_sort: number }>();

	const id = newId("app");
	await db
		.prepare(
			`INSERT INTO apps (
				id, sort_order, app_group_id, app_group, app_name_id, name,
				app_type_id, app_type, dev_policy, dev_folder,
				frontend, css, backend, db, storage, port, auth,
				staging_url, hosting, production_url, owner, last_deployed_at, notes
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		)
		.bind(
			id,
			(maxSort?.max_sort ?? 0) + 10,
			appName.app_group_id,
			appName.app_group,
			appName.id,
			appName.name,
			appName.app_type_id,
			appName.app_type,
			formText(formData, "dev_policy"),
			formText(formData, "dev_folder"),
			formText(formData, "frontend"),
			formText(formData, "css"),
			formText(formData, "backend"),
			formText(formData, "db"),
			formText(formData, "storage"),
			formText(formData, "port"),
			formText(formData, "auth"),
			formText(formData, "staging_url"),
			formText(formData, "hosting"),
			formText(formData, "production_url"),
			formText(formData, "owner"),
			formText(formData, "last_deployed_at"),
			formText(formData, "notes"),
		)
		.run();

	revalidateAppsPage();
}

export async function updateApp(formData: FormData) {
	const db = await getDb();
	const id = formText(formData, "id");
	const appNameId = formText(formData, "app_name_id");
	if (!id || !appNameId) {
		throw new Error("id と App が必要です");
	}

	const existing = await db
		.prepare("SELECT id FROM apps WHERE id = ?")
		.bind(id)
		.first();
	if (!existing) {
		throw new Error("アプリが見つかりません");
	}

	const appName = await resolveAppName(db, appNameId);

	await db
		.prepare(
			`UPDATE apps
			 SET app_group_id = ?,
			     app_group = ?,
			     app_name_id = ?,
			     name = ?,
			     app_type_id = ?,
			     app_type = ?,
			     dev_policy = ?,
			     dev_folder = ?,
			     frontend = ?,
			     css = ?,
			     backend = ?,
			     db = ?,
			     storage = ?,
			     port = ?,
			     auth = ?,
			     staging_url = ?,
			     hosting = ?,
			     production_url = ?,
			     owner = ?,
			     last_deployed_at = ?,
			     notes = ?,
			     updated_at = datetime('now')
			 WHERE id = ?`,
		)
		.bind(
			appName.app_group_id,
			appName.app_group,
			appName.id,
			appName.name,
			appName.app_type_id,
			appName.app_type,
			formText(formData, "dev_policy"),
			formText(formData, "dev_folder"),
			formText(formData, "frontend"),
			formText(formData, "css"),
			formText(formData, "backend"),
			formText(formData, "db"),
			formText(formData, "storage"),
			formText(formData, "port"),
			formText(formData, "auth"),
			formText(formData, "staging_url"),
			formText(formData, "hosting"),
			formText(formData, "production_url"),
			formText(formData, "owner"),
			formText(formData, "last_deployed_at"),
			formText(formData, "notes"),
			id,
		)
		.run();

	revalidateAppsPage();
}

export async function reorderApps(ids: string[]) {
	const db = await getDb();
	const orderedIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
	if (orderedIds.length === 0) return;

	const statements = orderedIds.map((id, index) =>
		db
			.prepare("UPDATE apps SET sort_order = ?, updated_at = datetime('now') WHERE id = ?")
			.bind((index + 1) * 10, id),
	);
	await db.batch(statements);
	revalidateAppsPage();
}

export async function deleteApp(formData: FormData) {
	const db = await getDb();
	const id = formText(formData, "id");
	if (!id) return;

	await db.prepare("DELETE FROM apps WHERE id = ?").bind(id).run();
	revalidateAppsPage();
}

export async function listAppCrons(): Promise<AppCron[]> {
	const db = await getDb();
	const { results } = await db
		.prepare(
			`SELECT id, sort_order, environment, schedule, kind, target, notes,
			        created_at, updated_at
			 FROM app_crons
			 ORDER BY sort_order ASC, created_at ASC`,
		)
		.all<AppCron>();
	return results ?? [];
}

export async function createAppCron(formData: FormData) {
	const db = await getDb();
	const schedule = formText(formData, "schedule");
	const target = formText(formData, "target");
	if (!schedule && !target) {
		throw new Error("スケジュールか対象のどちらかは必須です");
	}

	const maxSort = await db
		.prepare("SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM app_crons")
		.first<{ max_sort: number }>();

	const id = newId("cron");
	await db
		.prepare(
			`INSERT INTO app_crons (
				id, sort_order, environment, schedule, kind, target, notes
			) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		)
		.bind(
			id,
			(maxSort?.max_sort ?? 0) + 10,
			formText(formData, "environment"),
			schedule,
			formText(formData, "kind"),
			target,
			formText(formData, "notes"),
		)
		.run();

	revalidateAutomationsPage();
}

export async function updateAppCron(formData: FormData) {
	const db = await getDb();
	const id = formText(formData, "id");
	if (!id) {
		throw new Error("id が必要です");
	}

	const existing = await db
		.prepare("SELECT id FROM app_crons WHERE id = ?")
		.bind(id)
		.first();
	if (!existing) {
		throw new Error("cron が見つかりません");
	}

	await db
		.prepare(
			`UPDATE app_crons
			 SET environment = ?,
			     schedule = ?,
			     kind = ?,
			     target = ?,
			     notes = ?,
			     updated_at = datetime('now')
			 WHERE id = ?`,
		)
		.bind(
			formText(formData, "environment"),
			formText(formData, "schedule"),
			formText(formData, "kind"),
			formText(formData, "target"),
			formText(formData, "notes"),
			id,
		)
		.run();

	revalidateAutomationsPage();
}

export async function reorderAppCrons(ids: string[]) {
	const db = await getDb();
	const orderedIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
	if (orderedIds.length === 0) return;

	const statements = orderedIds.map((id, index) =>
		db
			.prepare(
				"UPDATE app_crons SET sort_order = ?, updated_at = datetime('now') WHERE id = ?",
			)
			.bind((index + 1) * 10, id),
	);
	await db.batch(statements);
	revalidateAutomationsPage();
}

export async function deleteAppCron(formData: FormData) {
	const db = await getDb();
	const id = formText(formData, "id");
	if (!id) return;

	await db.prepare("DELETE FROM app_crons WHERE id = ?").bind(id).run();
	revalidateAutomationsPage();
}

export async function listBlogPosts(status?: BlogPostStatus): Promise<BlogPost[]> {
	const db = await getDb();
	return listBlogPostsFromDb(db, status);
}

export async function listBlogPostComments(postIds?: string[]): Promise<BlogPostComment[]> {
	const db = await getDb();
	return listBlogPostCommentsFromDb(db, postIds);
}

export async function updateBlogPostCommentStatus(formData: FormData) {
	const db = await getDb();
	const id = formText(formData, "id");
	const status = parseBlogPostCommentStatus(formData.get("status"));
	if (!id) {
		throw new Error("id が必要です");
	}
	await updateBlogPostCommentStatusInDb(db, id, status);
	revalidateBlogPostPages();
}

async function allocateUniqueBlogSlug(
	db: Awaited<ReturnType<typeof getDb>>,
	desired: string,
	excludeId?: string,
): Promise<string> {
	const base = slugifyBlogSlug(desired) || `blog-${crypto.randomUUID().slice(0, 8)}`;
	for (let attempt = 0; attempt < 20; attempt++) {
		const candidate = attempt === 0 ? base : `${base}-${attempt + 1}`;
		const existing = await db
			.prepare("SELECT id FROM blog_posts WHERE slug = ?")
			.bind(candidate)
			.first<{ id: string }>();
		if (!existing || existing.id === excludeId) {
			return candidate;
		}
	}
	return `${base}-${crypto.randomUUID().slice(0, 8)}`;
}

type BlogPostFormState = { error: string | null; ok: boolean };

async function storeBlogImagesFromForm(
	formData: FormData,
	existing?: { thumbnail_key: string; figure_keys: string },
): Promise<{ thumbnailKey: string; figureKeys: string } | { error: string }> {
	let thumbnailKey = existing?.thumbnail_key ?? "";
	const thumbnailUpload = getUploadFile(formData, "thumbnail");
	const clearThumbnail = String(formData.get("clear_thumbnail") ?? "") === "1";
	if (thumbnailUpload) {
		const stored = await putBlogPostImage(thumbnailUpload);
		if ("error" in stored) return stored;
		thumbnailKey = stored.key;
	} else if (clearThumbnail) {
		thumbnailKey = "";
	}

	const removeKeys = new Set(
		formData
			.getAll("remove_figure")
			.map((value) => String(value).trim())
			.filter(Boolean),
	);
	const figures = parseBlogFigures(existing?.figure_keys).filter(
		(figure) => !removeKeys.has(figure.key),
	);
	const uploads = getUploadFiles(formData, "figures");
	for (const file of uploads) {
		if (figures.length >= BLOG_FIGURE_MAX) {
			return { error: `図表・グラフは ${BLOG_FIGURE_MAX} 枚までです` };
		}
		const stored = await putBlogPostImage(file);
		if ("error" in stored) return stored;
		figures.push({
			key: stored.key,
			name: file.name || "image.webp",
		} satisfies BlogFigure);
	}

	return { thumbnailKey, figureKeys: serializeBlogFigures(figures) };
}

export async function createBlogPost(formData: FormData): Promise<{ error?: string }> {
	const db = await getDb();
	const title = formText(formData, "title");
	const slugRaw = formText(formData, "slug");
	const excerpt = formText(formData, "excerpt");
	const body = String(formData.get("body") ?? "").trim();
	const category = formText(formData, "category");
	const tags = formText(formData, "tags");
	const thumbnailUrl = formText(formData, "thumbnail_url");
	const publishedOn = formText(formData, "published_on");
	const notes = formText(formData, "notes");
	let status: BlogPostStatus;
	try {
		status = parseBlogPostStatus(formData.get("status") ?? "draft");
	} catch (error) {
		return { error: error instanceof Error ? error.message : "ステータスが不正です" };
	}
	let destination: ReturnType<typeof parseBlogPostDestination>;
	try {
		destination = parseBlogPostDestination(formData.get("destination") ?? "studiofoods_hp");
	} catch (error) {
		return { error: error instanceof Error ? error.message : "投稿先が不正です" };
	}

	if (!title) {
		return { error: "タイトルは必須です" };
	}

	const images = await storeBlogImagesFromForm(formData);
	if ("error" in images) return { error: images.error };

	const id = newId("blog");
	try {
		const slug = await allocateUniqueBlogSlug(db, slugRaw || title);
		await db
			.prepare(
				`INSERT INTO blog_posts
					(id, slug, title, excerpt, body, category, tags, thumbnail_url, thumbnail_key, figure_keys,
					 published_on, status, destination, notes, source)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual')`,
			)
			.bind(
				id,
				slug,
				title,
				excerpt,
				body,
				category,
				tags,
				thumbnailUrl,
				images.thumbnailKey,
				images.figureKeys,
				publishedOn,
				status,
				destination,
				notes,
			)
			.run();
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { error: `下書きの保存に失敗しました: ${message}` };
	}

	await syncBlogSheetById(id);

	try {
		revalidateBlogPostPages();
	} catch (error) {
		console.error("revalidateBlogPostPages failed", error);
	}
	return {};
}

export async function createBlogPostFormAction(
	_prev: BlogPostFormState,
	formData: FormData,
): Promise<BlogPostFormState> {
	const result = await createBlogPost(formData);
	if (result.error) return { error: result.error, ok: false };
	return { error: null, ok: true };
}

export async function updateBlogPost(formData: FormData): Promise<{ error?: string }> {
	const db = await getDb();
	const id = formText(formData, "id");
	const title = formText(formData, "title");
	const slugRaw = formText(formData, "slug");
	const excerpt = formText(formData, "excerpt");
	const body = String(formData.get("body") ?? "").trim();
	const category = formText(formData, "category");
	const tags = formText(formData, "tags");
	const thumbnailUrl = formText(formData, "thumbnail_url");
	const publishedOn = formText(formData, "published_on");
	const notes = formText(formData, "notes");
	let status: BlogPostStatus;
	try {
		status = parseBlogPostStatus(formData.get("status"));
	} catch (error) {
		return { error: error instanceof Error ? error.message : "ステータスが不正です" };
	}
	let destination: ReturnType<typeof parseBlogPostDestination>;
	try {
		destination = parseBlogPostDestination(formData.get("destination"));
	} catch (error) {
		return { error: error instanceof Error ? error.message : "投稿先が不正です" };
	}

	if (!id) {
		return { error: "id が必要です" };
	}
	if (!title) {
		return { error: "タイトルは必須です" };
	}

	const existing = await db
		.prepare(
			`SELECT id, thumbnail_key, figure_keys, status, body, body_hash, version
			 FROM blog_posts WHERE id = ?`,
		)
		.bind(id)
		.first<{
			id: string;
			thumbnail_key: string;
			figure_keys: string;
			status: string;
			body: string;
			body_hash: string;
			version: number;
		}>();
	if (!existing) {
		return { error: "下書きが見つかりません" };
	}
	if (existing.status !== "draft") {
		return { error: "draft 以外の本文は更新できません。先に下書きへ戻してください。" };
	}

	const images = await storeBlogImagesFromForm(formData, existing);
	if ("error" in images) return { error: images.error };

	try {
		const { hashBody } = await import("@/lib/blog-post-rules");
		const slug = await allocateUniqueBlogSlug(db, slugRaw || title, id);
		const nextHash = hashBody(body);
		const previousHash = existing.body_hash || hashBody(existing.body ?? "");
		const version =
			nextHash === previousHash ? Number(existing.version ?? 1) : Number(existing.version ?? 1) + 1;
		await db
			.prepare(
				`UPDATE blog_posts
				 SET slug = ?, title = ?, excerpt = ?, body = ?, category = ?, tags = ?,
				     thumbnail_url = ?, thumbnail_key = ?, figure_keys = ?, published_on = ?,
				     status = 'draft', destination = ?, notes = ?, body_hash = ?, version = ?,
				     updated_at = datetime('now')
				 WHERE id = ?`,
			)
			.bind(
				slug,
				title,
				excerpt,
				body,
				category,
				tags,
				thumbnailUrl,
				images.thumbnailKey,
				images.figureKeys,
				publishedOn,
				destination,
				notes,
				nextHash,
				version,
				id,
			)
			.run();
		if (status !== "draft") {
			const { changeBlogPostStatus } = await import("@/lib/blog-post-workflow");
			await changeBlogPostStatus(db, {
				id,
				to: status,
				actor: { via: "screen", role: "screen", force: false },
				actorName: "session",
				requestId: "screen",
			});
		}
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { error: `下書きの更新に失敗しました: ${message}` };
	}

	await syncBlogSheetById(id);

	try {
		revalidateBlogPostPages();
	} catch (error) {
		console.error("revalidateBlogPostPages failed", error);
	}
	return {};
}

export async function updateBlogPostFormAction(
	_prev: BlogPostFormState,
	formData: FormData,
): Promise<BlogPostFormState> {
	const result = await updateBlogPost(formData);
	if (result.error) return { error: result.error, ok: false };
	return { error: null, ok: true };
}

export async function updateBlogPostStatus(formData: FormData) {
	const db = await getDb();
	const id = formText(formData, "id");
	const status = parseBlogPostStatus(formData.get("status"));

	if (!id) {
		throw new Error("id が必要です");
	}

	const { changeBlogPostStatus } = await import("@/lib/blog-post-workflow");
	await changeBlogPostStatus(db, {
		id,
		to: status,
		actor: { via: "screen", role: "screen", force: false },
		actorName: "session",
		requestId: "screen",
	});

	await syncBlogSheetById(id);
	revalidateBlogPostPages();
}

export async function deleteBlogPost(formData: FormData) {
	const db = await getDb();
	const id = formText(formData, "id");
	if (!id) return;

	const locked = await db
		.prepare(`SELECT status FROM blog_posts WHERE id = ?`)
		.bind(id)
		.first<{ status: string }>();
	if (locked?.status === "published") {
		throw new Error("公開済みの記事は削除できません");
	}
	await db.prepare("DELETE FROM blog_post_comments WHERE blog_post_id = ?").bind(id).run();
	await db.prepare("DELETE FROM blog_posts WHERE id = ?").bind(id).run();
	await removeBlogSheetById(id);
	revalidateBlogPostPages();
}

const BLOG_SHEET_SYNC_AUTOMATION: Record<BlogPostDestination, string> = {
	studiofoods_hp: "blog-hp-sheet-sync-ui",
	agri_lp: "blog-agri-lp-sheet-sync-ui",
};

/** 指定投稿先の下書きを Google スプレッドシートと双方向同期 */
export async function syncBlogDestinationFromSheet(
	rawDestination: string,
): Promise<BlogSheetSyncResult & { fatalError?: string }> {
	const env = await getBoundEnv();

	// BLOG_DRAFTS_SHEET_AUTO_SYNC が "1" でない場合は手動同期も無効
	const syncEnabled = env.BLOG_DRAFTS_SHEET_AUTO_SYNC?.trim() === "1";
	if (!syncEnabled) {
		return {
			pulled: 0,
			createdLocal: 0,
			updatedLocal: 0,
			deletedLocal: 0,
			createdSheet: 0,
			fatalError:
				"スプレッドシート同期は現在無効です（Obsidian + D1 のみ使用中）。" +
				"有効にする場合は環境変数 BLOG_DRAFTS_SHEET_AUTO_SYNC=1 を設定してください。",
		};
	}

	let destination: BlogPostDestination;
	try {
		destination = parseBlogPostDestination(rawDestination);
	} catch (error) {
		return {
			pulled: 0,
			createdLocal: 0,
			updatedLocal: 0,
			deletedLocal: 0,
			createdSheet: 0,
			fatalError: error instanceof Error ? error.message : "投稿先が不正です",
		};
	}

	const automationId = BLOG_SHEET_SYNC_AUTOMATION[destination];
	const startedAt = new Date().toISOString();
	try {
		const result = await syncBlogPostsWithSheet(env, destination);
		await recordAutomationRun(env.DB, {
			source: LOCAL_SOURCE,
			automationId,
			ok: true,
			startedAt,
			finishedAt: new Date().toISOString(),
			error: null,
			meta: result,
		});
		revalidateBlogPostPages();
		return result;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		await recordAutomationRun(env.DB, {
			source: LOCAL_SOURCE,
			automationId,
			ok: false,
			startedAt,
			finishedAt: new Date().toISOString(),
			error: message,
		});
		return {
			pulled: 0,
			createdLocal: 0,
			updatedLocal: 0,
			deletedLocal: 0,
			createdSheet: 0,
			fatalError: message,
		};
	}
}

export async function syncStudiofoodsHpBlogFromSheet(): Promise<
	BlogSheetSyncResult & { fatalError?: string }
> {
	return syncBlogDestinationFromSheet("studiofoods_hp");
}
