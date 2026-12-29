import { revalidatePath } from "next/cache";
import { BULLETIN_SHEETS, isBlogIdeasSheetKey } from "@/lib/bulletin-board";
import { getLatestVersionEntry } from "@/lib/latest-version";
import { newId } from "@/lib/ids";
import { BlogRuleError } from "@/lib/blog-post-rules";
import {
	X_POST_DESTINATION_OPTIONS,
	type XPost,
	type XPostDestination,
} from "@/lib/types";
import { parseXPostContentSubcategory } from "@/lib/x-post-content-subcategories";
import { parseXPostDestination, X_POST_SELECT } from "@/lib/x-posts";
import { listXPostCommentsFromDb } from "@/lib/x-post-comments";
import {
	getAppRequirementCommentFromDb,
	insertAppRequirementComment,
	listAppRequirementCommentsFromDb,
} from "@/lib/app-requirement-comments";
import { asRecord, asText, encodeCursor, pageClause, type PageQuery } from "@/lib/api-v1/http";
import type { ApiActor } from "@/lib/api-v1/auth";
import { parseAppDateTime } from "@/lib/timezone";
import {
	APP_TEST_RESULT_OUTCOME_OPTIONS,
	type AppRequirementComment,
	type AppTestResultOutcome,
} from "@/lib/types";
import { getUploadFile, putXPostImage } from "@/lib/media-upload";
import { countRequirementImages } from "@/lib/app-requirement-images";
import {
	getRequirementStatus,
	listRequirementStatusLog,
	listRequirementStatusLogFor,
	normalizeRequirementActor,
	recordRequirementStatusEvent,
} from "@/lib/app-requirement-status-log";
import {
	APP_REQUIREMENT_STATUS_OPTIONS,
	type AppRequirementStatus,
} from "@/lib/types";
import { ensurePriorityTagId, isPriorityTagName } from "@/lib/requirement-priority-tags";

const ACCOUNT_TO_DESTINATION: Record<string, XPostDestination> = {
	"@studio_foods": "studiofoods_official",
	studio_foods: "studiofoods_official",
	studiofoods_official: "studiofoods_official",
	"@MIERUagri": "agri",
	MIERUagri: "agri",
	agri: "agri",
	"@MIERUkaikei": "mieru",
	MIERUkaikei: "mieru",
	mieru: "mieru",
	"@MIERUagri_漫画": "studiofoods",
	studiofoods: "studiofoods",
	"@MIERUkaikei_漫画": "mieru_manga",
	mieru_manga: "mieru_manga",
};

function destinationFromAccount(raw: string): XPostDestination | undefined {
	if (!raw) return undefined;
	const found = ACCOUNT_TO_DESTINATION[raw];
	if (found) return found;
	if ((X_POST_DESTINATION_OPTIONS as readonly string[]).includes(raw)) {
		return raw as XPostDestination;
	}
	throw new BlogRuleError(400, "validation", "アカウントが不正です");
}

function apiXStatus(status: string): string {
	return status === "done" ? "posted" : status;
}

function dbXStatus(status: string): string {
	if (status === "posted") return "done";
	if (["draft", "approved", "scheduled", "done", "failed"].includes(status)) return status;
	throw new BlogRuleError(400, "validation", "status が不正です");
}

function toApiX(post: XPost) {
	return {
		...post,
		status: apiXStatus(post.status),
		image_key: post.image_key,
	};
}

export async function listIdeas(db: D1Database, url: URL, page: PageQuery) {
	const filters: string[] = [];
	const binds: string[] = [];
	const topic = url.searchParams.get("topic")?.trim() || url.searchParams.get("tab")?.trim() || "";
	if (topic) {
		if (!isBlogIdeasSheetKey(topic)) {
			throw new BlogRuleError(400, "validation", "タブが不正です");
		}
		filters.push("topic = ?");
		binds.push(topic);
	}
	const source = url.searchParams.get("source")?.trim();
	if (source) {
		filters.push("source = ?");
		binds.push(source);
	}
	const tag = url.searchParams.get("tag")?.trim();
	if (tag) {
		filters.push(
			`EXISTS (
				SELECT 1 FROM blog_idea_tags it
				JOIN tags t ON t.id = it.tag_id
				WHERE it.idea_id = blog_ideas.id AND t.name = ?
			)`,
		);
		binds.push(tag);
	}
	const paging = pageClause(page, "updated_at");
	const whereParts = [...filters, paging.sql.replace(/^ AND /, "")].filter(Boolean);
	const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(" AND ")}` : "";
	const countRow = await db
		.prepare(
			`SELECT COUNT(*) AS count FROM blog_ideas ${
				filters.length > 0 ? `WHERE ${filters.join(" AND ")}` : ""
			} ${page.updatedSince ? `${filters.length > 0 ? "AND" : "WHERE"} updated_at >= ?` : ""}`,
		)
		.bind(...binds, ...(page.updatedSince ? [page.updatedSince] : []))
		.first<{ count: number }>();
	const { results } = await db
		.prepare(
			`SELECT id, topic, no, title, category, summary, badge, details, external_id, source, source_url, created_at, updated_at
			 FROM blog_ideas ${whereSql}
			 ORDER BY updated_at DESC, id DESC
			 LIMIT ?`,
		)
		.bind(...binds, ...paging.binds, page.limit)
		.all<{
			id: string;
			topic: string;
			no: string;
			title: string;
			category: string;
			summary: string;
			badge: string;
			details: string;
			external_id: string;
			source: string;
			source_url: string;
			created_at: string;
			updated_at: string;
		}>();
	const ideas = results ?? [];
	const tags = await tagsByIdea(db, ideas.map((idea) => idea.id));
	const last = ideas[ideas.length - 1];
	return {
		ideas: ideas.map((idea) => ({ ...idea, tags: tags[idea.id] ?? [] })),
		total: Number(countRow?.count ?? 0),
		next_cursor:
			ideas.length === page.limit && last ? encodeCursor(last.updated_at, last.id) : null,
	};
}

async function tagsByIdea(db: D1Database, ids: string[]): Promise<Record<string, string[]>> {
	const grouped: Record<string, string[]> = {};
	if (ids.length === 0) return grouped;
	const placeholders = ids.map(() => "?").join(", ");
	const { results } = await db
		.prepare(
			`SELECT it.idea_id, t.name
			 FROM blog_idea_tags it
			 JOIN tags t ON t.id = it.tag_id
			 WHERE it.idea_id IN (${placeholders})
			 ORDER BY t.name`,
		)
		.bind(...ids)
		.all<{ idea_id: string; name: string }>();
	for (const row of results ?? []) {
		const list = grouped[row.idea_id] ?? [];
		list.push(row.name);
		grouped[row.idea_id] = list;
	}
	return grouped;
}

export async function getIdea(db: D1Database, id: string) {
	const saved = await db
		.prepare(
			`SELECT id, topic, no, title, category, summary, badge, details, external_id, source, source_url, created_at, updated_at
			 FROM blog_ideas WHERE id = ?`,
		)
		.bind(id)
		.first<Record<string, unknown>>();
	if (!saved) {
		throw new BlogRuleError(404, "not_found", "アイデアが見つかりません");
	}
	const tags = await tagsByIdea(db, [id]);
	return { idea: { ...saved, tags: tags[id] ?? [] } };
}

async function ensureIdeaTagId(db: D1Database, name: string): Promise<string> {
	const tag = await db
		.prepare(`SELECT id FROM tags WHERE lower(name) = lower(?)`)
		.bind(name)
		.first<{ id: string }>();
	if (tag) return tag.id;
	const tagId = newId("tag");
	await db
		.prepare(`INSERT INTO tags (id, name, color, text_color) VALUES (?, ?, '', '')`)
		.bind(tagId, name)
		.run();
	return tagId;
}

export async function countIdeas(db: D1Database) {
	const { results } = await db
		.prepare(`SELECT topic, COUNT(*) AS count FROM blog_ideas GROUP BY topic ORDER BY topic`)
		.all<{ topic: string; count: number }>();
	const rows = results ?? [];
	return {
		total: rows.reduce((sum, row) => sum + Number(row.count), 0),
		by_topic: rows.map((row) => ({ topic: row.topic, count: Number(row.count) })),
	};
}

export async function putIdea(db: D1Database, id: string, raw: unknown) {
	const body = asRecord(raw);
	const topic = asText(body.topic);
	const title = asText(body.title);
	if (!isBlogIdeasSheetKey(topic) || !title) {
		throw new BlogRuleError(400, "validation", "topic と title は必須です");
	}
	const details =
		typeof body.details === "string"
			? body.details
			: JSON.stringify(body.details ?? []);
	const existing = await db
		.prepare(`SELECT id FROM blog_ideas WHERE id = ?`)
		.bind(id)
		.first<{ id: string }>();
	if (existing) {
		await db
			.prepare(
				`UPDATE blog_ideas
				 SET topic = ?, no = ?, title = ?, category = ?, summary = ?, badge = ?,
				     details = ?, external_id = ?, source = ?, source_url = ?, updated_at = datetime('now')
				 WHERE id = ?`,
			)
			.bind(
				topic,
				asText(body.no),
				title,
				asText(body.category),
				asText(body.summary),
				asText(body.badge),
				details,
				asText(body.external_id),
				asText(body.source),
				asText(body.source_url),
				id,
			)
			.run();
	} else {
		await db
			.prepare(
				`INSERT INTO blog_ideas (id, topic, no, title, category, summary, badge, details, external_id, source, source_url)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.bind(
				id,
				topic,
				asText(body.no),
				title,
				asText(body.category),
				asText(body.summary),
				asText(body.badge),
				details,
				asText(body.external_id),
				asText(body.source),
				asText(body.source_url),
			)
			.run();
	}
	if (Array.isArray(body.tags)) {
		await db.prepare(`DELETE FROM blog_idea_tags WHERE idea_id = ?`).bind(id).run();
		for (const name of [...new Set(body.tags.map((item) => String(item).trim()).filter(Boolean))]) {
			let tag = await db
				.prepare(`SELECT id FROM tags WHERE lower(name) = lower(?)`)
				.bind(name)
				.first<{ id: string }>();
			if (!tag) {
				const tagId = newId("tag");
				await db
					.prepare(`INSERT INTO tags (id, name, color, text_color) VALUES (?, ?, '', '')`)
					.bind(tagId, name)
					.run();
				tag = { id: tagId };
			}
			await db
				.prepare(`INSERT INTO blog_idea_tags (idea_id, tag_id) VALUES (?, ?)`)
				.bind(id, tag.id)
				.run();
		}
	}
	revalidatePath("/blog-ideas");
	const saved = await db
		.prepare(
			`SELECT id, topic, no, title, category, summary, badge, details, external_id, source, source_url, created_at, updated_at
			 FROM blog_ideas WHERE id = ?`,
		)
		.bind(id)
		.first<Record<string, unknown>>();
	const tags = await tagsByIdea(db, [id]);
	return { idea: { ...saved, tags: tags[id] ?? [] }, updated: Boolean(existing) };
}

export async function batchUpsertIdeas(db: D1Database, raw: unknown) {
	const body = asRecord(raw);
	if (!Array.isArray(body.ideas)) {
		throw new BlogRuleError(400, "validation", "ideas 配列が必要です");
	}
	const MAX_BATCH = 50;
	if (body.ideas.length > MAX_BATCH) {
		throw new BlogRuleError(413, "payload_too_large", `一度に処理できるのは ${MAX_BATCH} 件までです`);
	}
	const results: Array<{ external_id: string; id: string; status: "created" | "updated" }> = [];
	for (const rawIdea of body.ideas) {
		const idea = asRecord(rawIdea);
		const externalId = asText(idea.external_id);
		const title = asText(idea.title);
		const destination = asText(idea.destination);
		if (!externalId || !title || !destination) {
			throw new BlogRuleError(400, "validation", "各アイデアには external_id, title, destination が必須です");
		}
		const topic = destination === "agri" || destination === "agri_lp" ? "agri" : "sidebusiness";
		const existing = await db
			.prepare(`SELECT id FROM blog_ideas WHERE external_id = ? AND external_id <> ''`)
			.bind(externalId)
			.first<{ id: string }>();
		const details = typeof idea.body === "string" ? idea.body : "";
		const detailsJson = JSON.stringify([{ label: "本文", value: details }]);
		const source = asText(idea.source) || "gemini";
		const sourceUrl = asText(idea.source_url);
		const summary = asText(idea.summary);
		const tags = Array.isArray(idea.tags) ? idea.tags : [];
		let id: string;
		if (existing) {
			id = existing.id;
			await db
				.prepare(
					`UPDATE blog_ideas
					 SET title = ?, summary = ?, details = ?, source = ?, source_url = ?, updated_at = datetime('now')
					 WHERE id = ?`,
				)
				.bind(title, summary, detailsJson, source, sourceUrl, id)
				.run();
			results.push({ external_id: externalId, id, status: "updated" });
		} else {
			id = newId("idea");
			await db
				.prepare(
					`INSERT INTO blog_ideas (id, topic, no, title, category, summary, badge, details, external_id, source, source_url)
					 VALUES (?, ?, '', ?, '', ?, '', ?, ?, ?, ?)`,
				)
				.bind(id, topic, title, summary, detailsJson, externalId, source, sourceUrl)
				.run();
			results.push({ external_id: externalId, id, status: "created" });
		}
		if (tags.length > 0) {
			await db.prepare(`DELETE FROM blog_idea_tags WHERE idea_id = ?`).bind(id).run();
			for (const name of [...new Set(tags.map((item) => String(item).trim()).filter(Boolean))]) {
				let tag = await db
					.prepare(`SELECT id FROM tags WHERE lower(name) = lower(?)`)
					.bind(name)
					.first<{ id: string }>();
				if (!tag) {
					const tagId = newId("tag");
					await db
						.prepare(`INSERT INTO tags (id, name, color, text_color) VALUES (?, ?, '', '')`)
						.bind(tagId, name)
						.run();
					tag = { id: tagId };
				}
				await db
					.prepare(`INSERT INTO blog_idea_tags (idea_id, tag_id) VALUES (?, ?)`)
					.bind(id, tag.id)
					.run();
			}
		}
	}
	revalidatePath("/blog-ideas");
	return { results };
}

export async function patchIdea(db: D1Database, id: string, raw: unknown) {
	const body = asRecord(raw);
	const existing = await db
		.prepare(
			`SELECT id, topic, no, title, category, summary, badge, details, external_id, source, source_url
			 FROM blog_ideas WHERE id = ?`,
		)
		.bind(id)
		.first<{
			id: string;
			topic: string;
			no: string;
			title: string;
			category: string;
			summary: string;
			badge: string;
			details: string;
			external_id: string;
			source: string;
			source_url: string;
		}>();
	if (!existing) {
		throw new BlogRuleError(404, "not_found", "アイデアが見つかりません");
	}
	const updates: string[] = [];
	const binds: unknown[] = [];
	if ("title" in body) {
		const title = asText(body.title);
		if (!title) throw new BlogRuleError(400, "validation", "title は空にできません");
		updates.push("title = ?");
		binds.push(title);
	}
	if ("summary" in body) {
		updates.push("summary = ?");
		binds.push(asText(body.summary));
	}
	if ("category" in body) {
		updates.push("category = ?");
		binds.push(asText(body.category));
	}
	if ("badge" in body) {
		updates.push("badge = ?");
		binds.push(asText(body.badge));
	}
	if ("details" in body) {
		const details =
			typeof body.details === "string"
				? body.details
				: JSON.stringify(body.details ?? []);
		updates.push("details = ?");
		binds.push(details);
	}
	if ("source" in body) {
		updates.push("source = ?");
		binds.push(asText(body.source));
	}
	if ("source_url" in body) {
		updates.push("source_url = ?");
		binds.push(asText(body.source_url));
	}
	if (updates.length > 0) {
		updates.push("updated_at = datetime('now')");
		await db
			.prepare(`UPDATE blog_ideas SET ${updates.join(", ")} WHERE id = ?`)
			.bind(...binds, id)
			.run();
	}
	if (Array.isArray(body.tags)) {
		await db.prepare(`DELETE FROM blog_idea_tags WHERE idea_id = ?`).bind(id).run();
		for (const name of [...new Set(body.tags.map((item) => String(item).trim()).filter(Boolean))]) {
			const tagId = await ensureIdeaTagId(db, name);
			await db
				.prepare(`INSERT INTO blog_idea_tags (idea_id, tag_id) VALUES (?, ?)`)
				.bind(id, tagId)
				.run();
		}
	}
	if (Array.isArray(body.add_tags)) {
		const current = new Set((await tagsByIdea(db, [id]))[id]?.map((name) => name.toLowerCase()) ?? []);
		for (const name of [...new Set(body.add_tags.map((item) => String(item).trim()).filter(Boolean))]) {
			if (current.has(name.toLowerCase())) continue;
			const tagId = await ensureIdeaTagId(db, name);
			await db
				.prepare(`INSERT INTO blog_idea_tags (idea_id, tag_id) VALUES (?, ?)`)
				.bind(id, tagId)
				.run();
			current.add(name.toLowerCase());
		}
	}
	revalidatePath("/blog-ideas");
	const saved = await db
		.prepare(
			`SELECT id, topic, no, title, category, summary, badge, details, external_id, source, source_url, created_at, updated_at
			 FROM blog_ideas WHERE id = ?`,
		)
		.bind(id)
		.first<Record<string, unknown>>();
	const tags = await tagsByIdea(db, [id]);
	return { idea: { ...saved, tags: tags[id] ?? [] } };
}

export async function listX(db: D1Database, url: URL, page: PageQuery) {
	const filters: string[] = [];
	const binds: string[] = [];
	const account = url.searchParams.get("account")?.trim() || url.searchParams.get("destination")?.trim() || "";
	if (account) {
		const destination = destinationFromAccount(account);
		if (destination) {
			filters.push("destination = ?");
			binds.push(destination);
		}
	}
	const status = url.searchParams.get("status")?.trim();
	if (status) {
		filters.push("status = ?");
		binds.push(dbXStatus(status));
	}
	// カーソルは更新で変わらない created_at + id を使い、取得中の更新による取りこぼしを防ぐ
	const pageFilters: string[] = [...filters];
	const pageBinds: string[] = [...binds];
	if (page.updatedSince) {
		pageFilters.push("updated_at >= ?");
		pageBinds.push(page.updatedSince);
	}
	if (page.cursor) {
		pageFilters.push("(created_at < ? OR (created_at = ? AND id < ?))");
		pageBinds.push(page.cursor.updatedAt, page.cursor.updatedAt, page.cursor.id);
	}
	const whereSql = pageFilters.length > 0 ? `WHERE ${pageFilters.join(" AND ")}` : "";
	const countRow = await db
		.prepare(
			`SELECT COUNT(*) AS count FROM x_posts ${
				filters.length > 0 ? `WHERE ${filters.join(" AND ")}` : ""
			} ${page.updatedSince ? `${filters.length > 0 ? "AND" : "WHERE"} updated_at >= ?` : ""}`,
		)
		.bind(...binds, ...(page.updatedSince ? [page.updatedSince] : []))
		.first<{ count: number }>();
	const { results } = await db
		.prepare(`${X_POST_SELECT} ${whereSql} ORDER BY created_at DESC, id DESC LIMIT ?`)
		.bind(...pageBinds, page.limit)
		.all<XPost>();
	const posts = results ?? [];
	const last = posts[posts.length - 1];
	return {
		x_posts: posts.map(toApiX),
		total: Number(countRow?.count ?? 0),
		next_cursor:
			posts.length === page.limit && last ? encodeCursor(last.created_at, last.id) : null,
	};
}

export async function countX(db: D1Database) {
	const row = await db
		.prepare(`SELECT COUNT(*) AS count FROM x_posts`)
		.first<{ count: number }>();
	return { total: Number(row?.count ?? 0) };
}

export async function getX(db: D1Database, id: string) {
	const saved = await db
		.prepare(`${X_POST_SELECT} WHERE id = ?`)
		.bind(id)
		.first<XPost>();
	if (!saved) {
		throw new BlogRuleError(404, "not_found", "投稿がありません");
	}
	return { x_post: toApiX(saved) };
}

export async function listXComments(db: D1Database, id: string, url: URL) {
	const existing = await db
		.prepare(`SELECT id FROM x_posts WHERE id = ?`)
		.bind(id)
		.first<{ id: string }>();
	if (!existing) {
		throw new BlogRuleError(404, "not_found", "投稿がありません");
	}
	let comments = await listXPostCommentsFromDb(db, [id]);
	const status = url.searchParams.get("status")?.trim();
	if (status === "open" || status === "done") {
		comments = comments.filter((comment) => comment.status === status);
	}
	return { comments, total: comments.length };
}

export async function putX(db: D1Database, id: string, raw: unknown) {
	const body = asRecord(raw);
	const title = asText(body.title);
	if (!title) throw new BlogRuleError(400, "validation", "title は必須です");
	const text = typeof body.body === "string" ? body.body : "";
	const existing = await db
		.prepare(`${X_POST_SELECT} WHERE id = ?`)
		.bind(id)
		.first<XPost>();
	const destinationRaw = asText(body.account) || asText(body.destination);
	const destination =
		destinationFromAccount(destinationRaw) ?? existing?.destination ?? "studiofoods";
	const status = asText(body.status)
		? dbXStatus(asText(body.status))
		: (existing?.status ?? "draft");
	let contentSubcategory = "";
	try {
		contentSubcategory = parseXPostContentSubcategory(
			"content_subcategory" in body ? body.content_subcategory : "",
			parseXPostDestination(destination),
		);
	} catch {
		throw new BlogRuleError(400, "validation", "content_subcategory が不正です");
	}
	if (existing) {
		if (!("content_subcategory" in body)) {
			contentSubcategory = existing.content_subcategory ?? "";
		}
		const base = asText(body.base_updated_at);
		if (!base) {
			throw new BlogRuleError(409, "stale_body", "更新には base_updated_at が必要です", {
				updated_at: existing.updated_at,
			});
		}
		const imageKey = asText(body.image_key) || existing.image_key;
		const notes = asText(body.notes) || existing.notes;
		const scheduledAt = asText(body.scheduled_at) || existing.scheduled_at;
		const xPostId =
			"x_post_id" in body ? asText(body.x_post_id) || null : existing.x_post_id;
		const same =
			title === existing.title &&
			text === (existing.body ?? "") &&
			status === existing.status &&
			destination === existing.destination &&
			contentSubcategory === (existing.content_subcategory ?? "") &&
			(imageKey ?? "") === (existing.image_key ?? "") &&
			notes === (existing.notes ?? "") &&
			(scheduledAt ?? "") === (existing.scheduled_at ?? "") &&
			(xPostId ?? "") === (existing.x_post_id ?? "");
		if (!same && base < existing.updated_at) {
			throw new BlogRuleError(409, "stale_body", "本文が先に更新されています", {
				updated_at: existing.updated_at,
			});
		}
		if (!same) {
			await db
				.prepare(
					`UPDATE x_posts
					 SET title = ?, body = ?, image_key = ?, status = ?, scheduled_at = ?,
					     notes = ?, destination = ?, content_subcategory = ?, x_post_id = ?,
					     updated_at = datetime('now')
					 WHERE id = ?`,
				)
				.bind(
					title,
					text,
					imageKey,
					status,
					scheduledAt,
					notes,
					destination,
					contentSubcategory,
					xPostId,
					id,
				)
				.run();
		}
	} else {
		await db
			.prepare(
				`INSERT INTO x_posts
					(id, title, body, image_key, status, scheduled_at, notes, destination,
					 content_subcategory, x_post_id)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.bind(
				id,
				title,
				text,
				asText(body.image_key) || null,
				status,
				asText(body.scheduled_at) || null,
				asText(body.notes),
				destination,
				contentSubcategory,
				"x_post_id" in body ? asText(body.x_post_id) || null : null,
			)
			.run();
	}
	revalidatePath("/x-schedule");
	const saved = await db.prepare(`${X_POST_SELECT} WHERE id = ?`).bind(id).first<XPost>();
	return { x_post: saved ? toApiX(saved) : null, updated: Boolean(existing) };
}

export async function listEmployees(db: D1Database) {
	const { results } = await db
		.prepare(
			`SELECT id, name, role, area, authority, color, text_color, sort_order, created_at
			 FROM employees
			 ORDER BY sort_order, name`,
		)
		.all<Record<string, unknown>>();
	const employees = results ?? [];
	return { employees, total: employees.length };
}

export async function putEmployees(db: D1Database, raw: unknown) {
	const body = asRecord(raw);
	const rows = Array.isArray(body.employees) ? body.employees : [body];
	let updated = 0;
	for (const row of rows) {
		const record = asRecord(row);
		const id = asText(record.id);
		const name = asText(record.name);
		const role = asText(record.role);
		if (!id || !name || !role) {
			throw new BlogRuleError(400, "validation", "id, name, role は必須です");
		}
		const existing = await db
			.prepare(`SELECT id FROM employees WHERE id = ?`)
			.bind(id)
			.first<{ id: string }>();
		if (existing) {
			await db
				.prepare(
					`UPDATE employees
					 SET name = ?, role = ?, area = ?, authority = ?, color = ?, text_color = ?, sort_order = ?
					 WHERE id = ?`,
				)
				.bind(
					name,
					role,
					asText(record.area),
					asText(record.authority),
					asText(record.color),
					asText(record.text_color),
					Number(record.sort_order ?? 0) || 0,
					id,
				)
				.run();
		} else {
			await db
				.prepare(
					`INSERT INTO employees (id, name, role, area, authority, color, text_color, sort_order)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
				)
				.bind(
					id,
					name,
					role,
					asText(record.area),
					asText(record.authority),
					asText(record.color),
					asText(record.text_color),
					Number(record.sort_order ?? 0) || 0,
				)
				.run();
		}
		updated += 1;
	}
	revalidatePath("/employees");
	return { updated };
}

export async function listAppNames(db: D1Database) {
	const { results } = await db
		.prepare(
			`SELECT id, name, sort_order, color, icon, text_color, app_group_id, app_group,
			        app_type_id, app_type, created_at, updated_at
			 FROM app_names
			 ORDER BY sort_order, name`,
		)
		.all<Record<string, unknown>>();
	const names = results ?? [];
	return { names, total: names.length };
}

export async function putAppNames(db: D1Database, raw: unknown) {
	const body = asRecord(raw);
	const rows = Array.isArray(body.names) ? body.names : [body];
	for (const row of rows) {
		const record = asRecord(row);
		const id = asText(record.id);
		const name = asText(record.name);
		if (!id || !name) throw new BlogRuleError(400, "validation", "id と name は必須です");
		const existing = await db
			.prepare(`SELECT id FROM app_names WHERE id = ?`)
			.bind(id)
			.first<{ id: string }>();
		if (existing) {
			await db
				.prepare(
					`UPDATE app_names
					 SET name = ?, sort_order = ?, color = ?, icon = ?, text_color = ?,
					     app_group = ?, app_type = ?, updated_at = datetime('now')
					 WHERE id = ?`,
				)
				.bind(
					name,
					Number(record.sort_order ?? 0) || 0,
					asText(record.color),
					asText(record.icon),
					asText(record.text_color),
					asText(record.app_group),
					asText(record.app_type),
					id,
				)
				.run();
		} else {
			await db
				.prepare(
					`INSERT INTO app_names
						(id, name, sort_order, color, icon, text_color, app_group, app_type)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
				)
				.bind(
					id,
					name,
					Number(record.sort_order ?? 0) || 0,
					asText(record.color),
					asText(record.icon),
					asText(record.text_color),
					asText(record.app_group),
					asText(record.app_type),
				)
				.run();
		}
	}
	revalidatePath("/apps/names");
	return { ok: true, total: rows.length };
}

async function syncRequirementTags(
	db: D1Database,
	requirementId: string,
	tagIds: string[],
) {
	const statements: D1PreparedStatement[] = [
		db.prepare(`DELETE FROM app_requirement_tags WHERE requirement_id = ?`).bind(requirementId),
	];
	const insert = db.prepare(
		`INSERT INTO app_requirement_tags (requirement_id, tag_id) VALUES (?, ?)`,
	);
	for (const tagId of tagIds) {
		statements.push(insert.bind(requirementId, tagId));
	}
	await db.batch(statements);
}

function readRequirementTagIds(record: Record<string, unknown>): string[] | undefined {
	if (!("tag_ids" in record)) return undefined;
	const raw = record.tag_ids;
	if (!Array.isArray(raw)) return [];
	return [...new Set(raw.map((item) => asText(item)).filter(Boolean))];
}

async function resolveRequirementTagId(db: D1Database, raw: string): Promise<string> {
	const byId = await db
		.prepare(`SELECT id FROM tags WHERE id = ?`)
		.bind(raw)
		.first<{ id: string }>();
	if (byId) return byId.id;
	const byName = await db
		.prepare(`SELECT id FROM tags WHERE lower(name) = lower(?)`)
		.bind(raw)
		.first<{ id: string }>();
	if (byName) return byName.id;
	if (isPriorityTagName(raw)) return ensurePriorityTagId(db, raw);
	throw new BlogRuleError(400, "validation", `tag_id が存在しません: ${raw}`);
}

export async function listRequirementTags(db: D1Database) {
	const { results } = await db
		.prepare(
			`SELECT id, name, color, text_color, created_at
			 FROM tags
			 ORDER BY name ASC`,
		)
		.all<Record<string, unknown>>();
	const tags = results ?? [];
	return { tags, total: tags.length };
}

export async function listRequirements(db: D1Database) {
	const { results } = await db
		.prepare(
			`SELECT id, app_name_id, title, body, status, sort_order,
			        created_at, updated_at, completed_at
			 FROM app_requirements
			 ORDER BY sort_order, created_at`,
		)
		.all<Record<string, unknown>>();
	const rows = results ?? [];
	if (rows.length === 0) {
		return { requirements: [], total: 0 };
	}

	const tagRows = await db
		.prepare(
			`SELECT rt.requirement_id, rt.tag_id
			 FROM app_requirement_tags rt
			 ORDER BY rt.tag_id`,
		)
		.all<{ requirement_id: string; tag_id: string }>();

	const byRequirement = new Map<string, string[]>();
	for (const row of tagRows.results ?? []) {
		const list = byRequirement.get(row.requirement_id) ?? [];
		list.push(row.tag_id);
		byRequirement.set(row.requirement_id, list);
	}

	const countRows = await db
		.prepare(
			`SELECT requirement_id, COUNT(*) AS comment_count
			 FROM app_requirement_comments
			 GROUP BY requirement_id`,
		)
		.all<{ requirement_id: string; comment_count: number | string }>();
	const commentCounts = new Map<string, number>();
	for (const row of countRows.results ?? []) {
		commentCounts.set(row.requirement_id, Number(row.comment_count) || 0);
	}

	const imageCounts = await countRequirementImages(db);

	// 実行者: 追加した人と、最後にステータスを変えた人（履歴が無い過去分は null）
	const createdBy = new Map<string, string>();
	const lastChange = new Map<string, { actor: string; at: string }>();
	for (const entry of await listRequirementStatusLog(db)) {
		if (entry.event === "created") {
			createdBy.set(entry.requirement_id, entry.actor);
		} else {
			lastChange.set(entry.requirement_id, { actor: entry.actor, at: entry.created_at });
		}
	}

	const requirements = rows.map((row) => {
		const id = asText(row.id);
		return {
			...row,
			created_by: createdBy.get(id) ?? null,
			status_changed_by: lastChange.get(id)?.actor ?? null,
			status_changed_at: lastChange.get(id)?.at ?? null,
			tag_ids: byRequirement.get(id) ?? [],
			comment_count: commentCounts.get(id) ?? 0,
			image_count: imageCounts.get(id) ?? 0,
		};
	});

	return { requirements, total: requirements.length };
}

export async function listRequirementStatusLogForApi(db: D1Database, id: string) {
	if (!id) {
		throw new BlogRuleError(400, "validation", "要件 id が必要です");
	}
	await assertRequirementExists(db, id);
	const entries = await listRequirementStatusLogFor(db, id);
	return { entries, total: entries.length };
}

export async function putRequirements(db: D1Database, raw: unknown, actor: ApiActor) {
	const body = asRecord(raw);
	const rows = Array.isArray(body.requirements) ? body.requirements : [body];
	for (const row of rows) {
		const record = asRecord(row);
		const id = asText(record.id);
		const appNameId = asText(record.app_name_id);
		const title = asText(record.title);
		if (!id || !appNameId || !title) {
			throw new BlogRuleError(400, "validation", "id, app_name_id, title は必須です");
		}
		const existing = await db
			.prepare(`SELECT id FROM app_requirements WHERE id = ?`)
			.bind(id)
			.first<{ id: string }>();
		const statusText = asText(record.status) || "draft";
		if (!(APP_REQUIREMENT_STATUS_OPTIONS as readonly string[]).includes(statusText)) {
			throw new BlogRuleError(
				400,
				"validation",
				`status は ${APP_REQUIREMENT_STATUS_OPTIONS.join(" / ")} のいずれかです`,
			);
		}
		const status = statusText as AppRequirementStatus;
		// 実行者は行の actor、無ければ本文全体の actor、それも無ければ API キー名
		const actorName =
			normalizeRequirementActor(record.actor) ||
			normalizeRequirementActor(body.actor) ||
			actor.name;
		const previousStatus = existing ? await getRequirementStatus(db, id) : null;
		if (existing) {
			await db
				.prepare(
					`UPDATE app_requirements
					 SET app_name_id = ?, title = ?, body = ?, status = ?, sort_order = ?,
					     completed_at = CASE
					       WHEN ? <> 'done' THEN NULL
					       WHEN status = 'done' THEN completed_at
					       ELSE datetime('now')
					     END,
					     updated_at = datetime('now')
					 WHERE id = ?`,
				)
				.bind(
					appNameId,
					title,
					asText(record.body),
					status,
					Number(record.sort_order ?? 0) || 0,
					status,
					id,
				)
				.run();
		} else {
			await db
				.prepare(
					`INSERT INTO app_requirements
						(id, app_name_id, title, body, status, sort_order, completed_at)
					 VALUES (?, ?, ?, ?, ?, ?, CASE WHEN ? = 'done' THEN datetime('now') ELSE NULL END)`,
				)
				.bind(
					id,
					appNameId,
					title,
					asText(record.body),
					status,
					Number(record.sort_order ?? 0) || 0,
					status,
				)
				.run();
		}
		if (!existing) {
			await recordRequirementStatusEvent(db, {
				requirementId: id,
				event: "created",
				fromStatus: "",
				toStatus: status,
				actor: actorName,
				actorKind: "bot",
			});
		} else if (previousStatus && previousStatus !== status) {
			await recordRequirementStatusEvent(db, {
				requirementId: id,
				event: "status_changed",
				fromStatus: previousStatus,
				toStatus: status,
				actor: actorName,
				actorKind: "bot",
			});
		}
		const tagIds = readRequirementTagIds(record);
		if (tagIds !== undefined) {
			const resolved: string[] = [];
			for (const tagId of tagIds) {
				const tag = await resolveRequirementTagId(db, tagId);
				if (!resolved.includes(tag)) resolved.push(tag);
			}
			await syncRequirementTags(db, id, resolved);
		}
	}
	revalidatePath("/apps/requirements");
	return { ok: true, total: rows.length };
}

function toApiRequirementComment(comment: AppRequirementComment) {
	return {
		id: comment.id,
		requirement_id: comment.requirement_id,
		employee_id: comment.employee_id,
		author_name: comment.author_name,
		source: comment.source,
		body: comment.body,
		status: comment.status,
		created_at: comment.created_at,
		updated_at: comment.updated_at,
		employee_name: comment.employee_name,
	};
}

async function assertRequirementExists(db: D1Database, id: string) {
	const row = await db
		.prepare(`SELECT id FROM app_requirements WHERE id = ?`)
		.bind(id)
		.first<{ id: string }>();
	if (!row) {
		throw new BlogRuleError(404, "not_found", "要件が見つかりません");
	}
}

export async function listRequirementComments(db: D1Database, id: string, url: URL) {
	if (!id) {
		throw new BlogRuleError(404, "not_found", "要件が見つかりません");
	}
	await assertRequirementExists(db, id);
	let comments = await listAppRequirementCommentsFromDb(db, [id]);
	const status = url.searchParams.get("status")?.trim();
	if (status === "open" || status === "done") {
		comments = comments.filter((comment) => comment.status === status);
	}
	return {
		comments: comments.map(toApiRequirementComment),
		total: comments.length,
	};
}

export async function createRequirementComment(
	db: D1Database,
	id: string,
	raw: unknown,
	actor: ApiActor,
) {
	if (!id) {
		throw new BlogRuleError(404, "not_found", "要件が見つかりません");
	}
	const body = asRecord(raw);
	const text = asText(body.body);
	if (!text) {
		throw new BlogRuleError(400, "validation", "body は必須です");
	}
	try {
		const comment = await insertAppRequirementComment(db, {
			requirement_id: id,
			author_name: asText(body.author_name) || asText(body.author) || actor.name,
			source: asText(body.source) || actor.name,
			employee_id: asText(body.employee_id) || undefined,
			body: text,
		});
		revalidatePath("/apps/requirements");
		return { comment: toApiRequirementComment(comment) };
	} catch (error) {
		if (error instanceof BlogRuleError) throw error;
		const message = error instanceof Error ? error.message : "";
		if (message === "requirement not found") {
			throw new BlogRuleError(404, "not_found", "要件が見つかりません");
		}
		if (message === "employee not found") {
			throw new BlogRuleError(400, "validation", "employee_id が存在しません");
		}
		throw error;
	}
}

export async function patchRequirementComment(
	db: D1Database,
	requirementId: string,
	commentId: string,
	raw: unknown,
) {
	if (!requirementId) {
		throw new BlogRuleError(404, "not_found", "要件が見つかりません");
	}
	if (!commentId) {
		throw new BlogRuleError(404, "not_found", "コメントがありません");
	}
	await assertRequirementExists(db, requirementId);
	const existing = await getAppRequirementCommentFromDb(db, commentId);
	if (!existing || existing.requirement_id !== requirementId) {
		throw new BlogRuleError(404, "not_found", "コメントがありません");
	}
	const body = asRecord(raw);
	const requested = asText(body.status);
	if (requested !== "open" && requested !== "done") {
		throw new BlogRuleError(400, "validation", "status は open または done です");
	}
	await db
		.prepare(
			`UPDATE app_requirement_comments
			 SET status = ?, updated_at = datetime('now')
			 WHERE id = ?`,
		)
		.bind(requested, commentId)
		.run();
	const saved = await getAppRequirementCommentFromDb(db, commentId);
	if (!saved) {
		throw new BlogRuleError(500, "internal", "コメントの保存に失敗しました");
	}
	revalidatePath("/apps/requirements");
	return { comment: toApiRequirementComment(saved) };
}

function parseTestResultOutcome(raw: unknown): AppTestResultOutcome {
	const value = asText(raw) || "info";
	if ((APP_TEST_RESULT_OUTCOME_OPTIONS as readonly string[]).includes(value)) {
		return value as AppTestResultOutcome;
	}
	throw new BlogRuleError(400, "validation", "outcome が不正です");
}

function parseRecordedAt(raw: unknown, fallback?: string): string {
	const text = asText(raw);
	if (!text) {
		if (fallback) return fallback;
		return new Date().toISOString();
	}
	return parseAppDateTime(text).toISOString();
}

async function assertAppNameId(db: D1Database, appNameId: string) {
	const row = await db
		.prepare(`SELECT id FROM app_names WHERE id = ?`)
		.bind(appNameId)
		.first<{ id: string }>();
	if (!row) {
		throw new BlogRuleError(400, "validation", "app_name_id が存在しません");
	}
}

async function assertDoneRequirementForTestResult(
	db: D1Database,
	requirementId: string,
	appNameId: string,
) {
	const requirement = await db
		.prepare(
			`SELECT id, app_name_id, status
			 FROM app_requirements
			 WHERE id = ?`,
		)
		.bind(requirementId)
		.first<{ id: string; app_name_id: string; status: string }>();
	if (!requirement) {
		throw new BlogRuleError(404, "not_found", "要件が見つかりません");
	}
	if (requirement.app_name_id !== appNameId) {
		throw new BlogRuleError(400, "validation", "要件はこの App の要件ではありません");
	}
	if (requirement.status !== "done") {
		throw new BlogRuleError(
			400,
			"validation",
			"完了と判定された要件にだけテスト結果を記載できます",
		);
	}
}

export async function listTestPlans(db: D1Database) {
	const { results } = await db
		.prepare(
			`SELECT id, app_name_id, body, created_at, updated_at
			 FROM app_test_plans
			 ORDER BY updated_at DESC, app_name_id ASC`,
		)
		.all<Record<string, unknown>>();
	const plans = results ?? [];
	return { plans, total: plans.length };
}

export async function putTestPlans(db: D1Database, raw: unknown) {
	const body = asRecord(raw);
	const rows = Array.isArray(body.plans) ? body.plans : [body];
	for (const row of rows) {
		const record = asRecord(row);
		const appNameId = asText(record.app_name_id);
		if (!appNameId) {
			throw new BlogRuleError(400, "validation", "app_name_id は必須です");
		}
		await assertAppNameId(db, appNameId);
		const planBody = "body" in record ? asText(record.body) : "";
		const existing = await db
			.prepare(`SELECT id FROM app_test_plans WHERE app_name_id = ?`)
			.bind(appNameId)
			.first<{ id: string }>();
		if (existing) {
			await db
				.prepare(
					`UPDATE app_test_plans
					 SET body = ?, updated_at = datetime('now')
					 WHERE app_name_id = ?`,
				)
				.bind(planBody, appNameId)
				.run();
		} else {
			await db
				.prepare(
					`INSERT INTO app_test_plans (id, app_name_id, body)
					 VALUES (?, ?, ?)`,
				)
				.bind(newId("tplan"), appNameId, planBody)
				.run();
		}
	}
	revalidatePath("/apps/test-results");
	return { ok: true, total: rows.length };
}

export async function listTestResults(db: D1Database, url: URL, page: PageQuery) {
	const filters: string[] = [];
	const binds: string[] = [];
	const appNameId = url.searchParams.get("app_name_id")?.trim();
	if (appNameId) {
		filters.push("app_name_id = ?");
		binds.push(appNameId);
	}
	const requirementId = url.searchParams.get("requirement_id")?.trim();
	if (requirementId) {
		filters.push("requirement_id = ?");
		binds.push(requirementId);
	}
	const paging = pageClause(page, "recorded_at");
	const whereParts = [...filters, paging.sql.replace(/^ AND /, "")].filter(Boolean);
	const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(" AND ")}` : "";
	const countSql = `SELECT COUNT(*) AS count FROM app_test_results ${
		filters.length > 0 ? `WHERE ${filters.join(" AND ")}` : ""
	}${page.updatedSince ? ` ${filters.length > 0 ? "AND" : "WHERE"} recorded_at >= ?` : ""}`;
	const countRow = await db
		.prepare(countSql)
		.bind(...binds, ...(page.updatedSince ? [page.updatedSince] : []))
		.first<{ count: number }>();
	const { results } = await db
		.prepare(
			`SELECT id, app_name_id, requirement_id, title, body, outcome, recorded_at,
			        created_at, updated_at
			 FROM app_test_results ${whereSql}
			 ORDER BY recorded_at DESC, id DESC
			 LIMIT ?`,
		)
		.bind(...binds, ...paging.binds, page.limit)
		.all<Record<string, string>>();
	const testResults = results ?? [];
	const last = testResults[testResults.length - 1];
	return {
		test_results: testResults,
		total: Number(countRow?.count ?? 0),
		next_cursor:
			testResults.length === page.limit && last
				? encodeCursor(last.recorded_at, last.id)
				: null,
	};
}

export async function putTestResult(db: D1Database, id: string, raw: unknown) {
	if (!id) {
		throw new BlogRuleError(400, "validation", "id が必要です");
	}
	const body = asRecord(raw);
	const existing = await db
		.prepare(
			`SELECT id, app_name_id, requirement_id, title, body, outcome, recorded_at
			 FROM app_test_results WHERE id = ?`,
		)
		.bind(id)
		.first<{
			id: string;
			app_name_id: string;
			requirement_id: string | null;
			title: string;
			body: string;
			outcome: string;
			recorded_at: string;
		}>();
	const appNameId = asText(body.app_name_id) || existing?.app_name_id || "";
	const title = asText(body.title) || existing?.title || "";
	if (!appNameId || !title) {
		throw new BlogRuleError(400, "validation", "app_name_id と title は必須です");
	}
	await assertAppNameId(db, appNameId);
	const resultBody = "body" in body ? asText(body.body) : existing?.body ?? "";
	const outcome = "outcome" in body
		? parseTestResultOutcome(body.outcome)
		: parseTestResultOutcome(existing?.outcome ?? "info");
	const recordedAt = parseRecordedAt(body.recorded_at, existing?.recorded_at);
	const requirementId = "requirement_id" in body
		? asText(body.requirement_id)
		: existing?.requirement_id ?? "";
	if (requirementId && requirementId !== (existing?.requirement_id ?? "")) {
		await assertDoneRequirementForTestResult(db, requirementId, appNameId);
	}

	if (existing) {
		await db
			.prepare(
				`UPDATE app_test_results
				 SET app_name_id = ?, requirement_id = ?, title = ?, body = ?, outcome = ?,
				     recorded_at = ?, updated_at = datetime('now')
				 WHERE id = ?`,
			)
			.bind(appNameId, requirementId || null, title, resultBody, outcome, recordedAt, id)
			.run();
	} else {
		await db
			.prepare(
				`INSERT INTO app_test_results
					(id, app_name_id, requirement_id, title, body, outcome, recorded_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?)`,
			)
			.bind(id, appNameId, requirementId || null, title, resultBody, outcome, recordedAt)
			.run();
	}
	revalidatePath("/apps/test-results");
	revalidatePath("/apps/requirements");
	return { ok: true, id, updated: Boolean(existing) };
}

export async function deleteTestResult(db: D1Database, id: string) {
	if (!id) {
		throw new BlogRuleError(400, "validation", "id が必要です");
	}
	const existing = await db
		.prepare(`SELECT id FROM app_test_results WHERE id = ?`)
		.bind(id)
		.first<{ id: string }>();
	if (!existing) {
		throw new BlogRuleError(404, "not_found", "テスト結果がありません");
	}
	await db.prepare(`DELETE FROM app_test_results WHERE id = ?`).bind(id).run();
	revalidatePath("/apps/test-results");
	revalidatePath("/apps/requirements");
	return { ok: true, id };
}

export async function getTask(db: D1Database, id: string) {
	const task = await db
		.prepare(
			`SELECT id, employee_id, title, body, status, start_at, end_at, notes, created_at, updated_at
			 FROM tasks
			 WHERE id = ?`,
		)
		.bind(id)
		.first<Record<string, string>>();
	if (!task) {
		throw new BlogRuleError(404, "not_found", "タスクがありません");
	}
	return { task };
}

export async function listTasks(db: D1Database, url: URL, page: PageQuery) {
	const filters: string[] = [];
	const binds: string[] = [];
	const status = url.searchParams.get("status")?.trim();
	if (status) {
		filters.push("status = ?");
		binds.push(status);
	}
	const date = url.searchParams.get("date")?.trim();
	if (date) {
		filters.push("(start_at LIKE ? OR end_at LIKE ?)");
		binds.push(`${date}%`, `${date}%`);
	}
	const paging = pageClause(page, "updated_at");
	const whereParts = [...filters, paging.sql.replace(/^ AND /, "")].filter(Boolean);
	const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(" AND ")}` : "";
	const countRow = await db
		.prepare(
			`SELECT COUNT(*) AS count FROM tasks ${
				filters.length > 0 ? `WHERE ${filters.join(" AND ")}` : ""
			} ${page.updatedSince ? `${filters.length > 0 ? "AND" : "WHERE"} updated_at >= ?` : ""}`,
		)
		.bind(...binds, ...(page.updatedSince ? [page.updatedSince] : []))
		.first<{ count: number }>();
	const { results } = await db
		.prepare(
			`SELECT id, employee_id, title, body, status, start_at, end_at, notes, created_at, updated_at
			 FROM tasks ${whereSql}
			 ORDER BY updated_at DESC, id DESC
			 LIMIT ?`,
		)
		.bind(...binds, ...paging.binds, page.limit)
		.all<Record<string, string>>();
	const tasks = results ?? [];
	const last = tasks[tasks.length - 1];
	return {
		tasks,
		total: Number(countRow?.count ?? 0),
		next_cursor:
			tasks.length === page.limit && last ? encodeCursor(last.updated_at, last.id) : null,
	};
}

export async function putTask(db: D1Database, id: string, raw: unknown) {
	const body = asRecord(raw);
	const existing = await db
		.prepare(
			`SELECT id, employee_id, title, body, status, notes, start_at, end_at FROM tasks WHERE id = ?`,
		)
		.bind(id)
		.first<{
			id: string;
			employee_id: string;
			title: string;
			body: string;
			status: string;
			notes: string;
			start_at: string | null;
			end_at: string | null;
		}>();
	const status = asText(body.status) || existing?.status || "draft";
	if (!["draft", "approved", "scheduled", "done", "failed"].includes(status)) {
		throw new BlogRuleError(400, "validation", "status が不正です");
	}
	if (existing) {
		await db
			.prepare(
				`UPDATE tasks
				 SET title = ?, body = ?, status = ?, notes = ?, start_at = ?, end_at = ?,
				     updated_at = datetime('now')
				 WHERE id = ?`,
			)
			.bind(
				asText(body.title) || existing.title,
				"body" in body ? asText(body.body) : existing.body,
				status,
				"notes" in body ? asText(body.notes) : existing.notes,
				"start_at" in body ? asText(body.start_at) || null : existing.start_at,
				"end_at" in body ? asText(body.end_at) || null : existing.end_at,
				id,
			)
			.run();
	} else {
		const title = asText(body.title);
		const employeeId = asText(body.employee_id);
		if (!title || !employeeId) {
			throw new BlogRuleError(400, "validation", "新規には title と employee_id が必要です");
		}
		await db
			.prepare(
				`INSERT INTO tasks (id, employee_id, title, body, status, notes, start_at, end_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.bind(
				id,
				employeeId,
				title,
				asText(body.body),
				status || "draft",
				asText(body.notes),
				asText(body.start_at) || null,
				asText(body.end_at) || null,
			)
			.run();
	}
	revalidatePath("/");
	return { ok: true, id, updated: Boolean(existing) };
}

export async function listBoardLinks(db: D1Database) {
	const { results } = await db
		.prepare(
			`SELECT id, title, url, sort_order, created_at, updated_at
			 FROM board_links
			 ORDER BY sort_order, created_at`,
		)
		.all<{ id: string; title: string; url: string }>();
	const extra = results ?? [];
	const links = [
		...BULLETIN_SHEETS.map((sheet) => ({ ...sheet, source: "builtin" })),
		...extra
			.filter((row) => !BULLETIN_SHEETS.some((sheet) => sheet.url === row.url))
			.map((row) => ({ title: row.title, url: row.url, source: "added" })),
	];
	return { links, version: getLatestVersionEntry() };
}

export async function putBoardLink(db: D1Database, raw: unknown) {
	const body = asRecord(raw);
	const rows = Array.isArray(body.links) ? body.links : [body];
	for (const row of rows) {
		const record = asRecord(row);
		const title = asText(record.title);
		const url = asText(record.url);
		if (!title || !url) throw new BlogRuleError(400, "validation", "title と url は必須です");
		const existing = await db
			.prepare(`SELECT id FROM board_links WHERE url = ?`)
			.bind(url)
			.first<{ id: string }>();
		if (existing) {
			await db
				.prepare(
					`UPDATE board_links SET title = ?, updated_at = datetime('now') WHERE id = ?`,
				)
				.bind(title, existing.id)
				.run();
		} else if (!BULLETIN_SHEETS.some((sheet) => sheet.url === url)) {
			await db
				.prepare(`INSERT INTO board_links (id, title, url) VALUES (?, ?, ?)`)
				.bind(newId("board"), title, url)
				.run();
		}
	}
	revalidatePath("/board");
	return listBoardLinks(db);
}

export async function uploadXPostImage(formData: FormData): Promise<{ image_key: string }> {
	const file = getUploadFile(formData, "image");
	if (!file) {
		throw new BlogRuleError(400, "validation", "image フィールドが必要です");
	}
	const result = await putXPostImage(file);
	if ("error" in result) {
		throw new BlogRuleError(400, "upload_failed", result.error);
	}
	revalidatePath("/x-schedule");
	return { image_key: result.key };
}

export async function deleteX(db: D1Database, id: string) {
	const existing = await db
		.prepare(`${X_POST_SELECT} WHERE id = ?`)
		.bind(id)
		.first<XPost>();
	if (!existing) {
		throw new BlogRuleError(404, "not_found", "投稿が見つかりません");
	}
	await db.prepare(`DELETE FROM x_post_comments WHERE x_post_id = ?`).bind(id).run();
	await db.prepare(`DELETE FROM x_posts WHERE id = ?`).bind(id).run();
	revalidatePath("/x-schedule");
	return { ok: true, id };
}

export async function exportAll(db: D1Database) {
	const [posts, ideas, xPosts, employees, names, requirements, requirementComments, testPlans, testResults, tasks, diary] =
		await Promise.all([
			db.prepare(`SELECT * FROM blog_posts`).all<Record<string, unknown>>(),
			db.prepare(`SELECT * FROM blog_ideas`).all<Record<string, unknown>>(),
			db.prepare(`SELECT * FROM x_posts`).all<Record<string, unknown>>(),
			db
				.prepare(
					`SELECT id, name, role, area, authority, sort_order, created_at FROM employees`,
				)
				.all<Record<string, unknown>>(),
			db.prepare(`SELECT * FROM app_names`).all<Record<string, unknown>>(),
			db.prepare(`SELECT * FROM app_requirements`).all<Record<string, unknown>>(),
			db.prepare(`SELECT * FROM app_requirement_comments`).all<Record<string, unknown>>(),
			db.prepare(`SELECT * FROM app_test_plans`).all<Record<string, unknown>>(),
			db.prepare(`SELECT * FROM app_test_results`).all<Record<string, unknown>>(),
			db
				.prepare(
					`SELECT id, employee_id, title, status, start_at, end_at, updated_at FROM tasks`,
				)
				.all<Record<string, unknown>>(),
			db.prepare(`SELECT * FROM diary_entries ORDER BY entry_date`).all<Record<string, unknown>>(),
		]);
	const [
		salesPlatforms,
		marketWatchQueries,
		marketResearchRuns,
		marketItems,
		marketSnapshots,
		marketOpportunities,
		marketWeeklyReports,
		salesProducts,
		salesListings,
		salesListingRevisions,
		salesPublications,
		salesPerformance,
		salesAuditLog,
	] = await Promise.all([
		db.prepare(`SELECT * FROM sales_platforms ORDER BY code`).all<Record<string, unknown>>(),
		db.prepare(`SELECT * FROM market_watch_queries ORDER BY id`).all<Record<string, unknown>>(),
		db.prepare(`SELECT * FROM market_research_runs ORDER BY updated_at DESC`).all<Record<string, unknown>>(),
		db.prepare(`SELECT * FROM market_items ORDER BY updated_at DESC`).all<Record<string, unknown>>(),
		db.prepare(`SELECT * FROM market_snapshots ORDER BY observed_date DESC`).all<Record<string, unknown>>(),
		db.prepare(`SELECT * FROM market_opportunities ORDER BY updated_at DESC`).all<Record<string, unknown>>(),
		db.prepare(`SELECT * FROM market_weekly_reports ORDER BY week DESC`).all<Record<string, unknown>>(),
		db.prepare(`SELECT * FROM sales_products ORDER BY id`).all<Record<string, unknown>>(),
		db.prepare(`SELECT * FROM sales_listings ORDER BY id`).all<Record<string, unknown>>(),
		db.prepare(`SELECT * FROM sales_listing_revisions ORDER BY listing_id, revision_no`).all<Record<string, unknown>>(),
		db.prepare(`SELECT * FROM sales_publications ORDER BY performed_at DESC`).all<Record<string, unknown>>(),
		db.prepare(`SELECT * FROM sales_performance ORDER BY week DESC`).all<Record<string, unknown>>(),
		db.prepare(`SELECT * FROM sales_audit_log ORDER BY created_at DESC LIMIT 2000`).all<Record<string, unknown>>(),
	]);
	return {
		blog_posts: posts.results ?? [],
		blog_ideas: ideas.results ?? [],
		x_posts: xPosts.results ?? [],
		employees: employees.results ?? [],
		app_names: names.results ?? [],
		app_requirements: requirements.results ?? [],
		app_requirement_comments: requirementComments.results ?? [],
		app_test_plans: testPlans.results ?? [],
		app_test_results: testResults.results ?? [],
		tasks: tasks.results ?? [],
		diary_entries: diary.results ?? [],
		sales_platforms: salesPlatforms.results ?? [],
		market_watch_queries: marketWatchQueries.results ?? [],
		market_research_runs: marketResearchRuns.results ?? [],
		market_items: marketItems.results ?? [],
		market_snapshots: marketSnapshots.results ?? [],
		market_opportunities: marketOpportunities.results ?? [],
		market_weekly_reports: marketWeeklyReports.results ?? [],
		sales_products: salesProducts.results ?? [],
		sales_listings: salesListings.results ?? [],
		sales_listing_revisions: salesListingRevisions.results ?? [],
		sales_publications: salesPublications.results ?? [],
		sales_performance: salesPerformance.results ?? [],
		sales_audit_log: salesAuditLog.results ?? [],
	};
}
