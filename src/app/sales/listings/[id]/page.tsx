import Link from "next/link";
import { notFound } from "next/navigation";
import { AppHeader } from "@/components/AppHeader";
import { SalesSubNav } from "@/components/SalesSubNav";
import { getSalesListingDetail, listListingRevisions } from "@/lib/sales-listings-service";
import { BlogRuleError } from "@/lib/blog-post-rules";
import { jstIsoWeek } from "@/lib/sales-market-types";
import {
	decideRevisionAction,
	proposeHumanRevisionAction,
	recordPublicationAction,
	upsertPerformanceAction,
} from "@/app/sales/actions";

export const dynamic = "force-dynamic";

export default async function SalesListingDetailPage({
	params,
}: {
	params: Promise<{ id: string }>;
}) {
	const { id } = await params;
	const decoded = decodeURIComponent(id);

	let detail: Awaited<ReturnType<typeof getSalesListingDetail>>;
	try {
		detail = await getSalesListingDetail(decoded);
	} catch (err) {
		if (err instanceof BlogRuleError && err.httpStatus === 404) notFound();
		throw err;
	}

	const history = await listListingRevisions(
		decoded,
		new URL("https://localhost/api/v1/sales/listings"),
		{ limit: 50, updatedSince: null, cursor: null },
	);
	const acceptedRevs = history.revisions.filter((r) => r.status === "accepted");
	const { listing, current, published, pending_revisions, publications, performance } = detail;
	const currentWeek = jstIsoWeek();

	return (
		<main className="page page-wide">
			<AppHeader
				title={`出品詳細: ${listing.id}`}
				lede={`${listing.platform} / ${listing.listing_type} / 状態: ${listing.status} / 現行 v${listing.version} / 同期: ${listing.publish_sync}`}
			/>
			<SalesSubNav current="listing" />

			{listing.publish_sync === "drift_detected" && (
				<section className="panel" style={{ marginBottom: "1rem", background: "#ffebee", borderColor: "#e57373" }}>
					<h2 style={{ marginTop: 0, color: "#b71c1c" }}>公開内容との食い違いを検出（drift_detected）</h2>
					<pre style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: "0.85rem" }}>
						{JSON.stringify(listing.drift_detail, null, 2)}
					</pre>
				</section>
			)}

			<section className="panel" style={{ marginBottom: "1.25rem" }}>
				<h2 style={{ marginTop: 0 }}>現行版（v{listing.version} / {current?.id ?? "—"}）</h2>
				{listing.url && (
					<p style={{ marginTop: 0 }}>
						公開URL: <a href={listing.url} target="_blank" rel="noreferrer">{listing.url}</a>
						{published ? `（公開済版: ${published.id}）` : "（未公開記録）"}
					</p>
				)}
				{current ? (
					<div style={{ display: "grid", gap: "0.4rem", fontSize: "0.92rem" }}>
						<div><strong>タイトル:</strong> {current.content.title}</div>
						<div><strong>価格:</strong> ¥{current.content.price_yen.toLocaleString()}</div>
						<div><strong>カテゴリ:</strong> {current.content.category ?? "—"}</div>
						<div><strong>タグ:</strong> {(current.content.tags ?? []).join(", ") || "—"}</div>
						<div>
							<strong>説明文:</strong>
							<div style={{ whiteSpace: "pre-wrap", marginTop: "0.2rem", padding: "0.5rem", background: "var(--surface-2, #f8fafc)", borderRadius: "4px" }}>
								{current.content.description || "—"}
							</div>
						</div>
						<div>
							<strong>本文・構成（Markdown）:</strong>
							<div style={{ whiteSpace: "pre-wrap", marginTop: "0.2rem", padding: "0.5rem", background: "var(--surface-2, #f8fafc)", borderRadius: "4px" }}>
								{current.content.body || "—"}
							</div>
						</div>
					</div>
				) : (
					<p style={{ color: "var(--muted)" }}>現行版がありません。</p>
				)}
			</section>

			<section className="panel" style={{ marginBottom: "1.25rem" }}>
				<h2 style={{ marginTop: 0 }}>未審査の改訂案（{pending_revisions.length} 件）</h2>
				{pending_revisions.length === 0 ? (
					<p style={{ color: "var(--muted)" }}>審査待ちの改訂案はありません。</p>
				) : (
					<div style={{ display: "grid", gap: "1rem" }}>
						{pending_revisions.map((rev) => (
							<div
								key={rev.id}
								style={{
									border: "1px solid var(--line)",
									borderRadius: "6px",
									padding: "0.85rem",
									background: rev.stale ? "#fff8e1" : undefined,
								}}
							>
								<div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.5rem" }}>
									<div>
										<strong>#{rev.revision_no}</strong> ({rev.id}) — 提案者: <strong>{rev.author_agent}</strong> / base v{rev.base_version}
										{rev.stale && (
											<span style={{ marginLeft: "0.5rem", padding: "0.1rem 0.45rem", background: "#ffecb3", color: "#e65100", borderRadius: "4px", fontSize: "0.8rem", fontWeight: 700 }}>
												要再確認（stale）
											</span>
										)}
									</div>
									<div style={{ fontSize: "0.82rem", color: "var(--muted)" }}>
										変更項目: {(rev.changed_fields ?? []).join(", ")}
									</div>
								</div>

								{rev.rationale && (
									<p style={{ margin: "0 0 0.6rem", fontSize: "0.9rem" }}>
										<strong>提案理由:</strong> {rev.rationale}
									</p>
								)}

								<div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem", fontSize: "0.86rem" }}>
									<div style={{ padding: "0.5rem", background: "var(--surface-2, #f8fafc)", borderRadius: "4px" }}>
										<div style={{ fontWeight: 700, marginBottom: "0.3rem" }}>現行版（v{listing.version}）</div>
										<div>タイトル: {current?.content.title}</div>
										<div>価格: ¥{current?.content.price_yen.toLocaleString()}</div>
										<div>タグ: {(current?.content.tags ?? []).join(", ")}</div>
										<div style={{ whiteSpace: "pre-wrap", marginTop: "0.3rem" }}>{current?.content.description}</div>
									</div>
									<div style={{ padding: "0.5rem", background: "#eef6ff", borderRadius: "4px" }}>
										<div style={{ fontWeight: 700, marginBottom: "0.3rem" }}>提案版（#{rev.revision_no} / {rev.author_agent}）</div>
										<div>タイトル: {rev.content.title}</div>
										<div>価格: ¥{rev.content.price_yen.toLocaleString()}</div>
										<div>タグ: {(rev.content.tags ?? []).join(", ")}</div>
										<div style={{ whiteSpace: "pre-wrap", marginTop: "0.3rem" }}>{rev.content.description}</div>
									</div>
								</div>

								<div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: "0.75rem" }}>
									<form action={decideRevisionAction} style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
										<input type="hidden" name="listing_id" value={listing.id} />
										<input type="hidden" name="revision_id" value={rev.id} />
										<input type="hidden" name="decision" value="accepted" />
										<input type="hidden" name="expected_version" value={String(listing.version)} />
										<input name="comment" placeholder="採用コメント（任意）" />
										<button type="submit" className="button" disabled={rev.stale}>
											採用する
										</button>
									</form>
									<form action={decideRevisionAction} style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
										<input type="hidden" name="listing_id" value={listing.id} />
										<input type="hidden" name="revision_id" value={rev.id} />
										<input type="hidden" name="decision" value="rejected" />
										<input name="comment" placeholder="却下理由" />
										<button type="submit" className="button button-ghost">
											却下する
										</button>
									</form>
								</div>
							</div>
						))}
					</div>
				)}
			</section>

			<section className="panel" style={{ marginBottom: "1.25rem" }}>
				<h2 style={{ marginTop: 0 }}>操作（高橋用）</h2>
				<details style={{ marginBottom: "0.75rem" }}>
					<summary style={{ cursor: "pointer", fontWeight: 600 }}>手動で改訂案を作成する（human）</summary>
					<form action={proposeHumanRevisionAction} style={{ display: "grid", gap: "0.5rem", marginTop: "0.75rem", maxWidth: "680px" }}>
						<input type="hidden" name="listing_id" value={listing.id} />
						<input type="hidden" name="base_version" value={String(listing.version)} />
						<input name="title" defaultValue={current?.content.title ?? ""} required placeholder="タイトル" />
						<input name="price_yen" type="number" min={0} defaultValue={current?.content.price_yen ?? 0} placeholder="価格（税込円）" />
						<input name="tags" defaultValue={(current?.content.tags ?? []).join(", ")} placeholder="タグ（カンマ区切り）" />
						<input name="category" defaultValue={current?.content.category ?? ""} placeholder="カテゴリ" />
						<textarea name="description" rows={3} defaultValue={current?.content.description ?? ""} placeholder="説明文" />
						<textarea name="body" rows={4} defaultValue={current?.content.body ?? ""} placeholder="本文（Markdown）" />
						<input name="rationale" placeholder="変更理由" />
						<button type="submit" className="button">改訂案を提出</button>
					</form>
				</details>

				<details style={{ marginBottom: "0.75rem" }}>
					<summary style={{ cursor: "pointer", fontWeight: 600 }}>外部サイトへの公開・更新を記録する</summary>
					<form action={recordPublicationAction} style={{ display: "grid", gap: "0.5rem", marginTop: "0.75rem", maxWidth: "560px" }}>
						<input type="hidden" name="listing_id" value={listing.id} />
						<select name="revision_id" defaultValue={listing.current_revision_id ?? ""}>
							{acceptedRevs.map((r) => (
								<option key={r.id} value={r.id}>
									#{r.revision_no} ({r.id}) v{r.accepted_version ?? "-"}: {r.content.title.slice(0, 40)}
								</option>
							))}
						</select>
						<select name="action" defaultValue={listing.status === "published" ? "update" : "publish"}>
							<option value="publish">publish（新規公開）</option>
							<option value="update">update（内容更新）</option>
							<option value="unpublish">unpublish（非公開化）</option>
						</select>
						<input name="external_id" defaultValue={listing.external_id ?? ""} placeholder="外部ID" />
						<input name="url" defaultValue={listing.url ?? ""} placeholder="公開URL" />
						<input name="note" placeholder="メモ（任意）" />
						<button type="submit" className="button">公開記録を保存</button>
					</form>
				</details>

				<details>
					<summary style={{ cursor: "pointer", fontWeight: 600 }}>週次実売上を登録する（手入力）</summary>
					<form action={upsertPerformanceAction} style={{ display: "grid", gap: "0.5rem", marginTop: "0.75rem", maxWidth: "480px" }}>
						<input type="hidden" name="listing_id" value={listing.id} />
						<input name="week" defaultValue={currentWeek} required placeholder="YYYY-Www" />
						<input name="orders" type="number" min={0} placeholder="注文数" />
						<input name="gross_yen" type="number" min={0} placeholder="売上（税込円）" />
						<input name="fee_yen" type="number" min={0} placeholder="手数料（円）" />
						<input name="views" type="number" min={0} placeholder="閲覧数（任意）" />
						<input name="note" placeholder="メモ" />
						<button type="submit" className="button">実売上を保存</button>
					</form>
				</details>
			</section>

			<section className="panel" style={{ marginBottom: "1.25rem" }}>
				<h2 style={{ marginTop: 0 }}>週次実売上履歴（{performance.length} 件）</h2>
				{performance.length === 0 ? (
					<p style={{ color: "var(--muted)" }}>まだ実売上の記録はありません。</p>
				) : (
					<table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.88rem" }}>
						<thead>
							<tr style={{ borderBottom: "1px solid var(--line)", textAlign: "left" }}>
								<th style={{ padding: "0.4rem" }}>週</th>
								<th style={{ padding: "0.4rem" }}>注文数</th>
								<th style={{ padding: "0.4rem" }}>売上</th>
								<th style={{ padding: "0.4rem" }}>手数料</th>
								<th style={{ padding: "0.4rem" }}>閲覧</th>
								<th style={{ padding: "0.4rem" }}>メモ</th>
							</tr>
						</thead>
						<tbody>
							{performance.map((p) => (
								<tr key={p.id} style={{ borderBottom: "1px solid var(--line)" }}>
									<td style={{ padding: "0.4rem" }}>{p.week}</td>
									<td style={{ padding: "0.4rem" }}>{p.orders ?? "—"}</td>
									<td style={{ padding: "0.4rem" }}>{p.gross_yen !== null ? `¥${p.gross_yen.toLocaleString()}` : "—"}</td>
									<td style={{ padding: "0.4rem" }}>{p.fee_yen !== null ? `¥${p.fee_yen.toLocaleString()}` : "—"}</td>
									<td style={{ padding: "0.4rem" }}>{p.views ?? "—"}</td>
									<td style={{ padding: "0.4rem" }}>{p.note || "—"}</td>
								</tr>
							))}
						</tbody>
					</table>
				)}
			</section>

			<section className="panel">
				<h2 style={{ marginTop: 0 }}>改訂履歴（{history.total} 件） / 公開記録（{publications.length} 件）</h2>
				<div style={{ overflowX: "auto" }}>
					<table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.86rem" }}>
						<thead>
							<tr style={{ borderBottom: "1px solid var(--line)", textAlign: "left" }}>
								<th style={{ padding: "0.4rem" }}>#</th>
								<th style={{ padding: "0.4rem" }}>ID</th>
								<th style={{ padding: "0.4rem" }}>作者</th>
								<th style={{ padding: "0.4rem" }}>状態</th>
								<th style={{ padding: "0.4rem" }}>base→acc</th>
								<th style={{ padding: "0.4rem" }}>タイトル</th>
								<th style={{ padding: "0.4rem" }}>価格</th>
							</tr>
						</thead>
						<tbody>
							{history.revisions.map((r) => (
								<tr key={r.id} style={{ borderBottom: "1px solid var(--line)" }}>
									<td style={{ padding: "0.4rem" }}>{r.revision_no}</td>
									<td style={{ padding: "0.4rem", fontFamily: "monospace" }}>{r.id}</td>
									<td style={{ padding: "0.4rem" }}>{r.author_agent}</td>
									<td style={{ padding: "0.4rem" }}>{r.status}{r.stale ? " (stale)" : ""}</td>
									<td style={{ padding: "0.4rem" }}>v{r.base_version}→{r.accepted_version ? `v${r.accepted_version}` : "—"}</td>
									<td style={{ padding: "0.4rem" }}>{r.content.title}</td>
									<td style={{ padding: "0.4rem" }}>¥{r.content.price_yen.toLocaleString()}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
				<div style={{ marginTop: "0.75rem" }}>
					<Link href="/sales">← ダッシュボードに戻る</Link>
				</div>
			</section>
		</main>
	);
}
