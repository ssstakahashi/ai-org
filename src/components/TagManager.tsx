import Link from "next/link";
import { createTag, deleteTag, updateTag } from "@/app/actions";
import { TagTableFilter } from "@/components/TagTableFilter";
import { colorInputValue, masterTintStyle } from "@/lib/colors";
import type { PageWithCategory, Tag } from "@/lib/types";

type Props = {
	tags: Tag[];
	pages: PageWithCategory[];
};

function TagColorFields({
	bgDefault = "",
	textDefault = "",
	formId,
}: {
	bgDefault?: string;
	textDefault?: string;
	formId?: string;
}) {
	return (
		<div className="app-master-color-fields">
			<label className="color-field">
				<span className="color-field-label">背景</span>
				<input
					type="color"
					name="color"
					form={formId}
					defaultValue={colorInputValue(bgDefault)}
				/>
			</label>
			<label className="color-field">
				<span className="color-field-label">文字</span>
				<input
					type="color"
					name="text_color"
					form={formId}
					defaultValue={colorInputValue(textDefault || bgDefault)}
				/>
			</label>
		</div>
	);
}

export function TagManager({ tags, pages }: Props) {
	return (
		<section className="panel">
			<h2>タグ（{tags.length}）</h2>
			<form action={createTag} className="inline-add-form">
				<input name="name" required placeholder="新しいタグ名" />
				<TagColorFields />
				<button type="submit" className="primary">
					追加
				</button>
			</form>
			{tags.length === 0 ? (
				<p className="empty">タグがありません。</p>
			) : (
				<>
					<TagTableFilter targetId="pages-tag-table" total={tags.length} />
					<div className="x-schedule-scroll">
						<table id="pages-tag-table" className="x-schedule-table pages-master-table pages-tag-table">
							<thead>
								<tr>
									<th>タグ名</th>
									<th>色（背景・文字）</th>
									<th>表示</th>
									<th className="num">ページ数</th>
									<th>カテゴリ</th>
									<th>ページ</th>
									<th>操作</th>
								</tr>
							</thead>
							<tbody>
								{tags.map((tag) => {
									const formId = `tag-form-${tag.id}`;
									const taggedPages = pages.filter((page) =>
										page.tags.some((item) => item.id === tag.id),
									);
									const categoryNames = [
										...new Set(taggedPages.map((page) => page.category_name ?? "未分類")),
									];
									return (
										<tr key={tag.id} data-name={tag.name.toLowerCase()}>
											<td>
												<form id={formId} action={updateTag}>
													<input type="hidden" name="id" value={tag.id} />
												</form>
												<input
													name="name"
													form={formId}
													required
													defaultValue={tag.name}
													aria-label="名前"
													className="pages-tag-name-input"
												/>
											</td>
											<td>
												<TagColorFields
													bgDefault={tag.color}
													textDefault={tag.text_color}
													formId={formId}
												/>
											</td>
											<td>
												<span className="tag-chip" style={masterTintStyle(tag.color, tag.text_color)}>
													{tag.name}
												</span>
											</td>
											<td className="num">{taggedPages.length}</td>
											<td>{categoryNames.length > 0 ? categoryNames.join("、") : <span className="muted">—</span>}</td>
											<td>
												{taggedPages.length === 0 ? (
													<span className="muted">—</span>
												) : (
													<span className="pages-table-links">
														{taggedPages.map((page) => (
															<Link key={page.id} href={page.path || "/pages"}>
																{page.title}
															</Link>
														))}
													</span>
												)}
											</td>
											<td>
												<div className="task-actions pages-tag-actions">
													<button type="submit" form={formId}>
														保存
													</button>
													<form action={deleteTag}>
														<input type="hidden" name="id" value={tag.id} />
														<button type="submit" className="ghost">
															削除
														</button>
													</form>
												</div>
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				</>
			)}
		</section>
	);
}
