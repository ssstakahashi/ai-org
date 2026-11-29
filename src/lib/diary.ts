import { BlogRuleError } from "@/lib/blog-post-rules";
import { newId } from "@/lib/ids";
import { toAppDateKey } from "@/lib/timezone";

export type DiaryEntry = {
	id: string;
	entry_date: string;
	body: string;
	source: string;
	author_name: string;
	created_at: string;
	updated_at: string;
};

export type DiaryListItem = {
	entry_date: string;
	summary: string;
	updated_at: string;
};

export type DiarySaveResult =
	| { ok: true; entry: DiaryEntry }
	| { ok: false; error: string };

export const DIARY_BODY_MAX = 100_000;
export const DIARY_LIST_MAX = 200;

const DIARY_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DIARY_MONTH_PATTERN = /^(\d{4})-(\d{2})$/;

const DIARY_SELECT = `SELECT id, entry_date, body, source, author_name, created_at, updated_at
 FROM diary_entries`;

/** 実在する暦日の YYYY-MM-DD だけ受け付ける。不正なら null */
export function parseDiaryDate(raw: string): string | null {
	const value = raw.trim();
	const match = DIARY_DATE_PATTERN.exec(value);
	if (!match) return null;
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	const probe = new Date(Date.UTC(year, month - 1, day));
	if (
		probe.getUTCFullYear() !== year ||
		probe.getUTCMonth() !== month - 1 ||
		probe.getUTCDate() !== day
	) {
		return null;
	}
	return value;
}

/** YYYY-MM だけ受け付ける。不正なら null */
export function parseDiaryMonth(raw: string): string | null {
	const value = raw.trim();
	const match = DIARY_MONTH_PATTERN.exec(value);
	if (!match) return null;
	const month = Number(match[2]);
	if (month < 1 || month > 12) return null;
	return value;
}

/** 日本時間の今日 */
export function todayDiaryDate(now = new Date()): string {
	return toAppDateKey(now);
}

function pad2(value: number): string {
	return String(value).padStart(2, "0");
}

/** 暦日を日数だけ動かす（日付だけの計算で、タイムゾーンの影響を受けない） */
export function shiftDiaryDate(date: string, deltaDays: number): string {
	const parsed = parseDiaryDate(date);
	if (!parsed) return date;
	const [year, month, day] = parsed.split("-").map(Number);
	const moved = new Date(Date.UTC(year, month - 1, day + deltaDays));
	return `${moved.getUTCFullYear()}-${pad2(moved.getUTCMonth() + 1)}-${pad2(moved.getUTCDate())}`;
}

export function diaryMonthOf(date: string): string {
	return date.slice(0, 7);
}

export function shiftDiaryMonth(month: string, deltaMonths: number): string {
	const parsed = parseDiaryMonth(month);
	if (!parsed) return month;
	const [year, mon] = parsed.split("-").map(Number);
	const moved = new Date(Date.UTC(year, mon - 1 + deltaMonths, 1));
	return `${moved.getUTCFullYear()}-${pad2(moved.getUTCMonth() + 1)}`;
}

export function diaryMonthRange(month: string): { from: string; to: string } {
	const parsed = parseDiaryMonth(month);
	if (!parsed) return { from: month, to: month };
	const [year, mon] = parsed.split("-").map(Number);
	const lastDay = new Date(Date.UTC(year, mon, 0)).getUTCDate();
	return { from: `${parsed}-01`, to: `${parsed}-${pad2(lastDay)}` };
}

/** 一覧用に、本文の最初の意味のある行を短く切り出す */
export function diarySummary(body: string, maxLength = 60): string {
	for (const line of body.split("\n")) {
		const text = line.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|>\s*)/, "").trim();
		if (!text) continue;
		return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
	}
	return "";
}

export function normalizeDiaryBody(raw: string): string {
	const body = raw.replace(/\r\n/g, "\n").trim();
	if (body.length > DIARY_BODY_MAX) {
		throw new BlogRuleError(
			400,
			"validation",
			`本文は ${DIARY_BODY_MAX.toLocaleString("ja-JP")} 文字までです`,
		);
	}
	return body;
}

export async function getDiaryEntry(db: D1Database, date: string): Promise<DiaryEntry | null> {
	return db.prepare(`${DIARY_SELECT} WHERE entry_date = ?`).bind(date).first<DiaryEntry>();
}

export type DiaryListQuery = {
	from?: string;
	to?: string;
	q?: string;
	limit: number;
	/** 前回の最後の entry_date。これより古い日だけ返す */
	cursor?: string;
};

function escapeLike(text: string): string {
	return text.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export async function listDiaryEntries(
	db: D1Database,
	query: DiaryListQuery,
): Promise<{ entries: DiaryEntry[]; total: number; next_cursor: string | null }> {
	const filters: string[] = [];
	const binds: string[] = [];
	if (query.from) {
		filters.push("entry_date >= ?");
		binds.push(query.from);
	}
	if (query.to) {
		filters.push("entry_date <= ?");
		binds.push(query.to);
	}
	const keyword = query.q?.trim();
	if (keyword) {
		filters.push("body ILIKE ?");
		binds.push(`%${escapeLike(keyword)}%`);
	}
	const baseWhere = filters.length > 0 ? `WHERE ${filters.join(" AND ")}` : "";
	const countRow = await db
		.prepare(`SELECT COUNT(*) AS count FROM diary_entries ${baseWhere}`)
		.bind(...binds)
		.first<{ count: number | string }>();

	const pageFilters = [...filters];
	const pageBinds = [...binds];
	if (query.cursor) {
		pageFilters.push("entry_date < ?");
		pageBinds.push(query.cursor);
	}
	const pageWhere = pageFilters.length > 0 ? `WHERE ${pageFilters.join(" AND ")}` : "";
	const { results } = await db
		.prepare(`${DIARY_SELECT} ${pageWhere} ORDER BY entry_date DESC LIMIT ?`)
		.bind(...pageBinds, query.limit)
		.all<DiaryEntry>();
	const entries = results ?? [];
	const last = entries[entries.length - 1];
	return {
		entries,
		total: Number(countRow?.count ?? 0),
		next_cursor: entries.length === query.limit && last ? last.entry_date : null,
	};
}

export type DiaryUpsertInput = {
	date: string;
	body: string;
	source: string;
	author_name: string;
	/**
	 * 更新の競合検出。undefined は検査なし、null は「まだ無いはず」、
	 * 文字列は「その updated_at のはず」。
	 */
	baseUpdatedAt?: string | null;
};

/** 1 日 1 件。無ければ作り、あれば上書きする */
export async function upsertDiaryEntry(
	db: D1Database,
	input: DiaryUpsertInput,
): Promise<{ entry: DiaryEntry; created: boolean }> {
	const date = parseDiaryDate(input.date);
	if (!date) {
		throw new BlogRuleError(400, "invalid_date", "日付は YYYY-MM-DD の実在する日です");
	}
	const body = normalizeDiaryBody(input.body);
	const existing = await getDiaryEntry(db, date);
	if (input.baseUpdatedAt !== undefined) {
		const expected = input.baseUpdatedAt;
		const current = existing?.updated_at ?? null;
		if (expected !== current) {
			throw new BlogRuleError(
				409,
				"conflict",
				"ほかの操作で日記が更新されています。再読み込みして内容を確認してください",
				{ updated_at: current },
			);
		}
	}
	await db
		.prepare(
			`INSERT INTO diary_entries (id, entry_date, body, source, author_name)
			 VALUES (?, ?, ?, ?, ?)
			 ON CONFLICT (entry_date) DO UPDATE SET
			   body = EXCLUDED.body,
			   source = EXCLUDED.source,
			   author_name = EXCLUDED.author_name,
			   updated_at = datetime('now')`,
		)
		.bind(newId("diary"), date, body, input.source, input.author_name)
		.run();
	const saved = await getDiaryEntry(db, date);
	if (!saved) {
		throw new BlogRuleError(500, "internal", "日記の保存に失敗しました");
	}
	return { entry: saved, created: existing === null };
}
