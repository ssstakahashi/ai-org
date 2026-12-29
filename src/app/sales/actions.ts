"use server";

import { revalidatePath } from "next/cache";
import { randomUUID } from "node:crypto";
import { requestHasAppSession } from "@/lib/request-session";
import {
	createSalesListing,
	createSalesProduct,
	decideListingRevision,
	proposeListingRevision,
	recordListingPublication,
	upsertListingPerformance,
} from "@/lib/sales-listings-service";
import {
	decideOpportunity,
	postRunSnapshots,
	putResearchRun,
} from "@/lib/market-research-service";
import { jstIsoWeek } from "@/lib/sales-market-types";

async function requireSession() {
	if (!(await requestHasAppSession())) {
		throw new Error("ログインが必要です");
	}
}

function str(fd: FormData, key: string): string {
	return String(fd.get(key) ?? "").trim();
}

export async function createProductAction(formData: FormData) {
	await requireSession();
	const id = str(formData, "id");
	await createSalesProduct(
		{
			...(id ? { id } : {}),
			name: str(formData, "name"),
			target_audience: str(formData, "target_audience"),
			format: str(formData, "format") || "google_sheets",
			status: str(formData, "status") || "active",
		},
		"human-ui",
		randomUUID(),
	);
	revalidatePath("/sales");
}

export async function createListingAction(formData: FormData) {
	await requireSession();
	const id = str(formData, "id");
	const tagsRaw = str(formData, "tags");
	const tags = tagsRaw
		? tagsRaw
				.split(/[,、\n]/)
				.map((t) => t.trim())
				.filter(Boolean)
		: [];
	await createSalesListing(
		{
			...(id ? { id } : {}),
			product_id: str(formData, "product_id"),
			platform: str(formData, "platform") || "booth",
			listing_type: str(formData, "listing_type") || "product",
			external_id: str(formData, "external_id") || null,
			url: str(formData, "url") || null,
			status: str(formData, "status") || "draft",
			content: {
				title: str(formData, "title"),
				description: str(formData, "description"),
				tags,
				price_yen: Number(str(formData, "price_yen") || "0"),
				body: str(formData, "body"),
				category: str(formData, "category") || null,
			},
			rationale: str(formData, "rationale") || "画面から初版登録",
		},
		"human-ui",
		randomUUID(),
	);
	revalidatePath("/sales");
}

export async function proposeHumanRevisionAction(formData: FormData) {
	await requireSession();
	const listingId = str(formData, "listing_id");
	const baseVersion = Number(str(formData, "base_version"));
	const tagsRaw = str(formData, "tags");
	const tags = tagsRaw
		? tagsRaw
				.split(/[,、\n]/)
				.map((t) => t.trim())
				.filter(Boolean)
		: [];
	const changes: Record<string, unknown> = {
		title: str(formData, "title"),
		description: str(formData, "description"),
		tags,
		price_yen: Number(str(formData, "price_yen") || "0"),
		body: str(formData, "body"),
	};
	const category = str(formData, "category");
	if (category) changes.category = category;

	await proposeListingRevision(
		listingId,
		{
			base_version: baseVersion,
			changes,
			rationale: str(formData, "rationale") || "高橋による改訂案",
		},
		"human",
		"human-ui",
		randomUUID(),
	);
	revalidatePath(`/sales/listings/${listingId}`);
	revalidatePath("/sales");
}

export async function decideRevisionAction(formData: FormData) {
	await requireSession();
	const listingId = str(formData, "listing_id");
	const revisionId = str(formData, "revision_id");
	const decision = str(formData, "decision");
	const expectedVersion = Number(str(formData, "expected_version"));
	const comment = str(formData, "comment");

	await decideListingRevision(
		listingId,
		revisionId,
		{
			decision,
			...(decision === "accepted" ? { expected_version: expectedVersion } : {}),
			comment,
		},
		"human-ui",
		randomUUID(),
	);
	revalidatePath(`/sales/listings/${listingId}`);
	revalidatePath("/sales");
}

export async function recordPublicationAction(formData: FormData) {
	await requireSession();
	const listingId = str(formData, "listing_id");
	await recordListingPublication(
		listingId,
		{
			revision_id: str(formData, "revision_id"),
			action: str(formData, "action") || "update",
			external_id: str(formData, "external_id") || null,
			url: str(formData, "url") || null,
			note: str(formData, "note"),
		},
		"human-ui",
		randomUUID(),
	);
	revalidatePath(`/sales/listings/${listingId}`);
	revalidatePath("/sales");
}

export async function upsertPerformanceAction(formData: FormData) {
	await requireSession();
	const listingId = str(formData, "listing_id");
	const week = str(formData, "week") || jstIsoWeek();
	const numOrNull = (key: string) => {
		const v = str(formData, key);
		return v === "" ? null : Number(v);
	};
	await upsertListingPerformance(
		listingId,
		week,
		{
			orders: numOrNull("orders"),
			gross_yen: numOrNull("gross_yen"),
			fee_yen: numOrNull("fee_yen"),
			views: numOrNull("views"),
			note: str(formData, "note"),
		},
		"human-ui",
		randomUUID(),
	);
	revalidatePath(`/sales/listings/${listingId}`);
	revalidatePath("/sales");
}

export async function decideOpportunityAction(formData: FormData) {
	await requireSession();
	const id = str(formData, "opportunity_id");
	const status = str(formData, "status");
	const reason = str(formData, "reason");
	const registerIdea = formData.get("register_blog_idea") === "on";
	await decideOpportunity(
		id,
		{
			status,
			reason,
			register_blog_idea: registerIdea,
		},
		"human-ui",
		randomUUID(),
	);
	revalidatePath("/sales/opportunities");
	revalidatePath("/sales");
}

export async function createManualSnapshotAction(formData: FormData) {
	await requireSession();
	const platform = str(formData, "platform") || "note";
	const week = str(formData, "week") || jstIsoWeek();
	const runId = `${platform}-${week}-m1`;
	const reqId = randomUUID();
	await putResearchRun(
		runId,
		{ platform, week, run_type: "manual", worker_id: "human-manual" },
		"human-ui",
		reqId,
	);
	const tagsRaw = str(formData, "tags");
	const tags = tagsRaw
		? tagsRaw
				.split(/[,、\n]/)
				.map((t) => t.trim())
				.filter(Boolean)
		: [];
	const priceRaw = str(formData, "price_yen");
	const likesRaw = str(formData, "likes");
	await postRunSnapshots(
		runId,
		{
			worker_id: "human-manual",
			snapshots: [
				{
					external_id: str(formData, "external_id"),
					item_type: str(formData, "item_type") || (platform === "note" ? "article" : "product"),
					url: str(formData, "url"),
					observed_at: new Date().toISOString(),
					title: str(formData, "title"),
					seller_name: str(formData, "seller_name") || null,
					price_yen: priceRaw === "" ? null : Number(priceRaw),
					likes: likesRaw === "" ? null : Number(likesRaw),
					tags,
					availability: "available",
					relevance: "relevant",
					rankings: [],
					source: "manual",
				},
			],
		},
		"human-ui",
		reqId,
		{ allowManualWithoutWorker: true },
	);
	revalidatePath("/sales/research");
	revalidatePath("/sales");
}
