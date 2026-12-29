import Link from "next/link";
import { AppHeader } from "@/components/AppHeader";
import { SalesSubNav } from "@/components/SalesSubNav";
import { getMarketRankings } from "@/lib/market-research-service";
import { jstIsoWeek, SALES_TOPICS } from "@/lib/sales-market-types";
import { createManualSnapshotAction } from "@/app/sales/actions";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ platform?: string; week?: string; topic?: string }>;

export default async function SalesResearchPage({ searchParams }: { searchParams: SearchParams }) {
	const params = await searchParams;
	const platform = params.platform === "note" ? "note" : "booth";
	const week = params.week?.trim() || jstIsoWeek();
	const topic = params.topic?.trim() || "";

	const data = await getMarketRankings({
		platform,
		week,
		topic: topic || null,
	});

	return (
		<main className="page page-wide">
			<AppHeader
				title="市場調査・順位・価格帯"
				lede="プラットフォーム別の注目スコア、急上昇、累積人気、新着初速、価格帯（中央値・四分位）、タグ傾向を比較します。"
			/>
			<SalesSubNav current="research" />

			<section className="panel" style={{ marginBottom: "1rem" }}>
				<form method="get" style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
					<select name="platform" defaultValue={platform}>
						<option value="booth">BOOTH</option>
						<option value="note">note</option>
					</select>
					<input name="week" defaultValue={week} placeholder="YYYY-Www" style={{ width: "120px" }} />
					<select name="topic" defaultValue={topic}>
						<option value="">全分野</option>
						{SALES_TOPICS.map((t) => (
							<option key={t} value={t}>{t}</option>
						))}
					</select>
					<button type="submit" className="button">表示</button>
					{data.is_baseline_week && (
						<span style={{ fontSize: "0.85rem", color: "var(--muted)" }}>
							※ 前週データがないため「基準週」としてスキ数ベースで算出しています
						</span>
					)}
				</form>
			</section>

			<section
				style={{
					display: "grid",
					gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
					gap: "0.75rem",
					marginBottom: "1.25rem",
				}}
			>
				<div className="panel" style={{ padding: "0.9rem" }}>
					<div style={{ fontSize: "0.82rem", color: "var(--muted)" }}>価格帯（有料品）</div>
					<div style={{ fontWeight: 700, fontSize: "1.1rem" }}>
						中央値 {data.price_bands.overall.median_yen !== null ? `¥${data.price_bands.overall.median_yen.toLocaleString()}` : "—"}
					</div>
					<div style={{ fontSize: "0.82rem", color: "var(--muted)" }}>
						Q1: {data.price_bands.overall.q1_yen !== null ? `¥${data.price_bands.overall.q1_yen.toLocaleString()}` : "—"} / Q3:{" "}
						{data.price_bands.overall.q3_yen !== null ? `¥${data.price_bands.overall.q3_yen.toLocaleString()}` : "—"} / 無料比率:{" "}
						{data.price_bands.overall.free_ratio !== null ? `${Math.round(data.price_bands.overall.free_ratio * 100)}%` : "—"}
					</div>
				</div>
				<div className="panel" style={{ padding: "0.9rem" }}>
					<div style={{ fontSize: "0.82rem", color: "var(--muted)" }}>調査品質</div>
					<div style={{ fontWeight: 700, fontSize: "1.1rem" }}>
						条件完了 {data.quality.queries_done} / {data.quality.queries_total}
					</div>
					<div style={{ fontSize: "0.82rem", color: "var(--muted)" }}>
						スキ取得率:{" "}
						{data.quality.likes_coverage_rate !== null
							? `${Math.round(data.quality.likes_coverage_rate * 100)}%`
							: "—"}
						（関連 {data.quality.total_relevant_items} 件）
					</div>
				</div>
			</section>

			{data.own_items.length > 0 && (
				<section className="panel" style={{ marginBottom: "1.25rem" }}>
					<h2 style={{ marginTop: 0 }}>自社出品の観測値（別枠比較）</h2>
					<div style={{ overflowX: "auto" }}>
						<table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.88rem" }}>
							<thead>
								<tr style={{ borderBottom: "1px solid var(--line)", textAlign: "left" }}>
									<th style={{ padding: "0.45rem" }}>タイトル</th>
									<th style={{ padding: "0.45rem" }}>価格</th>
									<th style={{ padding: "0.45rem" }}>スキ</th>
									<th style={{ padding: "0.45rem" }}>前週比</th>
									<th style={{ padding: "0.45rem" }}>注目スコア</th>
								</tr>
							</thead>
							<tbody>
								{data.own_items.map((item) => (
									<tr key={item.item_id} style={{ borderBottom: "1px solid var(--line)" }}>
										<td style={{ padding: "0.45rem" }}>
											<a href={item.url} target="_blank" rel="noreferrer">{item.title}</a>
										</td>
										<td style={{ padding: "0.45rem" }}>
											{item.price_yen !== null ? `¥${item.price_yen.toLocaleString()}` : "—"}
										</td>
										<td style={{ padding: "0.45rem" }}>{item.likes ?? "—"}</td>
										<td style={{ padding: "0.45rem" }}>
											{item.likes_delta !== null ? (item.likes_delta >= 0 ? `+${item.likes_delta}` : item.likes_delta) : "—"}
										</td>
										<td style={{ padding: "0.45rem", fontWeight: 700 }}>{item.attention_score}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</section>
			)}

			<section className="panel" style={{ marginBottom: "1.25rem" }}>
				<h2 style={{ marginTop: 0 }}>競合ランキング（注目スコア順・上位 {data.competitors.length} 件）</h2>
				{data.competitors.length === 0 ? (
					<p style={{ color: "var(--muted)" }}>この条件の観測データはまだありません。</p>
				) : (
					<div style={{ overflowX: "auto" }}>
						<table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.88rem" }}>
							<thead>
								<tr style={{ borderBottom: "1px solid var(--line)", textAlign: "left" }}>
									<th style={{ padding: "0.45rem" }}>スコア</th>
									<th style={{ padding: "0.45rem" }}>タイトル</th>
									<th style={{ padding: "0.45rem" }}>販売者</th>
									<th style={{ padding: "0.45rem" }}>価格</th>
									<th style={{ padding: "0.45rem" }}>スキ</th>
									<th style={{ padding: "0.45rem" }}>週換算増減</th>
									<th style={{ padding: "0.45rem" }}>最高順位</th>
								</tr>
							</thead>
							<tbody>
								{data.competitors.slice(0, 30).map((item) => (
									<tr key={item.item_id} style={{ borderBottom: "1px solid var(--line)" }}>
										<td style={{ padding: "0.45rem", fontWeight: 700 }}>{item.attention_score}</td>
										<td style={{ padding: "0.45rem" }}>
											<a href={item.url} target="_blank" rel="noreferrer">{item.title}</a>
										</td>
										<td style={{ padding: "0.45rem" }}>{item.seller_name ?? "—"}</td>
										<td style={{ padding: "0.45rem" }}>
											{item.price_yen !== null ? `¥${item.price_yen.toLocaleString()}` : "—"}
										</td>
										<td style={{ padding: "0.45rem" }}>{item.likes ?? "—"}</td>
										<td style={{ padding: "0.45rem" }}>
											{item.weekly_likes_delta !== null ? item.weekly_likes_delta : "—"}
										</td>
										<td style={{ padding: "0.45rem" }}>
											{item.best_rank !== null ? `${item.best_rank}位` : "—"}
											{item.is_new_rank ? " (新規)" : ""}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</section>

			<section className="panel" style={{ marginBottom: "1.25rem" }}>
				<h2 style={{ marginTop: 0 }}>タグ傾向（上位20件）</h2>
				{data.tag_trends.length === 0 ? (
					<p style={{ color: "var(--muted)" }}>タグデータはまだありません。</p>
				) : (
					<div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
						{data.tag_trends.slice(0, 20).map((t) => (
							<span
								key={t.tag}
								style={{
									padding: "0.2rem 0.55rem",
									borderRadius: "4px",
									border: "1px solid var(--line)",
									fontSize: "0.84rem",
								}}
							>
								#{t.tag} ({t.count}
								{t.delta !== 0 ? ` / ${t.delta > 0 ? "+" : ""}${t.delta}` : ""})
							</span>
						))}
					</div>
				)}
			</section>

			<section className="panel">
				<details>
					<summary style={{ cursor: "pointer", fontWeight: 600 }}>
						手動で観測値を記録する（note検索結果の補足など / source=manual）
					</summary>
					<form action={createManualSnapshotAction} style={{ display: "grid", gap: "0.5rem", marginTop: "0.75rem", maxWidth: "600px" }}>
						<div style={{ display: "flex", gap: "0.5rem" }}>
							<select name="platform" defaultValue={platform}>
								<option value="note">note</option>
								<option value="booth">BOOTH</option>
							</select>
							<input name="week" defaultValue={week} placeholder="YYYY-Www" />
							<select name="item_type" defaultValue={platform === "note" ? "article" : "product"}>
								<option value="article">article</option>
								<option value="product">product</option>
								<option value="magazine">magazine</option>
							</select>
						</div>
						<input name="external_id" required placeholder="外部ID（BOOTH数字ID / note記事キー n...）" />
						<input name="url" required placeholder="公開URL" />
						<input name="title" required placeholder="タイトル" />
						<input name="seller_name" placeholder="販売者・作者名" />
						<div style={{ display: "flex", gap: "0.5rem" }}>
							<input name="price_yen" type="number" min={0} placeholder="価格（税込円・無料は0）" />
							<input name="likes" type="number" min={0} placeholder="スキ数" />
						</div>
						<input name="tags" placeholder="タグ（カンマ区切り）" />
						<button type="submit" className="button">手動観測を保存</button>
					</form>
				</details>
				<div style={{ marginTop: "0.75rem", fontSize: "0.85rem" }}>
					<Link href="/sales">← ダッシュボードに戻る</Link>
				</div>
			</section>
		</main>
	);
}
