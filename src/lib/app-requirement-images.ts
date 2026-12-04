import { getMediaBucket } from "@/lib/db";
import { BlogRuleError } from "@/lib/blog-post-rules";
import { newId } from "@/lib/ids";
import {
	MAX_REQUIREMENT_IMAGES,
	MAX_REQUIREMENT_IMAGE_BYTES,
	type AppRequirementImage,
} from "@/lib/types";

const MAX_CAPTION_LENGTH = 200;
const MAX_FILE_NAME_LENGTH = 120;

export type RequirementImageContentType = "image/png" | "image/jpeg" | "image/webp";

/** 申告された MIME や拡張子ではなく、ファイル先頭のバイト列で形式を判定する */
export function detectRequirementImageType(
	bytes: Uint8Array,
): RequirementImageContentType | null {
	const startsWith = (signature: number[], offset = 0) =>
		bytes.length >= offset + signature.length &&
		signature.every((value, index) => bytes[offset + index] === value);

	if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
	if (startsWith([0xff, 0xd8, 0xff])) return "image/jpeg";
	if (
		startsWith([0x52, 0x49, 0x46, 0x46]) &&
		startsWith([0x57, 0x45, 0x42, 0x50], 8)
	) {
		return "image/webp";
	}
	return null;
}

type RequirementImageRow = {
	id: string;
	requirement_id: string;
	image_key: string;
	file_name: string;
	content_type: string;
	size_bytes: number | string;
	caption: string;
	source: string;
	sort_order: number | string;
	created_at: string;
};

const IMAGE_COLUMNS = `id, requirement_id, image_key, file_name, content_type,
	size_bytes, caption, source, sort_order, created_at`;

export function requirementImageUrl(id: string): string {
	return `/api/app-requirement-images/${encodeURIComponent(id)}`;
}

function toRequirementImage(row: RequirementImageRow): AppRequirementImage {
	return {
		id: row.id,
		requirement_id: row.requirement_id,
		file_name: row.file_name,
		content_type: row.content_type,
		size_bytes: Number(row.size_bytes) || 0,
		caption: row.caption,
		source: row.source,
		sort_order: Number(row.sort_order) || 0,
		created_at: row.created_at,
		url: requirementImageUrl(row.id),
	};
}

export async function listRequirementImages(
	db: D1Database,
	requirementId?: string,
): Promise<AppRequirementImage[]> {
	const stmt = requirementId
		? db
				.prepare(
					`SELECT ${IMAGE_COLUMNS} FROM app_requirement_images
					 WHERE requirement_id = ? ORDER BY sort_order ASC, created_at ASC, id ASC`,
				)
				.bind(requirementId)
		: db.prepare(
				`SELECT ${IMAGE_COLUMNS} FROM app_requirement_images
				 ORDER BY requirement_id ASC, sort_order ASC, created_at ASC, id ASC`,
			);
	const { results } = await stmt.all<RequirementImageRow>();
	return (results ?? []).map(toRequirementImage);
}

export async function countRequirementImages(
	db: D1Database,
): Promise<Map<string, number>> {
	const { results } = await db
		.prepare(
			`SELECT requirement_id, COUNT(*) AS image_count
			 FROM app_requirement_images GROUP BY requirement_id`,
		)
		.all<{ requirement_id: string; image_count: number | string }>();
	const counts = new Map<string, number>();
	for (const row of results ?? []) {
		counts.set(row.requirement_id, Number(row.image_count) || 0);
	}
	return counts;
}

async function assertRequirementExists(db: D1Database, requirementId: string) {
	const row = await db
		.prepare("SELECT id FROM app_requirements WHERE id = ?")
		.bind(requirementId)
		.first<{ id: string }>();
	if (!row) {
		throw new BlogRuleError(404, "not_found", "要件が見つかりません");
	}
}

function limitError(): BlogRuleError {
	return new BlogRuleError(
		409,
		"image_limit",
		`画像は 1 要件につき ${MAX_REQUIREMENT_IMAGES} 枚までです`,
	);
}

function safeFileName(raw: string): string {
	return raw.replace(/[\r\n\0]+/g, " ").trim().slice(0, MAX_FILE_NAME_LENGTH);
}

/** 画像を検証して保存し、DB に登録する。失敗は BlogRuleError で投げる */
export async function addRequirementImage(
	db: D1Database,
	input: { requirementId: string; file: File; caption?: string; source?: string },
): Promise<AppRequirementImage> {
	const { requirementId, file } = input;
	if (!requirementId) {
		throw new BlogRuleError(404, "not_found", "要件が見つかりません");
	}
	if (file.size > MAX_REQUIREMENT_IMAGE_BYTES) {
		throw new BlogRuleError(413, "payload_too_large", "画像は 8MB 以下にしてください");
	}
	await assertRequirementExists(db, requirementId);

	const existing = await db
		.prepare("SELECT COUNT(*) AS image_count FROM app_requirement_images WHERE requirement_id = ?")
		.bind(requirementId)
		.first<{ image_count: number | string }>();
	if ((Number(existing?.image_count) || 0) >= MAX_REQUIREMENT_IMAGES) {
		throw limitError();
	}

	const bytes = new Uint8Array(await file.arrayBuffer());
	const contentType = detectRequirementImageType(bytes);
	if (!contentType) {
		throw new BlogRuleError(
			400,
			"unsupported_media_type",
			"画像は PNG・JPEG・WebP のみ登録できます",
		);
	}

	const id = newId("reqimg");
	const imageKey = `app-requirements/${crypto.randomUUID()}`;
	const media = getMediaBucket();
	await media.put(imageKey, bytes, { httpMetadata: { contentType } });

	let inserted = 0;
	try {
		// 同じ要件への同時アップロードを要件単位のロックで直列化し、10 枚を超えないようにする。
		// ロック取得後に別の文として件数確認つきで登録する（同じトランザクション内なので、
		// ロック待ちの間に他が登録した行も数えられる）
		const [, result] = await db.batch([
			db
				.prepare("SELECT pg_advisory_xact_lock(hashtext(?))")
				.bind(`app_requirement_images:${requirementId}`),
			db
				.prepare(
					`INSERT INTO app_requirement_images
					   (id, requirement_id, image_key, file_name, content_type, size_bytes,
					    caption, source, sort_order)
					 SELECT ?, r.id, ?, ?, ?, CAST(? AS INTEGER), ?, ?,
					        (SELECT COALESCE(MAX(i.sort_order), 0) + 10
					         FROM app_requirement_images i WHERE i.requirement_id = r.id)
					 FROM app_requirements r
					 WHERE r.id = ?
					   AND (SELECT COUNT(*) FROM app_requirement_images c
					        WHERE c.requirement_id = r.id) < ${MAX_REQUIREMENT_IMAGES}`,
				)
				.bind(
					id,
					imageKey,
					safeFileName(file.name || ""),
					contentType,
					bytes.byteLength,
					(input.caption ?? "").trim().slice(0, MAX_CAPTION_LENGTH),
					(input.source ?? "").trim(),
					requirementId,
				),
		]);
		inserted = result?.meta?.changes ?? 0;
	} catch (error) {
		await media.delete(imageKey).catch(() => undefined);
		throw error;
	}

	if (inserted === 0) {
		await media.delete(imageKey).catch(() => undefined);
		throw limitError();
	}

	const row = await db
		.prepare(`SELECT ${IMAGE_COLUMNS} FROM app_requirement_images WHERE id = ?`)
		.bind(id)
		.first<RequirementImageRow>();
	if (!row) {
		throw new BlogRuleError(500, "internal", "画像の保存に失敗しました");
	}
	return toRequirementImage(row);
}

/** 画像 1 枚を削除する（DB の行とファイル）。要件が違う、または無いときは 404 */
export async function deleteRequirementImage(
	db: D1Database,
	requirementId: string,
	imageId: string,
): Promise<void> {
	const row = await db
		.prepare("SELECT image_key FROM app_requirement_images WHERE id = ? AND requirement_id = ?")
		.bind(imageId, requirementId)
		.first<{ image_key: string }>();
	if (!row) {
		throw new BlogRuleError(404, "not_found", "画像が見つかりません");
	}
	await db
		.prepare("DELETE FROM app_requirement_images WHERE id = ? AND requirement_id = ?")
		.bind(imageId, requirementId)
		.run();
	await getMediaBucket()
		.delete(row.image_key)
		.catch((error) => console.error("requirement image file delete failed", error));
}

/** 要件の削除前に、その要件の画像ファイルのキーを集める */
export async function listRequirementImageKeys(
	db: D1Database,
	requirementId: string,
): Promise<string[]> {
	const { results } = await db
		.prepare("SELECT image_key FROM app_requirement_images WHERE requirement_id = ?")
		.bind(requirementId)
		.all<{ image_key: string }>();
	return (results ?? []).map((row) => row.image_key);
}

/** 要件の削除後に、残ったファイルを消す（失敗しても要件の削除は成功扱い） */
export async function deleteRequirementImageFiles(keys: string[]): Promise<void> {
	const media = getMediaBucket();
	for (const key of keys) {
		await media
			.delete(key)
			.catch((error) => console.error("requirement image file delete failed", error));
	}
}

/** 画像 ID から配信用の行とファイルを取る。無ければ null */
export async function openRequirementImage(
	db: D1Database,
	imageId: string,
	requirementId?: string,
) {
	const row = await db
		.prepare(
			`SELECT image_key, content_type, requirement_id FROM app_requirement_images WHERE id = ?`,
		)
		.bind(imageId)
		.first<{ image_key: string; content_type: string; requirement_id: string }>();
	if (!row || (requirementId && row.requirement_id !== requirementId)) return null;
	const object = await getMediaBucket().get(row.image_key);
	if (!object) return null;
	return { contentType: row.content_type, object };
}
