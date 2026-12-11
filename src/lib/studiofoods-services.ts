import { resolveApiV1BaseUrl } from "@/lib/api-rules-doc";
import { getAppEnv } from "@/lib/app-env";
import { STUDIOFOODS_SERVICES_DOC } from "@/lib/studiofoods-services-data";
import type {
	CompanySource,
	CompanyTable,
	ServiceDetailDocument,
	StudiofoodsService,
	StudiofoodsServicesDoc,
} from "@/lib/studiofoods-services-types";

export const STUDIOFOODS_SERVICES_UI_PATH = "/studiofoods-services";

export function getStudiofoodsServicesDoc(): StudiofoodsServicesDoc {
	return STUDIOFOODS_SERVICES_DOC;
}

export function findStudiofoodsService(id: string): StudiofoodsService | null {
	return STUDIOFOODS_SERVICES_DOC.services.find((service) => service.id === id) ?? null;
}

function cell(value: string): string {
	return value.replace(/\|/g, "｜").replace(/\r?\n/g, " ").trim() || "—";
}

function mdTable(table: CompanyTable): string {
	const header = `| ${table.headers.map(cell).join(" | ")} |`;
	const sep = `| ${table.headers.map(() => "---").join(" | ")} |`;
	const rows = table.rows.map((row) => `| ${row.map(cell).join(" | ")} |`);
	return [`#### ${table.title}`, "", header, sep, ...rows].join("\n");
}

function bullets(items: string[]): string {
	return items.map((item) => `- ${item}`).join("\n");
}

function sourceLines(sources: CompanySource[], ids: string[]): string[] {
	return ids
		.map((id) => sources.find((source) => source.id === id))
		.filter((source): source is CompanySource => Boolean(source))
		.map((source) => `- [${source.title}](${source.url})（取得 ${source.fetched_at} JST）`);
}

export function renderOverviewMarkdown(doc: StudiofoodsServicesDoc = STUDIOFOODS_SERVICES_DOC): string {
	const c = doc.company;
	return [
		`## 概要`,
		"",
		bullets(doc.overview),
		"",
		`### 会社情報`,
		"",
		bullets([
			`会社名：${c.name}`,
			`代表：${c.representative}`,
			`本社：${c.head_office}`,
			`営業所：${c.branch}`,
			`メール：${c.email}／${c.sales_email}`,
			`サイト：${c.site}`,
			`設立：${c.established}`,
			`適格請求書発行事業者登録番号：${c.invoice_registration}`,
			`問い合わせの流れ：${c.contact_flow}`,
		]),
		"",
		`### 事業内容`,
		"",
		bullets(c.business),
		"",
		`### AI が使うときの注意`,
		"",
		bullets(doc.guidance_for_ai),
		"",
		`### 取得日`,
		"",
		`このページの内容は ${doc.fetched_at}（JST）に公開サイトから取得したもの。サイトの更新は自動では反映されない。`,
	].join("\n");
}

export function renderServiceMarkdown(
	service: StudiofoodsService,
	sources: CompanySource[] = STUDIOFOODS_SERVICES_DOC.sources,
): string {
	const parts: string[] = [
		`## ${service.name}`,
		"",
		`カテゴリ：${service.category}`,
		"",
		`提供状況：${service.status}`,
		"",
		`> ${service.tagline}`,
		"",
		service.summary,
		"",
		`### 対象のお客様`,
		"",
		bullets(service.targets),
		"",
		`### サービス内容`,
		"",
		bullets(service.contents),
	];
	for (const component of service.components) {
		parts.push(
			"",
			`#### ${component.name}（${component.status}）`,
			"",
			component.summary,
			"",
			`対象：`,
			"",
			bullets(component.targets),
			"",
			`主な機能：`,
			"",
			bullets(component.features),
		);
	}
	parts.push("", `### 料金・プラン`, "", service.pricing.overview);
	for (const table of service.pricing.tables) {
		parts.push("", mdTable(table));
	}
	if (service.pricing.notes.length > 0) {
		parts.push("", `料金に関する注意：`, "", bullets(service.pricing.notes));
	}
	parts.push("", `### 導入・提供の流れ`, "", service.flow.length > 0 ? bullets(service.flow) : "未掲載");
	parts.push("", `### 提供範囲・契約条件・注意事項`, "", service.conditions.length > 0 ? bullets(service.conditions) : "未掲載");
	if (service.responsibility) {
		parts.push("", mdTable(service.responsibility));
	}
	if (service.faq.length > 0) {
		parts.push("", `### よくある質問`, "");
		for (const item of service.faq) {
			parts.push(`- **Q. ${item.q}** A. ${item.a}`);
		}
	}
	parts.push("", `### 未掲載・不明な点`, "", bullets(service.unpublished));
	if (service.related_cases.length > 0) {
		parts.push("", `### 関連する導入事例`, "", bullets(service.related_cases));
	}
	parts.push("", `### 出典`, "", ...sourceLines(sources, service.source_ids));
	for (const detail of detailDocumentsFor(service.id)) {
		parts.push("", renderDetailDocumentMarkdown(detail));
	}
	return parts.join("\n");
}

function renderDraftDocumentsMarkdown(doc: StudiofoodsServicesDoc): string[] {
	return doc.detail_documents.flatMap((detail) => [renderDetailDocumentMarkdown(detail), ""]);
}

export function renderTermsMarkdown(doc: StudiofoodsServicesDoc = STUDIOFOODS_SERVICES_DOC): string {
	const t = doc.terms;
	const p = t.privacy_policy;
	return [
		`## 利用規約・各種ポリシー`,
		"",
		`### 利用規約`,
		"",
		t.terms_of_use_status,
		"",
		`確認したこと：`,
		"",
		bullets(t.terms_of_use_checked),
		"",
		...renderDraftDocumentsMarkdown(doc),
		`### 契約条件が書かれている場所（利用規約の代わりに参照できるもの）`,
		"",
		bullets(t.where_conditions_are),
		"",
		`### 特定商取引法に基づく表記`,
		"",
		t.tokushoho_status,
		"",
		`### ${p.title}`,
		"",
		bullets([
			`URL：${p.url}（取得 ${p.fetched_at} JST）`,
			`名義：${p.issuer}`,
			`制定日：${p.enacted}`,
		]),
		"",
		...p.sections.flatMap((section) => [`#### ${section.title}`, "", section.text, ""]),
		`#### プライバシーポリシーの気になる点`,
		"",
		bullets(p.issues),
	].join("\n");
}

export function renderSourcesMarkdown(doc: StudiofoodsServicesDoc = STUDIOFOODS_SERVICES_DOC): string {
	const statusLabel: Record<CompanySource["status"], string> = {
		ok: "取得済み",
		not_found: "存在しない（404）",
		not_fetched: "未取得",
	};
	return [
		`## 出典と取得日`,
		"",
		`### サイト上の未掲載・不整合`,
		"",
		bullets(doc.site_issues),
		"",
		`### 取得したページ一覧`,
		"",
		mdTable({
			title: "出典（取得日はすべて JST）",
			headers: ["ページ", "URL", "取得日", "状態", "備考"],
			rows: doc.sources.map((source) => [
				source.title,
				source.url,
				source.fetched_at,
				statusLabel[source.status],
				source.note ?? "",
			]),
		}),
	].join("\n");
}

export function renderFreeToolsAndCasesMarkdown(doc: StudiofoodsServicesDoc = STUDIOFOODS_SERVICES_DOC): string {
	return [
		`## 関連情報（簡易ツール・導入事例）`,
		"",
		`### ${doc.free_tools.title}`,
		"",
		`${doc.free_tools.url}`,
		"",
		bullets(doc.free_tools.items),
		"",
		`### 導入事例`,
		"",
		bullets(doc.cases.map((item) => `[${item.title}](${item.url})：${item.summary}`)),
	].join("\n");
}

export function renderStudiofoodsServicesMarkdown(
	doc: StudiofoodsServicesDoc = STUDIOFOODS_SERVICES_DOC,
): string {
	return [
		`# ${doc.title}`,
		"",
		renderOverviewMarkdown(doc),
		"",
		...doc.services.flatMap((service) => [renderServiceMarkdown(service, doc.sources), ""]),
		renderFreeToolsAndCasesMarkdown(doc),
		"",
		renderTermsMarkdown(doc),
		"",
		renderSourcesMarkdown(doc),
		"",
	].join("\n");
}

function publicOrigin(): string {
	return resolveApiV1BaseUrl(getAppEnv().APP_PUBLIC_URL).replace(/\/api\/v1$/, "");
}

export function studiofoodsServicesPayload(doc: StudiofoodsServicesDoc = STUDIOFOODS_SERVICES_DOC) {
	const origin = publicOrigin();
	return {
		format: "json",
		title: doc.title,
		fetched_at: doc.fetched_at,
		timezone: "Asia/Tokyo",
		source_note: "公開サイト www.studiofoods.net / mieru.work から取得した内容。正本は src/lib/studiofoods-services-data*.ts",
		ui_url: `${origin}${STUDIOFOODS_SERVICES_UI_PATH}`,
		api_path: "/company/services",
		company: doc.company,
		overview: doc.overview,
		guidance_for_ai: doc.guidance_for_ai,
		services: doc.services,
		free_tools: doc.free_tools,
		cases: doc.cases,
		terms: { ...doc.terms, detail_documents: doc.detail_documents },
		detail_documents: doc.detail_documents,
		site_issues: doc.site_issues,
		sources: doc.sources,
		markdown: renderStudiofoodsServicesMarkdown(doc),
	};
}

export function studiofoodsServicePayload(service: StudiofoodsService, doc: StudiofoodsServicesDoc = STUDIOFOODS_SERVICES_DOC) {
	const origin = publicOrigin();
	return {
		format: "json",
		fetched_at: doc.fetched_at,
		timezone: "Asia/Tokyo",
		ui_url: `${origin}${STUDIOFOODS_SERVICES_UI_PATH}#svc-${service.id}`,
		service,
		detail_documents: detailDocumentsFor(service.id),
		sources: doc.sources.filter((source) => service.source_ids.includes(source.id)),
		markdown: renderServiceMarkdown(service, doc.sources),
	};
}

function detailSourceLine(detail: ServiceDetailDocument, suffix = ""): string {
	if (detail.source.label) {
		return `> 出典：${detail.source.label}${suffix}`;
	}
	return `> 出典：${detail.source.repo} の \`${detail.source.path}\`（${detail.source.symbol}）。取得 ${detail.source.fetched_at}（JST）${suffix ? suffix : "。"}`;
}

export function renderDetailDocumentMarkdown(detail: ServiceDetailDocument): string {
	const parts: string[] = [];
	// 重要事項説明書が無い文書（利用規約だけのもの）では、この見出しを出さない
	if (detail.matters_title) {
		parts.push(
			`### ${detail.matters_title}`,
			"",
			detailSourceLine(detail, "。本文は元ファイルがもとで、決まった項目は ai-org 上で置き換えている（下の「決まった項目」を参照）。"),
			"",
			detail.matters_lead,
		);
		for (const section of detail.matters_sections) {
			parts.push("", `#### ${section.heading}`, "");
			if (section.rows) {
				parts.push(
					[
						`| ${["項目", "内容", "備考"].join(" | ")} |`,
						"| --- | --- | --- |",
						...section.rows.map((row) => `| ${[row.item, row.content, row.note ?? ""].map(cell).join(" | ")} |`),
					].join("\n"),
				);
			}
			if (section.items) {
				parts.push(bullets(section.items.map((item) => `**${item.title}**：${item.body}`)));
			}
		}
		parts.push("");
	}
	parts.push(
		`### ${detail.terms_title}`,
		"",
		`> **${detail.status}**：${detail.status_note}`,
		"",
		detailSourceLine(detail),
		"",
		...(detail.terms_note ? [detail.terms_note, ""] : []),
		`**${detail.terms_preamble}**`,
	);
	for (const article of detail.articles) {
		parts.push("", `#### ${article.heading}`, "");
		parts.push(article.paragraphs.join("\n\n"));
		if (article.items) {
			parts.push("", bullets(article.items));
		}
		if (article.after_items) {
			parts.push("", article.after_items.join("\n\n"));
		}
		if (article.figures) {
			for (const figure of article.figures) {
				parts.push("", `- 図（${figure.alt}）：${figure.lead}`);
			}
			parts.push(`- ${detail.figure_note}`);
		}
	}
	parts.push("", detail.enacted, "", detail.publisher);
	for (const line of detail.publisher_lines ?? []) {
		parts.push("", line);
	}
	if (detail.decided.length > 0) {
		parts.push(
			"",
			`#### 決まった項目（ai-org 上で反映）`,
			"",
			bullets(detail.decided.map((d) => `${d.item}：${d.value}（${d.decided_at}。${d.note}）`)),
		);
	}
	if (detail.unresolved.length > 0) {
		parts.push(
			"",
			`#### まだ決まっていない箇所`,
			"",
			bullets(detail.unresolved.map((u) => `${u.item}：${u.placeholder}（${u.location}）`)),
		);
	}
	if (detail.review_checklist) {
		const c = detail.review_checklist;
		parts.push(
			"",
			`#### ${c.title}`,
			"",
			c.lead,
			"",
			`| ${["該当条項", "確認・決定が必要な項目", "実務上のポイント"].join(" | ")} |`,
			"| --- | --- | --- |",
			...c.rows.map((row) => `| ${[row.article, row.item, row.point].map(cell).join(" | ")} |`),
		);
	}
	parts.push("", `#### 公開サイトの記載との違い・注意`, "", bullets(detail.discrepancies));
	const markdown = parts.join("\n");
	if (detail.service_id !== "sodate") return markdown;
	// 番号付きの項が空行で分かれていると、画面では 1 項目ずつのリストになり番号がすべて 1. になる。
	// 連続する番号付きの行の間の空行を詰めて、原文の番号（1. 2. 3. …）どおりに表示する。
	return markdown.replace(/^(\d+\. [^\n]*)\n\n(?=\d+\. )/gm, "$1\n");
}

export function detailDocumentsFor(serviceId: string): ServiceDetailDocument[] {
	return STUDIOFOODS_SERVICES_DOC.detail_documents.filter((detail) => detail.service_id === serviceId);
}
