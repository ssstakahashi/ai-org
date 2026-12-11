import Link from "next/link";
import { AppHeader } from "@/components/AppHeader";
import { MarkdownPreview } from "@/components/MarkdownPreview";
import { StudiofoodsServicesHashRedirect } from "@/components/StudiofoodsServicesHashRedirect";
import { resolveApiV1BaseUrl } from "@/lib/api-rules-doc";
import { getAppEnv } from "@/lib/app-env";
import {
	detailDocumentsFor,
	getStudiofoodsServicesDoc,
	renderFreeToolsAndCasesMarkdown,
	renderOverviewMarkdown,
	renderServiceMarkdown,
	renderSourcesMarkdown,
	renderTermsMarkdown,
} from "@/lib/studiofoods-services";
import { splitServiceMarkdown, type ServiceView } from "@/lib/studiofoods-services-tabs";

export const dynamic = "force-dynamic";

export const metadata = {
	title: "スタジオフーズのサービス・規約 | ai-org",
};

const COMMON_TAB = "common";

const COMMON_SECTIONS = [
	{ id: "overview", label: "概要・会社情報" },
	{ id: "api", label: "ボットから取得する" },
	{ id: "related", label: "関連情報（簡易ツール・導入事例）" },
	{ id: "terms", label: "利用規約・プライバシーポリシー" },
	{ id: "sources", label: "出典・未掲載の点" },
] as const;

const SERVICE_TAB_LABELS: Record<string, string> = {
	mieru: "MIERU",
	sodate: "SODATE",
	hajimeru: "HAJIMERU",
	dx: "システム開発/DX支援",
	accounting: "経理受託",
};

function firstParam(value: string | string[] | undefined): string | undefined {
	return Array.isArray(value) ? value[0] : value;
}

function TabLink({ href, active, label }: { href: string; active: boolean; label: string }) {
	return (
		<Link href={href} role="tab" aria-selected={active} className={active ? "view-tab active" : "view-tab"}>
			{label}
		</Link>
	);
}

export default async function StudiofoodsServicesPage({
	searchParams,
}: {
	searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
	const params = await searchParams;
	const doc = getStudiofoodsServicesDoc();
	const base = resolveApiV1BaseUrl(getAppEnv().APP_PUBLIC_URL);

	const serviceIds = doc.services.map((service) => service.id);
	const requestedTab = firstParam(params.tab);
	const tab =
		requestedTab && (serviceIds.includes(requestedTab) || requestedTab === COMMON_TAB)
			? requestedTab
			: (serviceIds[0] ?? COMMON_TAB);

	const hashToQuery: Record<string, string> = {
		overview: `tab=${COMMON_TAB}&section=overview`,
		related: `tab=${COMMON_TAB}&section=related`,
		terms: `tab=${COMMON_TAB}&section=terms`,
		sources: `tab=${COMMON_TAB}&section=sources`,
		...Object.fromEntries(serviceIds.map((id) => [`svc-${id}`, `tab=${id}`])),
	};

	const service = doc.services.find((item) => item.id === tab);
	let views: ServiceView[] = [];
	let view = "overview";
	if (service) {
		views = splitServiceMarkdown(renderServiceMarkdown(service, doc.sources), detailDocumentsFor(service.id));
		const requestedView = firstParam(params.view);
		if (requestedView && views.some((item) => item.id === requestedView)) view = requestedView;
	}
	const currentView = views.find((item) => item.id === view) ?? views[0];

	const requestedSection = firstParam(params.section);
	const section = COMMON_SECTIONS.some((item) => item.id === requestedSection) ? requestedSection : "overview";

	return (
		<main className="page page-wide">
			<StudiofoodsServicesHashRedirect hashToQuery={hashToQuery} />
			<AppHeader
				title="スタジオフーズのサービス・規約"
				lede={`合同会社スタジオフーズのサービス内容と規約を、全 AI が参照する共有ページです。公開サイトから ${doc.fetched_at}（日本時間）に取得しました。会社情報や共通の注意事項は「共通・注意事項」タブにあります。`}
			/>

			<div className="view-tabs apps-tabs" role="tablist" aria-label="サービスの切り替え">
				{doc.services.map((item) => (
					<TabLink
						key={item.id}
						href={`/studiofoods-services?tab=${item.id}`}
						active={tab === item.id}
						label={SERVICE_TAB_LABELS[item.id] ?? item.name}
					/>
				))}
				<TabLink href={`/studiofoods-services?tab=${COMMON_TAB}`} active={tab === COMMON_TAB} label="共通・注意事項" />
			</div>

			{service && currentView ? (
				<>
					{views.length > 1 ? (
						<div className="view-tabs apps-tabs" role="tablist" aria-label={`${service.name} の表示切り替え`}>
							{views.map((item) => (
								<TabLink
									key={item.id}
									href={`/studiofoods-services?tab=${service.id}&view=${item.id}`}
									active={item.id === currentView.id}
									label={item.label}
								/>
							))}
						</div>
					) : null}
					<section className="panel" id={`svc-${service.id}`}>
						<MarkdownPreview markdown={currentView.markdown} />
					</section>
				</>
			) : (
				<>
					<div className="view-tabs apps-tabs" role="tablist" aria-label="共通・注意事項の表示切り替え">
						{COMMON_SECTIONS.map((item) => (
							<TabLink
								key={item.id}
								href={`/studiofoods-services?tab=${COMMON_TAB}&section=${item.id}`}
								active={item.id === section}
								label={item.label}
							/>
						))}
					</div>

					{section === "overview" ? (
						<section className="panel" id="overview">
							<MarkdownPreview markdown={renderOverviewMarkdown(doc)} />
						</section>
					) : null}

					{section === "api" ? (
						<section className="panel">
							<h2>ボットから取得する</h2>
							<p style={{ margin: "0 0 0.75rem", fontSize: "0.9rem" }}>
								<code>X-API-Key</code>（<code>reader</code> 以上）で{" "}
								<code>GET {base}/company/services</code>（JSON。本文は <code>markdown</code> 項目にも入っています）。
								Markdown だけ欲しいときは <code>Accept: text/markdown</code> または <code>?format=markdown</code>。
								1 サービスだけなら <code>GET {base}/company/services/{"{id}"}</code>（id は{" "}
								{doc.services.map((item, index) => (
									<span key={item.id}>
										{index > 0 ? "・" : ""}
										<code>{item.id}</code>
									</span>
								))}
								）。
							</p>
						</section>
					) : null}

					{section === "related" ? (
						<section className="panel" id="related">
							<MarkdownPreview markdown={renderFreeToolsAndCasesMarkdown(doc)} />
						</section>
					) : null}

					{section === "terms" ? (
						<section className="panel" id="terms">
							<MarkdownPreview markdown={renderTermsMarkdown(doc)} />
						</section>
					) : null}

					{section === "sources" ? (
						<section className="panel" id="sources">
							<MarkdownPreview markdown={renderSourcesMarkdown(doc)} />
						</section>
					) : null}
				</>
			)}
		</main>
	);
}
