import type { Tag } from "@/lib/types";
import { newId } from "@/lib/ids";

/** 要件の優先度として扱う既存タグ（app_requirement_tags / tags をそのまま使う） */
export const PRIORITY_TAG_NAMES = ["重要", "緊急"] as const;
export type PriorityTagName = (typeof PRIORITY_TAG_NAMES)[number];

const PRIORITY_TAG_DEFAULT_COLOR: Record<PriorityTagName, string> = {
	重要: "#d97706",
	緊急: "#dc2626",
};

export function isPriorityTagName(value: unknown): value is PriorityTagName {
	return PRIORITY_TAG_NAMES.some((name) => name === value);
}

export function splitPriorityTags<T extends Pick<Tag, "name">>(
	tags: T[],
): { priority: PriorityTagName[]; others: T[] } {
	const priority = PRIORITY_TAG_NAMES.filter((name) => tags.some((tag) => tag.name === name));
	const others = tags.filter((tag) => !isPriorityTagName(tag.name));
	return { priority, others };
}

/** 「重要」「緊急」タグの id を返す。無ければ tags に行を追加する（既存タグは変更しない）。 */
export async function ensurePriorityTagId(db: D1Database, name: PriorityTagName): Promise<string> {
	const find = () =>
		db.prepare("SELECT id FROM tags WHERE lower(name) = lower(?)").bind(name).first<{ id: string }>();
	const existing = await find();
	if (existing) return existing.id;
	await db
		.prepare("INSERT OR IGNORE INTO tags (id, name, color) VALUES (?, ?, ?)")
		.bind(newId("tag"), name, PRIORITY_TAG_DEFAULT_COLOR[name])
		.run();
	const created = await find();
	if (!created) throw new Error(`タグ「${name}」を作成できませんでした`);
	return created.id;
}
