import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { MarkdownPreview } from "@/components/MarkdownPreview";
import { masterTintStyle, tintStyle } from "@/lib/colors";
import { getDb } from "@/lib/db";
import { requestHasAppSession } from "@/lib/request-session";
import type { Page, Tag } from "@/lib/types";

export const dynamic = "force-dynamic";

type DetailPage = Page & {
	category_name: string | null;
	category_color: string | null;
};

export default async function PageDetail({
	params,
}: {
	params: Promise<{ id: string }>;
}) {
	const { id } = await params;
	if (!(await requestHasAppSession())) {
		redirect(`/login?next=${encodeURIComponent(`/pages/${id}`)}`);
	}

	const db = await getDb();
	const page = await db
		.prepare(
			`SELECT p.id, p.title, p.path, p.body, p.category_id, p.sort_order,
			        p.created_at, p.updated_at,
			        c.name AS category_name, c.color AS category_color
			 FROM pages p
			 LEFT JOIN categories c ON c.id = p.category_id
			 WHERE p.id = ?`,
		)
		.bind(id)
		.first<DetailPage>();
	if (!page) notFound();

	const { results } = await db
		.prepare(
			`SELECT tg.id, tg.name, tg.color, tg.text_color, tg.created_at
			 FROM page_tags pt
			 JOIN tags tg ON tg.id = pt.tag_id
			 WHERE pt.page_id = ?
			 ORDER BY tg.name ASC`,
		)
		.bind(id)
		.all<Tag>();
	const tags = results ?? [];

	return (
		<article className="panel page-detail">
			<p className="page-detail-back">
				<Link href="/pages">← ページ一覧に戻る</Link>
			</p>
			<h2>{page.title}</h2>
			<div className="page-detail-meta">
				<span className="tag-chip" style={tintStyle(page.category_color)}>
					{page.category_name ?? "未分類"}
				</span>
				{tags.map((tag) => (
					<span key={tag.id} className="tag-chip" style={masterTintStyle(tag.color, tag.text_color)}>
						{tag.name}
					</span>
				))}
				{page.path && page.path !== `/pages/${encodeURIComponent(page.id)}` ? (
					<Link href={page.path}>対象ページを開く</Link>
				) : null}
			</div>
			<MarkdownPreview markdown={page.body} className="page-detail-markdown" supportEscapedPipes />
		</article>
	);
}
