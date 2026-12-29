import Link from "next/link";
import { AppHeader } from "@/components/AppHeader";
import { SalesSubNav } from "@/components/SalesSubNav";
import { getSalesDashboardSummary } from "@/lib/sales-listings-service";
import { jstIsoWeek } from "@/lib/sales-market-types";
import { createListingAction, createProductAction } from "@/app/sales/actions";

export const dynamic = "force-dynamic";

const SYNC_LABEL: Record<string, { label: string; bg: string; color: string }> = {
	synced: { label: "同期済", bg: "#e8f5e9", color: "#1b5e20" },
	unpublished_changes: { label: "公開未反映", bg: "#fff3e0", color: "#e65100" },
	not_published: { label: "未公開", bg: "#f3f4f6", color: "#374151" },
	drift_detected: { label: "公開差分あり", bg: "#ffebee", color: "#b71c1c" },
};

const RUN_STATUS_LABEL: Record<string, string> = {
	running: "実行中",
	completed: "完了",
	partial: "一部完了",
	failed: "失敗",
	cancelled: "キャンセル",
};

export default async function SalesDashboardPage() {
	const week = jstIsoWeek();
	const summary = await getSalesDashboardSummary(week);

	return (
		<main className="page page-wide">
			<AppHeader
				title="販売・市場調査"
				lede="BOOTH・note の週次市場調査、商品化候補、自社出品と複数AIからの改訂案・公開記録を一元管理します。"
			/>
			<SalesSubNav current="dashboard" />

			<section
				style={{
					display: "grid",
					gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
					gap: "0.75rem",
					marginBottom: "1.25rem",
				}}
			>
				<div className="panel" style={{ padding: "0.9rem" }}>
					<div style={{ fontSize: "0.82rem", color: "var(--muted)" }}>対象週（JST）</div>
					<div style={{ fontSize: "1.35rem", fontWeight: 700 }}>{summary.week}</div>
				</div>
				<div className="panel" style={{ padding: "0.9rem" }}>
					<div style={{ fontSize: "0.82rem", color: "var(--muted)" }}>未審査の改訂案</div>
					<div style={{ fontSize: "1.35rem", fontWeight: 700 }}>
						{summary.counts.pending_revisions} 件
					</div>
				</div>
				<div className="panel" style={{ padding: "0.9rem" }}>
					<div style={{ fontSize: "0.82rem", color: "var(--muted)" }}>未審査の商品化候補</div>
					<div style={{ fontSize: "1.35rem", fontWeight: 700 }}>
						<Link href="/sales/opportunities">{summary.counts.proposed_opportunities} 件</Link>
					</div>
				</div>
				<div className="panel" style={{ padding: "0.9rem" }}>
					<div style={{ fontSize: "0.82rem", color: "var(--muted)" }}>公開未反映 / 差分あり</div>
					<div style={{ fontSize: "1.35rem", fontWeight: 700 }}>
						{summary.counts.unpublished_changes} / {summary.counts.drift_detected} 件
					</div>
				</div>
			</section>

			<section className="panel" style={{ marginBottom: "1.25rem" }}>
				<h2 style={{ marginTop: 0 }}>今週の調査進捗（{summary.week}）</h2>
				<div style={{ overflowX: "auto" }}>
					<table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.9rem" }}>
						<thead>
							<tr style={{ borderBottom: "1px solid var(--line)", textAlign: "left" }}>
								<th style={{ padding: "0.5rem" }}>プラットフォーム</th>
								<th style={{ padding: "0.5rem" }}>状態</th>
								<th style={{ padding: "0.5rem" }}>進捗</th>
								<th style={{ padding: "0.5rem" }}>調査回ID</th>
								<th style={{ padding: "0.5rem" }}>リンク</th>
							</tr>
						</thead>
						<tbody>
							{summary.platforms.map((p) => (
								<tr key={p.code} style={{ borderBottom: "1px solid var(--line)" }}>
									<td style={{ padding: "0.5rem", fontWeight: 600 }}>
										{p.name} ({p.code})
									</td>
									<td style={{ padding: "0.5rem" }}>
										{p.run ? (RUN_STATUS_LABEL[p.run.status] ?? p.run.status) : "未開始"}
									</td>
									<td style={{ padding: "0.5rem" }}>
										{p.run
											? `${p.run.progress?.queries_done ?? 0} / ${p.run.progress?.queries_total ?? 0}`
											: "—"}
									</td>
									<td style={{ padding: "0.5rem", fontFamily: "monospace" }}>
										{p.run ? (
											<Link href={`/sales/research/${encodeURIComponent(p.run.id)}`}>
												{p.run.id}
											</Link>
										) : (
											`${p.code}-${summary.week}`
										)}
									</td>
									<td style={{ padding: "0.5rem" }}>
										<Link href={`/sales/research?platform=${p.code}&week=${summary.week}`}>
											ランキング・価格帯を見る
										</Link>
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			</section>

			<section className="panel" style={{ marginBottom: "1.25rem" }}>
				<h2 style={{ marginTop: 0 }}>自社出品・記事一覧（{summary.listings.length} 件）</h2>
				{summary.listings.length === 0 ? (
					<p style={{ color: "var(--muted)" }}>まだ自社出品が登録されていません。</p>
				) : (
					<div style={{ overflowX: "auto" }}>
						<table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.9rem" }}>
							<thead>
								<tr style={{ borderBottom: "1px solid var(--line)", textAlign: "left" }}>
									<th style={{ padding: "0.5rem" }}>出品ID</th>
									<th style={{ padding: "0.5rem" }}>販売先</th>
									<th style={{ padding: "0.5rem" }}>タイトル（現行版）</th>
									<th style={{ padding: "0.5rem" }}>価格</th>
									<th style={{ padding: "0.5rem" }}>Ver</th>
									<th style={{ padding: "0.5rem" }}>同期状態</th>
									<th style={{ padding: "0.5rem" }}>未審査案</th>
								</tr>
							</thead>
							<tbody>
								{summary.listings.map((l) => {
									const badge = SYNC_LABEL[l.publish_sync] ?? SYNC_LABEL.not_published;
									return (
										<tr key={l.id} style={{ borderBottom: "1px solid var(--line)" }}>
											<td style={{ padding: "0.5rem", fontFamily: "monospace" }}>
												<Link href={`/sales/listings/${encodeURIComponent(l.id)}`}>
													{l.id}
												</Link>
											</td>
											<td style={{ padding: "0.5rem" }}>
												{l.platform} / {l.listing_type}
											</td>
											<td style={{ padding: "0.5rem" }}>
												<Link href={`/sales/listings/${encodeURIComponent(l.id)}`}>
													{l.current_title || l.product_name}
												</Link>
											</td>
											<td style={{ padding: "0.5rem" }}>
												{l.current_price_yen !== null ? `¥${l.current_price_yen.toLocaleString()}` : "—"}
											</td>
											<td style={{ padding: "0.5rem" }}>v{l.version}</td>
											<td style={{ padding: "0.5rem" }}>
												<span
													style={{
														display: "inline-block",
														padding: "0.15rem 0.5rem",
														borderRadius: "4px",
														fontSize: "0.8rem",
														fontWeight: 600,
														background: badge.bg,
														color: badge.color,
													}}
												>
													{badge.label}
												</span>
											</td>
											<td style={{ padding: "0.5rem" }}>
												{l.proposed_count > 0 ? `${l.proposed_count} 件` : "0"}
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				)}
			</section>

			<section className="panel" style={{ marginBottom: "1.25rem" }}>
				<h2 style={{ marginTop: 0 }}>最近の週報</h2>
				{summary.recent_reports.length === 0 ? (
					<p style={{ color: "var(--muted)" }}>まだ週報は登録されていません。</p>
				) : (
					<ul style={{ margin: 0, paddingLeft: "1.2rem" }}>
						{summary.recent_reports.map((r) => (
							<li key={r.week} style={{ marginBottom: "0.25rem" }}>
								<Link href={`/sales/reports/${encodeURIComponent(r.week)}`}>
									{r.week} 週報
								</Link>{" "}
								<span style={{ fontSize: "0.8rem", color: "var(--muted)" }}>
									（更新: {r.updated_at.slice(0, 16).replace("T", " ")} UTC）
								</span>
							</li>
						))}
					</ul>
				)}
			</section>

			<section className="panel">
				<h2 style={{ marginTop: 0 }}>新規登録（高橋用）</h2>
				<details style={{ marginBottom: "0.75rem" }}>
					<summary style={{ cursor: "pointer", fontWeight: 600 }}>
						自社商品を新規登録する（sales_products）
					</summary>
					<form action={createProductAction} style={{ display: "grid", gap: "0.5rem", marginTop: "0.75rem", maxWidth: "560px" }}>
						<input name="id" placeholder="ID（例: prod-agri-diary、空欄なら自動採番）" />
						<input name="name" required placeholder="商品名（必須）" />
						<input name="target_audience" placeholder="ターゲット読者・利用者" />
						<select name="format" defaultValue="google_sheets">
							<option value="google_sheets">Googleスプレッドシート</option>
							<option value="notion">Notion</option>
							<option value="excel">Excel</option>
							<option value="pdf">PDF</option>
							<option value="bundle">バンドル</option>
							<option value="other">その他</option>
						</select>
						<select name="status" defaultValue="active">
							<option value="planning">planning</option>
							<option value="active">active</option>
							<option value="archived">archived</option>
						</select>
						<button type="submit" className="button">商品を登録</button>
					</form>
				</details>

				<details>
					<summary style={{ cursor: "pointer", fontWeight: 600 }}>
						自社出品・記事の初版を登録する（sales_listings）
					</summary>
					<form action={createListingAction} style={{ display: "grid", gap: "0.5rem", marginTop: "0.75rem", maxWidth: "640px" }}>
						<input name="id" placeholder="出品ID（例: booth-agri-diary）" />
						<select name="product_id" required>
							<option value="">商品を選択...</option>
							{summary.products.map((p) => (
								<option key={p.id} value={p.id}>{p.name} ({p.id})</option>
							))}
						</select>
						<div style={{ display: "flex", gap: "0.5rem" }}>
							<select name="platform" defaultValue="booth">
								<option value="booth">BOOTH</option>
								<option value="note">note</option>
							</select>
							<select name="listing_type" defaultValue="product">
								<option value="product">product</option>
								<option value="free_article">free_article</option>
								<option value="paid_article">paid_article</option>
								<option value="magazine">magazine</option>
							</select>
							<select name="status" defaultValue="draft">
								<option value="draft">draft</option>
								<option value="published">published</option>
							</select>
						</div>
						<input name="external_id" placeholder="外部ID（BOOTH数字ID / note記事キー。未公開は空欄）" />
						<input name="url" placeholder="公開URL（未公開は空欄）" />
						<input name="title" required placeholder="タイトル（必須）" />
						<input name="price_yen" type="number" min={0} defaultValue={0} placeholder="価格（税込円）" />
						<input name="tags" placeholder="タグ（カンマ区切り）" />
						<input name="category" placeholder="カテゴリ（例: ソフトウェア）" />
						<textarea name="description" rows={3} placeholder="説明文" />
						<textarea name="body" rows={4} placeholder="本文・構成メモ（Markdown）" />
						<button type="submit" className="button">初版を登録</button>
					</form>
				</details>
			</section>
		</main>
	);
}
