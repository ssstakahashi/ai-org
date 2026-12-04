import { revalidatePath } from "next/cache";
import { BlogRuleError } from "@/lib/blog-post-rules";
import type { ApiActor } from "@/lib/api-v1/auth";
import {
	addRequirementImage,
	deleteRequirementImage,
	listRequirementImages,
	openRequirementImage,
} from "@/lib/app-requirement-images";
import { getUploadFile } from "@/lib/media-path";
import {
	MAX_REQUIREMENT_IMAGES,
	MAX_REQUIREMENT_IMAGE_BYTES,
	type AppRequirementImage,
} from "@/lib/types";

function toApiImage(image: AppRequirementImage) {
	return {
		id: image.id,
		requirement_id: image.requirement_id,
		file_name: image.file_name,
		content_type: image.content_type,
		size_bytes: image.size_bytes,
		caption: image.caption,
		source: image.source,
		created_at: image.created_at,
		/** 画像本体の取得（X-API-Key）。`/api/v1` からの相対パス */
		file_path: `/apps/requirements/${encodeURIComponent(image.requirement_id)}/images/${encodeURIComponent(image.id)}/file`,
	};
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

export async function listImagesForRequirement(db: D1Database, requirementId: string) {
	await assertRequirementExists(db, requirementId);
	const images = await listRequirementImages(db, requirementId);
	return {
		images: images.map(toApiImage),
		total: images.length,
		max: MAX_REQUIREMENT_IMAGES,
		max_bytes: MAX_REQUIREMENT_IMAGE_BYTES,
	};
}

/** multipart の `image`（PNG・JPEG・WebP、8MB 以下）と任意の `caption` を受ける */
export async function uploadImageForRequirement(
	db: D1Database,
	requirementId: string,
	formData: FormData,
	actor: ApiActor,
) {
	const file = getUploadFile(formData, "image");
	if (!file) {
		throw new BlogRuleError(400, "validation", "image フィールド（ファイル）が必要です");
	}
	const image = await addRequirementImage(db, {
		requirementId,
		file,
		caption: String(formData.get("caption") ?? ""),
		source: actor.name,
	});
	revalidatePath("/apps/requirements");
	return { image: toApiImage(image) };
}

export async function deleteImageForRequirement(
	db: D1Database,
	requirementId: string,
	imageId: string,
) {
	await deleteRequirementImage(db, requirementId, imageId);
	revalidatePath("/apps/requirements");
	return { deleted: true, id: imageId };
}

export async function readImageFileForRequirement(
	db: D1Database,
	requirementId: string,
	imageId: string,
	requestId: string,
): Promise<Response> {
	const image = await openRequirementImage(db, imageId, requirementId);
	if (!image) {
		throw new BlogRuleError(404, "not_found", "画像が見つかりません");
	}
	const headers = new Headers({
		"Content-Type": image.contentType,
		"X-Content-Type-Options": "nosniff",
		"X-Request-Id": requestId,
	});
	if (image.object.size != null) {
		headers.set("Content-Length", String(image.object.size));
	}
	return new Response(image.object.body, { status: 200, headers });
}
