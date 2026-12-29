import { NextRequest } from "next/server";
import { BlogRuleError, type ApiRole } from "@/lib/blog-post-rules";
import {
	ROLE_ADMIN,
	ROLE_CONTENT_PROPOSER,
	ROLE_MARKET_RESEARCHER,
	ROLE_SALES_READ,
	resolveSalesAuthorAgent,
	roleAllowed,
	type ApiActor,
} from "@/lib/api-v1/auth";
import { apiJson, asRecord, parsePage, readJson } from "@/lib/api-v1/http";
import {
	decideOpportunity,
	getMarketRankings,
	getMarketResearchConfig,
	getResearchRun,
	getWeeklyReport,
	listItemSnapshots,
	listMarketItems,
	listOpportunities,
	listResearchRuns,
	patchResearchRun,
	postOpportunityUpdate,
	postRunSnapshots,
	putOpportunity,
	putResearchRun,
	putWeeklyReport,
	upsertWatchQuery,
} from "@/lib/market-research-service";
import {
	createSalesListing,
	createSalesProduct,
	decideListingRevision,
	getListingRevisionDetail,
	getSalesListingDetail,
	listListingRevisions,
	listSalesListings,
	listSalesProducts,
	proposeListingRevision,
	recordListingPublication,
	upsertListingPerformance,
} from "@/lib/sales-listings-service";

const MAX_BODY_BYTES = 1024 * 1024; // 1MB (Spec 3.4)

function allow(role: ApiRole, accepted: readonly ApiRole[]) {
	if (!roleAllowed(role, accepted)) {
		throw new BlogRuleError(403, "forbidden", "この操作は許可されていません");
	}
}

async function readCheckedJson(request: NextRequest): Promise<Record<string, unknown>> {
	const contentLength = Number(request.headers.get("content-length") ?? "0");
	if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
		throw new BlogRuleError(413, "payload_too_large", "リクエストサイズは 1MB 以下にしてください", {
			max_bytes: MAX_BODY_BYTES,
		});
	}
	const raw = await readJson(request);
	return asRecord(raw);
}

/**
 * /api/v1/market-research/... および /api/v1/sales/... のディスパッチャ。
 * 一致しない場合は null を返す。
 */
export async function handleSalesApiV1(
	request: NextRequest,
	path: string[],
	actor: ApiActor,
	requestId: string,
): Promise<Response | null> {
	const method = request.method.toUpperCase();
	const url = request.nextUrl;

	if (path[0] === "market-research") {
		// GET /market-research/config?platform=booth
		if (method === "GET" && path[1] === "config" && path.length === 2) {
			allow(actor.role, ROLE_SALES_READ);
			const platform = url.searchParams.get("platform")?.trim() || "booth";
			return apiJson(await getMarketResearchConfig(platform), 200, requestId);
		}

		// PUT /market-research/watch-queries/{id}
		if (method === "PUT" && path[1] === "watch-queries" && path.length === 3) {
			allow(actor.role, ROLE_ADMIN);
			const body = await readCheckedJson(request);
			const result = await upsertWatchQuery(
				decodeURIComponent(path[2] ?? ""),
				body,
				actor.name,
				requestId,
			);
			return apiJson(result, result.created ? 201 : 200, requestId);
		}

		// GET /market-research/runs
		if (method === "GET" && path[1] === "runs" && path.length === 2) {
			allow(actor.role, ROLE_SALES_READ);
			return apiJson(await listResearchRuns(url, parsePage(url)), 200, requestId);
		}

		// GET /market-research/runs/{id}
		if (method === "GET" && path[1] === "runs" && path.length === 3) {
			allow(actor.role, ROLE_SALES_READ);
			return apiJson(await getResearchRun(decodeURIComponent(path[2] ?? "")), 200, requestId);
		}

		// PUT /market-research/runs/{id}
		if (method === "PUT" && path[1] === "runs" && path.length === 3) {
			allow(actor.role, ROLE_MARKET_RESEARCHER);
			const body = await readCheckedJson(request);
			const result = await putResearchRun(
				decodeURIComponent(path[2] ?? ""),
				body,
				actor.name,
				requestId,
			);
			return apiJson({ created: result.created, run: result.run }, result.status, requestId);
		}

		// PATCH /market-research/runs/{id}
		if (method === "PATCH" && path[1] === "runs" && path.length === 3) {
			allow(actor.role, ROLE_MARKET_RESEARCHER);
			const body = await readCheckedJson(request);
			const result = await patchResearchRun(
				decodeURIComponent(path[2] ?? ""),
				body,
				actor.name,
				requestId,
			);
			return apiJson(result, 200, requestId);
		}

		// POST /market-research/runs/{id}/snapshots
		if (method === "POST" && path[1] === "runs" && path[3] === "snapshots" && path.length === 4) {
			allow(actor.role, ROLE_MARKET_RESEARCHER);
			const body = await readCheckedJson(request);
			const result = await postRunSnapshots(
				decodeURIComponent(path[2] ?? ""),
				body,
				actor.name,
				requestId,
			);
			return apiJson(result, 200, requestId);
		}

		// GET /market-research/items
		if (method === "GET" && path[1] === "items" && path.length === 2) {
			allow(actor.role, ROLE_SALES_READ);
			return apiJson(await listMarketItems(url, parsePage(url)), 200, requestId);
		}

		// GET /market-research/items/{id}/snapshots
		if (method === "GET" && path[1] === "items" && path[3] === "snapshots" && path.length === 4) {
			allow(actor.role, ROLE_SALES_READ);
			return apiJson(
				await listItemSnapshots(decodeURIComponent(path[2] ?? ""), parsePage(url)),
				200,
				requestId,
			);
		}

		// GET /market-research/rankings?platform=&week=&topic=
		if (method === "GET" && path[1] === "rankings" && path.length === 2) {
			allow(actor.role, ROLE_SALES_READ);
			const result = await getMarketRankings({
				platform: url.searchParams.get("platform")?.trim() ?? "",
				week: url.searchParams.get("week")?.trim() ?? null,
				topic: url.searchParams.get("topic")?.trim() ?? null,
			});
			return apiJson(result, 200, requestId);
		}

		// GET /market-research/opportunities
		if (method === "GET" && path[1] === "opportunities" && path.length === 2) {
			allow(actor.role, ROLE_SALES_READ);
			return apiJson(await listOpportunities(url, parsePage(url)), 200, requestId);
		}

		// PUT /market-research/opportunities/{id}
		if (method === "PUT" && path[1] === "opportunities" && path.length === 3) {
			allow(actor.role, ROLE_MARKET_RESEARCHER);
			const body = await readCheckedJson(request);
			const result = await putOpportunity(
				decodeURIComponent(path[2] ?? ""),
				body,
				actor.name,
				requestId,
			);
			return apiJson(
				{ created: result.created, opportunity: result.opportunity },
				result.status,
				requestId,
			);
		}

		// POST /market-research/opportunities/{id}/updates
		if (
			method === "POST" &&
			path[1] === "opportunities" &&
			path[3] === "updates" &&
			path.length === 4
		) {
			allow(actor.role, ROLE_MARKET_RESEARCHER);
			const body = await readCheckedJson(request);
			const result = await postOpportunityUpdate(
				decodeURIComponent(path[2] ?? ""),
				body,
				actor.name,
				requestId,
			);
			return apiJson(result, result.created ? 201 : 200, requestId);
		}

		// POST /market-research/opportunities/{id}/decision
		if (
			method === "POST" &&
			path[1] === "opportunities" &&
			path[3] === "decision" &&
			path.length === 4
		) {
			allow(actor.role, ROLE_ADMIN);
			const body = await readCheckedJson(request);
			const result = await decideOpportunity(
				decodeURIComponent(path[2] ?? ""),
				body,
				actor.name,
				requestId,
			);
			return apiJson(result, 200, requestId);
		}

		// PUT /market-research/reports/{week}
		if (method === "PUT" && path[1] === "reports" && path.length === 3) {
			allow(actor.role, ROLE_MARKET_RESEARCHER);
			const body = await readCheckedJson(request);
			const result = await putWeeklyReport(
				decodeURIComponent(path[2] ?? ""),
				body,
				actor.name,
				requestId,
			);
			return apiJson(result, result.created ? 201 : 200, requestId);
		}

		// GET /market-research/reports/{week}
		if (method === "GET" && path[1] === "reports" && path.length === 3) {
			allow(actor.role, ROLE_SALES_READ);
			return apiJson(await getWeeklyReport(decodeURIComponent(path[2] ?? "")), 200, requestId);
		}
	}

	if (path[0] === "sales") {
		// GET /sales/products
		if (method === "GET" && path[1] === "products" && path.length === 2) {
			allow(actor.role, ROLE_SALES_READ);
			return apiJson(await listSalesProducts(url, parsePage(url)), 200, requestId);
		}

		// POST /sales/products
		if (method === "POST" && path[1] === "products" && path.length === 2) {
			allow(actor.role, ROLE_ADMIN);
			const body = await readCheckedJson(request);
			return apiJson(await createSalesProduct(body, actor.name, requestId), 201, requestId);
		}

		// GET /sales/listings
		if (method === "GET" && path[1] === "listings" && path.length === 2) {
			allow(actor.role, ROLE_SALES_READ);
			return apiJson(await listSalesListings(url, parsePage(url)), 200, requestId);
		}

		// POST /sales/listings
		if (method === "POST" && path[1] === "listings" && path.length === 2) {
			allow(actor.role, ROLE_ADMIN);
			const body = await readCheckedJson(request);
			return apiJson(await createSalesListing(body, actor.name, requestId), 201, requestId);
		}

		// GET /sales/listings/{id}
		if (method === "GET" && path[1] === "listings" && path.length === 3) {
			allow(actor.role, ROLE_SALES_READ);
			return apiJson(
				await getSalesListingDetail(decodeURIComponent(path[2] ?? "")),
				200,
				requestId,
			);
		}

		// POST /sales/listings/{id}/revisions
		if (method === "POST" && path[1] === "listings" && path[3] === "revisions" && path.length === 4) {
			allow(actor.role, ROLE_CONTENT_PROPOSER);
			const body = await readCheckedJson(request);
			const requestedAuthor =
				typeof body.author_agent === "string" ? body.author_agent.trim() : undefined;
			const authorAgent = resolveSalesAuthorAgent(actor, requestedAuthor);
			const result = await proposeListingRevision(
				decodeURIComponent(path[2] ?? ""),
				body,
				authorAgent,
				actor.name,
				requestId,
			);
			return apiJson(
				{
					revision: result.revision,
					current_version: result.current_version,
					ui_url: result.ui_url,
				},
				result.status,
				requestId,
			);
		}

		// GET /sales/listings/{id}/revisions
		if (method === "GET" && path[1] === "listings" && path[3] === "revisions" && path.length === 4) {
			allow(actor.role, ROLE_SALES_READ);
			return apiJson(
				await listListingRevisions(decodeURIComponent(path[2] ?? ""), url, parsePage(url)),
				200,
				requestId,
			);
		}

		// GET /sales/listings/{id}/revisions/{revision_id}
		if (method === "GET" && path[1] === "listings" && path[3] === "revisions" && path.length === 5) {
			allow(actor.role, ROLE_SALES_READ);
			return apiJson(
				await getListingRevisionDetail(
					decodeURIComponent(path[2] ?? ""),
					decodeURIComponent(path[4] ?? ""),
				),
				200,
				requestId,
			);
		}

		// POST /sales/listings/{id}/revisions/{revision_id}/decision
		if (
			method === "POST" &&
			path[1] === "listings" &&
			path[3] === "revisions" &&
			path[5] === "decision" &&
			path.length === 6
		) {
			allow(actor.role, ROLE_ADMIN);
			const body = await readCheckedJson(request);
			return apiJson(
				await decideListingRevision(
					decodeURIComponent(path[2] ?? ""),
					decodeURIComponent(path[4] ?? ""),
					body,
					actor.name,
					requestId,
				),
				200,
				requestId,
			);
		}

		// POST /sales/listings/{id}/publications
		if (
			method === "POST" &&
			path[1] === "listings" &&
			path[3] === "publications" &&
			path.length === 4
		) {
			allow(actor.role, ROLE_ADMIN);
			const body = await readCheckedJson(request);
			const result = await recordListingPublication(
				decodeURIComponent(path[2] ?? ""),
				body,
				actor.name,
				requestId,
			);
			return apiJson(result, result.created ? 201 : 200, requestId);
		}

		// PUT /sales/listings/{id}/performance/{week}
		if (
			method === "PUT" &&
			path[1] === "listings" &&
			path[3] === "performance" &&
			path.length === 5
		) {
			allow(actor.role, ROLE_ADMIN);
			const body = await readCheckedJson(request);
			const result = await upsertListingPerformance(
				decodeURIComponent(path[2] ?? ""),
				decodeURIComponent(path[4] ?? ""),
				body,
				actor.name,
				requestId,
			);
			return apiJson(result, result.created ? 201 : 200, requestId);
		}
	}

	return null;
}
