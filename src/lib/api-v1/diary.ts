import { revalidatePath } from "next/cache";
import { BlogRuleError } from "@/lib/blog-post-rules";
import type { ApiActor } from "@/lib/api-v1/auth";
import { asRecord, asText } from "@/lib/api-v1/http";
import {
	DIARY_LIST_MAX,
	getDiaryEntry,
	listDiaryEntries,
	parseDiaryDate,
	todayDiaryDate,
	upsertDiaryEntry,
} from "@/lib/diary";

function requireDate(raw: string, label: string): string {
	const date = parseDiaryDate(raw);
	if (!date) {
		throw new BlogRuleError(400, "invalid_date", `${label} は YYYY-MM-DD の実在する日です`);
	}
	return date;
}

function optionalDate(url: URL, name: string): string | undefined {
	const raw = url.searchParams.get(name)?.trim() ?? "";
	return raw ? requireDate(raw, name) : undefined;
}

/** パスの日付。`today` は日本時間の今日 */
function pathDate(raw: string): string {
	const value = raw.trim();
	if (value === "today") return todayDiaryDate();
	return requireDate(value, "日付");
}

export async function listDiary(db: D1Database, url: URL) {
	const limitRaw = Number(url.searchParams.get("limit") ?? "50");
	if (!Number.isFinite(limitRaw) || limitRaw < 1) {
		throw new BlogRuleError(400, "invalid_limit", `limit は 1 から ${DIARY_LIST_MAX} です`);
	}
	const limit = Math.min(DIARY_LIST_MAX, Math.floor(limitRaw));
	const cursorRaw = url.searchParams.get("cursor")?.trim() ?? "";
	return listDiaryEntries(db, {
		from: optionalDate(url, "from"),
		to: optionalDate(url, "to"),
		q: url.searchParams.get("q") ?? undefined,
		limit,
		cursor: cursorRaw ? requireDate(cursorRaw, "cursor") : undefined,
	});
}

export async function getDiary(db: D1Database, rawDate: string) {
	const entry = await getDiaryEntry(db, pathDate(rawDate));
	if (!entry) {
		throw new BlogRuleError(404, "not_found", "その日の日記はありません");
	}
	return { entry };
}

export async function putDiary(
	db: D1Database,
	rawDate: string,
	raw: unknown,
	actor: ApiActor,
) {
	const date = pathDate(rawDate);
	const record = asRecord(raw);
	if (typeof record.body !== "string") {
		throw new BlogRuleError(400, "validation", "body は文字列で必須です");
	}
	const base = asText(record.base_updated_at);
	const { entry, created } = await upsertDiaryEntry(db, {
		date,
		body: record.body,
		source: asText(record.source) || actor.name,
		author_name: asText(record.author_name) || actor.name,
		baseUpdatedAt: base ? base : undefined,
	});
	revalidatePath("/diary");
	return { entry, created };
}
