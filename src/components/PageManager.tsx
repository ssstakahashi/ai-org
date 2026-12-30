import Link from "next/link";
import { createPage, deletePage, updatePage } from "@/app/actions";
import { masterTintStyle, tintStyle } from "@/lib/colors";
import type { Category, PageWithCategory, Tag } from "@/lib/types";

type Props = {
	pages: PageWithCategory[];
	categories: Category[];
	tags: Tag[];
};

function PageTagFields({
	page,
	tags,
}: {
	page?: PageWithCategory;
	tags: Tag[];
}) {
	const selectedTagIds = new Set(page?.tags.map((tag) => tag.id) ?? []);

	return (
		<fieldset className="tag-fieldset">
			<legend>タグ</legend>
			{tags.length > 0 ? (
				<div className="tag-options">
					{tags.map((tag) => (
						<label key={tag.id} className="tag-option" style={masterTintStyle(tag.color, tag.text_color)}>
							<input
								type="checkbox"
								name="tag_ids"
								value={tag.id}
								defaultChecked={selectedTagIds.has(tag.id)}
							/>
							<span>{tag.name}</span>
						</label>
					))}
				</div>
			) : (
				<p className="field-hint">まだタグがありません。タグタブで追加するか、下の欄で新規作成できます。</p>
			)}
			<label className="new-tag-field">
				<span>新規タグ（カンマ区切りで追加）</span>
				<input name="new_tags" placeholder="例: ナビ, マスタ" />
			</label>
		</fieldset>
	);
}

function PageCategoryField({
	page,
	categories,
}: {
	page?: PageWithCategory;
	categories: Category[];
}) {
	const selectedCategoryId = page?.category_id ?? "";

	return (
		<div className="choice-field full">
			<span>カテゴリ</span>
			<div className="choice-options" role="radiogroup" aria-label="カテゴリ">
				<label className="choice-option">
					<input
						type="radio"
						name="category_id"
						value=""
						defaultChecked={!selectedCategoryId}
					/>
					<span>未分類</span>
				</label>
				{categories.map((category) => (
					<label
						key={category.id}
						className="choice-option"
						style={tintStyle(category.color)}
					>
						<input
							type="radio"
							name="category_id"
							value={category.id}
							defaultChecked={category.id === selectedCategoryId}
						/>
						<span>{category.name}</span>
					</label>
				))}
			</div>
		</div>
	);
}

function PageLinks({ pages }: { pages: PageWithCategory[] }) {
	if (pages.length === 0) return <span className="muted">—</span>;
	return (
		<span className="pages-table-links">
			{pages.map((page) =>
				page.path ? (
					<Link key={page.id} href={page.path}>
						{page.title}
					</Link>
				) : (
					<span key={page.id}>{page.title}</span>
				),
			)}
		</span>
	);
}

const PAGE_BODY_PREVIEW_LENGTH = 120;

function PageBodyPreview({ page }: { page: PageWithCategory }) {
	const detailPath = `/pages/${encodeURIComponent(page.id)}`;
	const isLong = Array.from(page.body).length > PAGE_BODY_PREVIEW_LENGTH;
	if (!isLong && page.path !== detailPath) return <>{page.body}</>;

	const paragraphs = page.body.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
	const beginning = paragraphs.find((line) => !line.startsWith("#")) ?? page.body;
	const preview = Array.from(isLong ? beginning : page.body);
	return (
		<>
			{preview.slice(0, PAGE_BODY_PREVIEW_LENGTH).join("")}
			{isLong ? "…" : null}
			<div className="pages-detail-link">
				<Link href={detailPath}>詳細を見る</Link>
			</div>
		</>
	);
}

function uniqueTags(pages: PageWithCategory[]): Tag[] {
	const map = new Map<string, Tag>();
	for (const page of pages) {
		for (const tag of page.tags) map.set(tag.id, tag);
	}
	return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "ja"));
}

function TagChips({ tags }: { tags: Tag[] }) {
	if (tags.length === 0) return <span className="muted">—</span>;
	return (
		<span className="pages-table-chips">
			{tags.map((tag) => (
				<span key={tag.id} className="tag-chip" style={masterTintStyle(tag.color, tag.text_color)}>
					{tag.name}
				</span>
			))}
		</span>
	);
}

function CategoryTable({
	pages,
	categories,
}: {
	pages: PageWithCategory[];
	categories: Category[];
}) {
	const rows = categories.map((category) => ({
		key: category.id,
		name: category.name,
		color: category.color,
		pages: pages.filter((page) => page.category_id === category.id),
	}));
	const uncategorized = pages.filter((page) => !page.category_id);

	return (
		<section className="panel">
			<h2>カテゴリ（{categories.length}）</h2>
			<div className="x-schedule-scroll">
				<table className="x-schedule-table pages-master-table">
					<thead>
						<tr>
							<th>カテゴリ</th>
							<th className="num">ページ数</th>
							<th>ページ</th>
							<th>使われているタグ</th>
						</tr>
					</thead>
					<tbody>
						{rows.map((row) => (
							<tr key={row.key}>
								<td>
									<span className="tag-chip" style={tintStyle(row.color)}>
										{row.name}
									</span>
								</td>
								<td className="num">{row.pages.length}</td>
								<td>
									<PageLinks pages={row.pages} />
								</td>
								<td>
									<TagChips tags={uniqueTags(row.pages)} />
								</td>
							</tr>
						))}
						{uncategorized.length > 0 ? (
							<tr>
								<td>
									<span className="tag-chip">未分類</span>
								</td>
								<td className="num">{uncategorized.length}</td>
								<td>
									<PageLinks pages={uncategorized} />
								</td>
								<td>
									<TagChips tags={uniqueTags(uncategorized)} />
								</td>
							</tr>
						) : null}
					</tbody>
				</table>
			</div>
			<p className="field-hint">
				カテゴリの追加・名前や色の変更は<Link href="/pages/categories">カテゴリタブ</Link>で行えます。
			</p>
		</section>
	);
}

function UsedTagTable({ pages, tags }: { pages: PageWithCategory[]; tags: Tag[] }) {
	const rows = tags
		.map((tag) => ({
			tag,
			pages: pages.filter((page) => page.tags.some((item) => item.id === tag.id)),
		}))
		.filter((row) => row.pages.length > 0);
	const unusedCount = tags.length - rows.length;

	return (
		<section className="panel">
			<h2>ページで使われているタグ（{rows.length}）</h2>
			{rows.length === 0 ? (
				<p className="empty">ページに付いているタグはありません。</p>
			) : (
				<div className="x-schedule-scroll">
					<table className="x-schedule-table pages-master-table">
						<thead>
							<tr>
								<th>タグ</th>
								<th className="num">ページ数</th>
								<th>カテゴリ</th>
								<th>ページ</th>
							</tr>
						</thead>
						<tbody>
							{rows.map(({ tag, pages: taggedPages }) => {
								const categoryNames = [
									...new Set(taggedPages.map((page) => page.category_name ?? "未分類")),
								];
								return (
									<tr key={tag.id} id={`tag-${tag.id}`}>
										<td>
											<span className="tag-chip" style={masterTintStyle(tag.color, tag.text_color)}>
												{tag.name}
											</span>
										</td>
										<td className="num">{taggedPages.length}</td>
										<td>{categoryNames.join("、")}</td>
										<td>
											<PageLinks pages={taggedPages} />
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				</div>
			)}
			<p className="field-hint">
				タグの追加・編集・削除は<Link href="/pages/tags">タグタブ</Link>で行えます
				{unusedCount > 0 ? `（ページに付いていないタグがほかに ${unusedCount} 件あります）` : ""}。
			</p>
		</section>
	);
}

function PageListTable({ pages }: { pages: PageWithCategory[] }) {
	return (
		<section className="panel">
			<h2>ページ一覧（{pages.length}）</h2>
			{pages.length === 0 ? (
				<p className="empty">ページがありません。下のフォームから追加してください。</p>
			) : (
				<div className="x-schedule-scroll">
					<table className="x-schedule-table pages-master-table">
						<thead>
							<tr>
								<th>ページ</th>
								<th>パス</th>
								<th>カテゴリ</th>
								<th>タグ</th>
								<th>説明</th>
							</tr>
						</thead>
						<tbody>
							{pages.map((page) => (
								<tr key={page.id}>
									<td>
										{page.path ? <Link href={page.path}>{page.title}</Link> : page.title}
									</td>
									<td>
										{page.path ? (
											<Link href={page.path} className="page-card-path">
												{page.path}
											</Link>
										) : (
											<span className="muted">パス未設定</span>
										)}
									</td>
									<td>
										{page.category_name ? (
											<span className="tag-chip" style={tintStyle(page.category_color)}>
												{page.category_name}
											</span>
										) : (
											<span className="muted">未分類</span>
										)}
									</td>
									<td>
										<TagChips tags={page.tags} />
									</td>
									<td className="pages-table-body"><PageBodyPreview page={page} /></td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</section>
	);
}

export function PageManager({ pages, categories, tags }: Props) {
	return (
		<>
			<CategoryTable pages={pages} categories={categories} />
			<UsedTagTable pages={pages} tags={tags} />
			<PageListTable pages={pages} />

			<section className="panel">
				<h2>新規ページ</h2>
				<form action={createPage} className="task-form page-form">
					<div className="field-grid">
						<label className="full">
							<span>タイトル</span>
							<input name="title" required placeholder="例: 業務台帳" />
						</label>
						<label className="full">
							<span>パス</span>
							<input name="path" placeholder="例: /apps" />
						</label>
						<label className="full">
							<span>説明</span>
							<textarea name="body" rows={2} placeholder="ページの概要" />
						</label>
						<PageCategoryField categories={categories} />
						<PageTagFields tags={tags} />
					</div>
					<button type="submit" className="primary">
						追加
					</button>
				</form>
			</section>

			<section className="panel">
				<h2>編集</h2>
				{pages.length === 0 ? (
					<p className="empty">編集対象のページがありません。</p>
				) : (
					<ul className="master-list">
						{pages.map((page) => (
							<li key={page.id} className="master-item">
								<form action={updatePage} className="master-edit-form page-edit-form">
									<input type="hidden" name="id" value={page.id} />
									<label>
										<span>タイトル</span>
										<input name="title" required defaultValue={page.title} />
									</label>
									<label>
										<span>パス</span>
										<input name="path" defaultValue={page.path} />
									</label>
									<label className="full">
										<span>説明</span>
										<textarea name="body" rows={2} defaultValue={page.body} />
									</label>
									<label className="sort-field">
										<span>並び</span>
										<input
											name="sort_order"
											type="number"
											defaultValue={page.sort_order}
										/>
									</label>
									<PageCategoryField page={page} categories={categories} />
									<PageTagFields page={page} tags={tags} />
									<button type="submit">保存</button>
								</form>
								<form action={deletePage}>
									<input type="hidden" name="id" value={page.id} />
									<button type="submit" className="ghost">
										削除
									</button>
								</form>
							</li>
						))}
					</ul>
				)}
			</section>
		</>
	);
}
