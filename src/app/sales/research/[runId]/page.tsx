import Link from "next/link";
import { notFound } from "next/navigation";
import { AppHeader } from "@/components/AppHeader";
import { SalesSubNav } from "@/components/SalesSubNav";
import { getResearchRun } from "@/lib/market-research-service";
import { getPool } from "@/lib/pg-db";
import { BlogRuleError } from "@/lib/blog-post-rules";

export const dynamic = "force-dynamic";

export default async function SalesRunDetailPage({
	params,
}: {
	params: Promise<{ runId: string }>;
}) {
	const { runId } = await params;
	const decoded = decodeURIComponent(runId);

	let data: Awaited<ReturnType<typeof getResearchRun>>;
	try {
		data = await getResearchRun(decoded);
	} catch (err) {
		if (err instanceof BlogRuleError && err.httpStatus === 404) notFound();
		throw err;
	}

	const pool = getPool();
	const snapsRes = await pool.query<{
		id: string;
		title: string;
		price_yen: number | null;
		likes: number | null;
		availability: string;
		relevance: string;
		observed_date: string;
		url: string;
		is_own: boolean;
	}>(
		`SELECT s.id, s.title, s.price_yen, s.likes, s.availability, s.relevance,
		        s.observed_date::text AS observed_date, i.url, i.is_own
		 FROM market_snapshots s
		 JOIN market_items i ON i.id = s.item_id
		 WHERE s.run_id = $1 OR s.run_ids ? $1
		 ORDER BY s.observed_at DESC
		 LIMIT 100`,
		[decoded],
	);

	const { run, counts } = data;

	return (
		<main className="page page-wide">
			<AppHeader
				title={`調査回: ${run.id}`}
				lede={`プラットフォーム: ${run.platform} / 週: ${run.week} / 種別: ${run.run_type}`}
			/>
			<SalesSubNav current="research" />

			<section className="panel" style={{ marginBottom: "1rem" }}>
				<h2 style={{ marginTop: 0 }}>ステータス・進捗</h2>
				<div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "0.75rem" }}>
					<div>
						<div style={{ fontSize: "0.8rem", color: "var(--muted)" }}>状態 / ステージ</div>
						<div style={{ fontWeight: 700 }}>{run.status} / {run.stage}</div>
					</div>
					<div>
						<div style={{ fontSize: "0.8rem", color: "var(--muted)" }}>完了条件数</div>
						<div style={{ fontWeight: 700 }}>
							{run.progress?.queries_done ?? 0} / {run.progress?.queries_total ?? 0}
						</div>
					</div>
					<div>
						<div style={{ fontSize: "0.8rem", color: "var(--muted)" }}>保存スナップショット</div>
						<div style={{ fontWeight: 700 }}>
							{counts.total_snapshots} 件（関連 {counts.relevant_snapshots} / スキあり {counts.with_likes}）
						</div>
					</div>
					<div>
						<div style={{ fontSize: "0.8rem", color: "var(--muted)" }}>担当ワーカー</div>
						<div style={{ fontFamily: "monospace", fontSize: "0.85rem" }}>
							{run.lease?.worker_id ?? "—"}
						</div>
					</div>
				</div>
				{run.summary && (
					<div style={{ marginTop: "0.9rem", padding: "0.75rem", background: "var(--surface-2, #f8fafc)", borderRadius: "6px" }}>
						<div style={{ fontSize: "0.8rem", color: "var(--muted)", marginBottom: "0.25rem" }}>まとめ</div>
						<div style={{ whiteSpace: "pre-wrap" }}>{run.summary}</div>
					</div>
				)}
			</section>

			{Array.isArray(run.errors) && run.errors.length > 0 && (
				<section className="panel" style={{ marginBottom: "1rem", borderColor: "#e57373" }}>
					<h2 style={{ marginTop: 0, color: "#b71c1c" }}>エラー・欠測（{run.errors.length} 件）</h2>
					<ul>
						{run.errors.map((e, i) => (
							<li key={i}>
								<code>{e.code}</code> {e.query_id ? `[${e.query_id}] ` : ""}{e.message}
								{e.url ? <> (<a href={e.url} target="_blank" rel="noreferrer">{e.url}</a>)</> : null}
							</li>
						))}
					</ul>
				</section>
			)}

			<section className="panel">
				<h2 style={{ marginTop: 0 }}>記録された観測値（最新 {snapsRes.rows.length} 件）</h2>
				{snapsRes.rows.length === 0 ? (
					<p style={{ color: "var(--muted)" }}>まだスナップショットは保存されていません。</p>
				) : (
					<div style={{ overflowX: "auto" }}>
						<table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.88rem" }}>
							<thead>
								<tr style={{ borderBottom: "1px solid var(--line)", textAlign: "left" }}>
									<th style={{ padding: "0.45rem" }}>日付</th>
									<th style={{ padding: "0.45rem" }}>タイトル</th>
									<th style={{ padding: "0.45rem" }}>価格</th>
									<th style={{ padding: "0.45rem" }}>スキ</th>
									<th style={{ padding: "0.45rem" }}>状態</th>
									<th style={{ padding: "0.45rem" }}>関連度</th>
								</tr>
							</thead>
							<tbody>
								{snapsRes.rows.map((s) => (
									<tr key={s.id} style={{ borderBottom: "1px solid var(--line)" }}>
										<td style={{ padding: "0.45rem" }}>{s.observed_date}</td>
										<td style={{ padding: "0.45rem" }}>
											{s.is_own ? <strong>[自社] </strong> : null}
											<a href={s.url} target="_blank" rel="noreferrer">{s.title}</a>
										</td>
										<td style={{ padding: "0.45rem" }}>
											{s.price_yen !== null ? `¥${s.price_yen.toLocaleString()}` : "—"}
										</td>
										<td style={{ padding: "0.45rem" }}>{s.likes ?? "null"}</td>
										<td style={{ padding: "0.45rem" }}>{s.availability}</td>
										<td style={{ padding: "0.45rem" }}>{s.relevance}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
				<div style={{ marginTop: "0.75rem" }}>
					<Link href="/sales">← ダッシュボードに戻る</Link>
				</div>
			</section>
		</main>
	);
}
