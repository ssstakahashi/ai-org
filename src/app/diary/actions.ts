"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { BlogRuleError } from "@/lib/blog-post-rules";
import { upsertDiaryEntry, type DiarySaveResult } from "@/lib/diary";

/** 画面からの保存。1 日 1 件で、同じ日は上書きする */
export async function saveDiaryEntry(formData: FormData): Promise<DiarySaveResult> {
	const date = String(formData.get("entry_date") ?? "");
	const body = String(formData.get("body") ?? "");
	const base = formData.get("base_updated_at");
	try {
		const db = await getDb();
		const { entry } = await upsertDiaryEntry(db, {
			date,
			body,
			source: "",
			author_name: "",
			// base_updated_at が空なら「まだ無いはず」、値があれば「その更新時刻のはず」
			baseUpdatedAt: base === null ? undefined : String(base) === "" ? null : String(base),
		});
		revalidatePath("/diary");
		return { ok: true, entry };
	} catch (error) {
		if (error instanceof BlogRuleError) {
			return { ok: false, error: error.message };
		}
		console.error("saveDiaryEntry failed", error);
		return { ok: false, error: "保存に失敗しました。もう一度お試しください。" };
	}
}
