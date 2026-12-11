import { apiJson } from "@/lib/api-v1/http";
import { BlogRuleError } from "@/lib/blog-post-rules";
import {
	findStudiofoodsService,
	renderServiceMarkdown,
	renderStudiofoodsServicesMarkdown,
	studiofoodsServicePayload,
	studiofoodsServicesPayload,
} from "@/lib/studiofoods-services";

function wantsMarkdown(accept: string | null, url: URL): boolean {
	return url.searchParams.get("format") === "markdown" || (accept ?? "").includes("text/markdown");
}

function markdownResponse(requestId: string, markdown: string): Response {
	return new Response(markdown, {
		status: 200,
		headers: {
			"Content-Type": "text/markdown; charset=utf-8",
			"X-Request-Id": requestId,
		},
	});
}

/** GET /api/v1/company/services と GET /api/v1/company/services/{id} */
export function respondStudiofoodsServices(
	requestId: string,
	acceptHeader: string | null,
	url: URL,
	serviceId: string | null,
): Response {
	const markdown = wantsMarkdown(acceptHeader, url);
	if (serviceId === null) {
		return markdown
			? markdownResponse(requestId, renderStudiofoodsServicesMarkdown())
			: apiJson(studiofoodsServicesPayload(), 200, requestId);
	}
	const service = findStudiofoodsService(serviceId);
	if (!service) {
		throw new BlogRuleError(404, "not_found", "サービスが見つかりません", { id: serviceId });
	}
	return markdown
		? markdownResponse(requestId, renderServiceMarkdown(service))
		: apiJson(studiofoodsServicePayload(service), 200, requestId);
}
