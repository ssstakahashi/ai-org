import Link from "next/link";
import { AppHeader } from "@/components/AppHeader";
import { SalesSubNav } from "@/components/SalesSubNav";
import { getWeeklyReport, listWeeklyReports } from "@/lib/market-research-service";
import { BlogRuleError } from "@/lib/blog-post-rules";

export const dynamic = "force-dynamic";

export default async function SalesWeeklyReportPage({
	params,
}: {
	params: Promise<{ week: string }>;
}) {
	const { week } = await params;
	const decoded = decodeURIComponent(week);
	const recent = await listWeeklyReports(20);

	let report: Awaited<ReturnType<typeof getWeeklyReport>>["report"] | null = null;
	try {
		const res = await getWeeklyReport(decoded);
		report = res.report;
	} catch (err) {
		if (!(err instanceof BlogRuleError && err.httpStatus === 404)) throw err;
	}

	return (
		<main className="page page-wide">
			<AppHeader
				title={`横断週報: ${decoded}`}
				lede="BOOTH・note の週次市場調査をまとめた横断レポートです。"
			/>
			<SalesSubNav current="reports" />

			<section className="panel" style={{ marginBottom: "1rem" }}>
				{report ? (
					<>
						<div style={{ fontSize: "0.85rem", color: "var(--muted)", marginBottom: "0.75rem" }}>
							作成者: {report.author} / バージョン: v{report.version} / 更新:{" "}
							{report.updated_at.slice(0, 16).replace("T", " ")} UTC
							{Array.isArray(report.run_ids) && report.run_ids.length > 0 && (
								<>
									{" / 対象調査回: "}
									{report.run_ids.map((rid, idx) => (
										<span key={rid}>
											{idx > 0 ? ", " : ""}
											<Link href={`/sales/research/${encodeURIComponent(rid)}`}>{rid}</Link>
										</span>
									))}
								</>
							)}
						</div>
						<div style={{ whiteSpace: "pre-wrap", lineHeight: 1.7 }}>{report.body}</div>
					</>
				) : (
					<p style={{ color: "var(--muted)" }}>{decoded} の週報はまだ作成されていません。</p>
				)}
			</section>

			<section className="panel">
				<h2 style={{ marginTop: 0 }}>過去の週報</h2>
				{recent.length === 0 ? (
					<p style={{ color: "var(--muted)" }}>週報データはまだありません。</p>
				) : (
					<ul style={{ margin: 0, paddingLeft: "1.2rem" }}>
						{recent.map((r) => (
							<li key={r.week}>
								<Link href={`/sales/reports/${encodeURIComponent(r.week)}`}>{r.week}</Link>（v{r.version}）
							</li>
						))}
					</ul>
				)}
			</section>
		</main>
	);
}
