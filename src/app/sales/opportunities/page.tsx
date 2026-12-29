import Link from "next/link";
import { AppHeader } from "@/components/AppHeader";
import { SalesSubNav } from "@/components/SalesSubNav";
import { listOpportunities } from "@/lib/market-research-service";
import { OPPORTUNITY_STATUSES } from "@/lib/sales-market-types";
import { decideOpportunityAction } from "@/app/sales/actions";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ status?: string; platform?: string }>;

const STATUS_JA: Record<string, string> = {
	proposed: "提案中（要審査）",
	approved: "承認済",
	in_production: "制作中",
	ready_to_publish: "公開準備完了",
	published: "公開済",
	on_hold: "保留",
	rejected: "却下",
};

export default async function SalesOpportunitiesPage({ searchParams }: { searchParams: SearchParams }) {
	const params = await searchParams;
	const filterUrl = new URL("https://localhost/api/v1/market-research/opportunities");
	if (params.status) filterUrl.searchParams.set("status", params.status);
	if (params.platform) filterUrl.searchParams.set("platform", params.platform);

	const result = await listOpportunities(filterUrl, { limit: 100, updatedSince: null, cursor: null });

	return (
		<main className="page page-wide">
			<AppHeader
				title="商品化候補"
				lede="Muse が根拠付きで提案した商品化・改善候補を状態別に確認し、承認・保留・却下・ネタ帳登録を行います。60点以上が優先レビュー対象です。"
			/>
			<SalesSubNav current="opportunities" />

			<section className="panel" style={{ marginBottom: "1rem" }}>
				<div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
					<Link href="/sales/opportunities" className={!params.status ? "button" : "button button-ghost"}>
						すべて ({result.total})
					</Link>
					{OPPORTUNITY_STATUSES.map((st) => (
						<Link
							key={st}
							href={`/sales/opportunities?status=${st}`}
							className={params.status === st ? "button" : "button button-ghost"}
						>
							{STATUS_JA[st] ?? st}
						</Link>
					))}
				</div>
			</section>

			{result.opportunities.length === 0 ? (
				<section className="panel">
					<p style={{ color: "var(--muted)" }}>該当する商品化候補はありません。</p>
				</section>
			) : (
				<div style={{ display: "grid", gap: "0.9rem" }}>
					{result.opportunities.map((opp) => (
						<section
							key={opp.id}
							className="panel"
							style={{
								borderLeft: opp.score >= 60 ? "4px solid var(--accent, #1a4d8c)" : undefined,
							}}
						>
							<div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem" }}>
								<div>
									<span style={{ fontFamily: "monospace", fontSize: "0.82rem", color: "var(--muted)" }}>
										{opp.id}
									</span>{" "}
									<span style={{ fontWeight: 700, fontSize: "1.05rem" }}>{opp.title}</span>
								</div>
								<div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
									<span style={{ fontWeight: 700 }}>スコア: {opp.score}/100</span>
									<span style={{ padding: "0.15rem 0.5rem", borderRadius: "4px", background: "#eef2ff", fontSize: "0.82rem" }}>
										{STATUS_JA[opp.status] ?? opp.status}
									</span>
								</div>
							</div>

							<p style={{ margin: "0.5rem 0" }}>{opp.hypothesis}</p>
							<div style={{ fontSize: "0.84rem", color: "var(--muted)", marginBottom: "0.5rem" }}>
								種別: {opp.kind} / 販売先: {opp.target_platforms.join(", ")} / 工数: {opp.effort} / 提案価格:{" "}
								{JSON.stringify(opp.proposed_price_yen)}
								{opp.work_notes ? ` / 作業メモ: ${opp.work_notes}` : ""}
							</div>

							{Array.isArray(opp.updates) && opp.updates.length > 0 && (
								<details style={{ marginBottom: "0.5rem" }}>
									<summary style={{ cursor: "pointer", fontSize: "0.85rem" }}>
										追記履歴（{opp.updates.length} 件）
									</summary>
									<ul style={{ fontSize: "0.84rem" }}>
										{opp.updates.map((u, idx) => (
											<li key={idx}>
												[{u.author}] {u.note} ({u.created_at.slice(0, 10)})
											</li>
										))}
									</ul>
								</details>
							)}

							<form
								action={decideOpportunityAction}
								style={{
									display: "flex",
									flexWrap: "wrap",
									gap: "0.5rem",
									alignItems: "center",
									marginTop: "0.5rem",
									paddingTop: "0.5rem",
									borderTop: "1px solid var(--line)",
								}}
							>
								<input type="hidden" name="opportunity_id" value={opp.id} />
								<select name="status" defaultValue={opp.status === "proposed" ? "approved" : opp.status}>
									<option value="approved">承認（approved）</option>
									<option value="in_production">制作中（in_production）</option>
									<option value="ready_to_publish">公開準備完了（ready_to_publish）</option>
									<option value="published">公開済（published）</option>
									<option value="on_hold">保留（on_hold）</option>
									<option value="rejected">却下（rejected）</option>
								</select>
								<input name="reason" placeholder="判断理由・メモ" style={{ minWidth: "240px", flex: 1 }} />
								<label style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem", fontSize: "0.85rem" }}>
									<input type="checkbox" name="register_blog_idea" />
									承認時にネタ帳（sidebusiness）へ登録
								</label>
								<button type="submit" className="button">判断を保存</button>
							</form>
						</section>
					))}
				</div>
			)}
		</main>
	);
}
