import { AppHeader } from "@/components/AppHeader";
import { MarkdownPreview } from "@/components/MarkdownPreview";
import { resolveApiV1BaseUrl } from "@/lib/api-rules-doc";
import { getAppEnv } from "@/lib/app-env";
import {
	getStudiofoodsServicesDoc,
	renderFreeToolsAndCasesMarkdown,
	renderOverviewMarkdown,
	renderServiceMarkdown,
	renderSourcesMarkdown,
	renderTermsMarkdown,
} from "@/lib/studiofoods-services";

export const dynamic = "force-dynamic";

export const metadata = {
	title: "スタジオフーズのサービス・規約 | ai-org",
};

export default function StudiofoodsServicesPage() {
	const doc = getStudiofoodsServicesDoc();
	const base = resolveApiV1BaseUrl(getAppEnv().APP_PUBLIC_URL);

	return (
		<main className="page page-wide">
			<AppHeader
				title="スタジオフーズのサービス・規約"
				lede={`合同会社スタジオフーズのサービス内容と規約を、全 AI が参照する共有ページです。公開サイトから ${doc.fetched_at}（日本時間）に取得しました。サイトに無いことは「未掲載」と書いています。HAJIMERU の利用規約（確定版・制定日 2026年10月1日）と重要事項説明書は社内資料をもとに、SODATE の利用規約（確定待ち・末尾の所在地のみ未記入）はチャットで提供された修正版をもとに載せています。どちらも公開サイトにはまだ掲載されていません。`}
			/>

			<section className="panel">
				<h2>ボットから取得する</h2>
				<p style={{ margin: "0 0 0.75rem", fontSize: "0.9rem" }}>
					<code>X-API-Key</code>（<code>reader</code> 以上）で{" "}
					<code>GET {base}/company/services</code>（JSON。本文は <code>markdown</code> 項目にも入っています）。
					Markdown だけ欲しいときは <code>Accept: text/markdown</code> または <code>?format=markdown</code>。
					1 サービスだけなら <code>GET {base}/company/services/{"{id}"}</code>（id は{" "}
					{doc.services.map((service, index) => (
						<span key={service.id}>
							{index > 0 ? "・" : ""}
							<code>{service.id}</code>
						</span>
					))}
					）。
				</p>
				<nav aria-label="このページの目次">
					<ul style={{ margin: 0, paddingLeft: "1.25rem", fontSize: "0.9rem" }}>
						<li>
							<a href="#overview">概要・会社情報</a>
						</li>
						{doc.services.map((service) => (
							<li key={service.id}>
								<a href={`#svc-${service.id}`}>{service.name}</a>
							</li>
						))}
						<li>
							<a href="#related">関連情報（簡易ツール・導入事例）</a>
						</li>
						<li>
							<a href="#terms">利用規約・プライバシーポリシー</a>
						</li>
						<li>
							<a href="#sources">出典・未掲載の点</a>
						</li>
					</ul>
				</nav>
			</section>

			<section className="panel" id="overview">
				<MarkdownPreview markdown={renderOverviewMarkdown(doc)} />
			</section>

			{doc.services.map((service) => (
				<section className="panel" id={`svc-${service.id}`} key={service.id}>
					<MarkdownPreview markdown={renderServiceMarkdown(service, doc.sources)} />
				</section>
			))}

			<section className="panel" id="related">
				<MarkdownPreview markdown={renderFreeToolsAndCasesMarkdown(doc)} />
			</section>

			<section className="panel" id="terms">
				<MarkdownPreview markdown={renderTermsMarkdown(doc)} />
			</section>

			<section className="panel" id="sources">
				<MarkdownPreview markdown={renderSourcesMarkdown(doc)} />
			</section>
		</main>
	);
}
