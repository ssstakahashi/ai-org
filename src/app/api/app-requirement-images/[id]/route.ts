import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { openRequirementImage } from "@/lib/app-requirement-images";

export const dynamic = "force-dynamic";

type RouteContext = {
	params: Promise<{ id: string }>;
};

/** 要件の添付画像を配信する。パスに拡張子が無いので、公開ホストでは middleware のログイン判定を通る */
export async function GET(_request: NextRequest, context: RouteContext) {
	const { id } = await context.params;
	try {
		const db = await getDb();
		const image = await openRequirementImage(db, decodeURIComponent(id));
		if (!image) {
			return new NextResponse("Not found", { status: 404 });
		}
		const headers = new Headers();
		headers.set("Content-Type", image.contentType);
		headers.set("X-Content-Type-Options", "nosniff");
		headers.set("Cache-Control", "private, max-age=3600");
		if (image.object.size != null) {
			headers.set("Content-Length", String(image.object.size));
		}
		return new NextResponse(image.object.body, { status: 200, headers });
	} catch (error) {
		console.error("requirement image serve failed", error);
		return new NextResponse("Failed to load image", { status: 500 });
	}
}
