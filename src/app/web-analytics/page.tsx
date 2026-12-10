import { AppHeader } from "@/components/AppHeader";
import {
	WebAnalyticsDomain,
	WebAnalyticsSummary,
	WebAnalyticsTabs,
} from "@/components/WebAnalyticsInsights";
import { getBoundEnv } from "@/lib/db";
import {
	CloudflareAnalyticsApiError,
	CloudflareAnalyticsConfigError,
	fetchWebAnalyticsSnapshot,
} from "@/lib/cloudflare-analytics";
import { fetchWebAnalyticsInsights } from "@/lib/web-analytics-insights";
import { formatInAppTz } from "@/lib/timezone";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ days?: string; zone?: string }>;

function parseRangeDays(raw: string | undefined): number {
	const parsed = Number(raw);
	if (parsed === 7 || parsed === 14 || parsed === 28) return parsed;
	return 28;
}

export default async function WebAnalyticsPage({
	searchParams,
}: {
	searchParams: SearchParams;
}) {
	const params = await searchParams;
	const rangeDays = parseRangeDays(params.days);
	const env = await getBoundEnv();

	let error: string | null = null;
	let snapshot = null;
	let insights = null;

	try {
		snapshot = await fetchWebAnalyticsSnapshot(env, { rangeDays });
		insights = await fetchWebAnalyticsInsights(
			env,
			snapshot.zones.map((report) => report.zone),
			rangeDays,
		);
	} catch (caught) {
		if (
			caught instanceof CloudflareAnalyticsConfigError ||
			caught instanceof CloudflareAnalyticsApiError
		) {
			error = caught.message;
		} else {
			console.error("web analytics fetch failed", caught);
			error = caught instanceof Error ? caught.message : String(caught);
		}
	}

	const zones = insights?.zones ?? [];
	const selected =
		zones.find((zone) => zone.zone.name === params.zone) ?? zones[0] ?? null;
	const fetchedLabel = snapshot
		? formatInAppTz(snapshot.fetchedAt, {
				year: "numeric",
				month: "2-digit",
				day: "2-digit",
				hour: "2-digit",
				minute: "2-digit",
			})
		: "";

	return (
		<main className="page page-wide">
			<AppHeader
				title="Web分析"
				lede="Cloudflare の HTTP トラフィックを、全ドメインのまとめとドメインごとのタブで見ます。次の改善の候補は、取得できたデータから機械的に出しています。"
			/>

			<section className="panel wa-period">
				<div className="task-actions" style={{ flexWrap: "wrap" }}>
					<span className="wa-period-label">表示期間</span>
					{([7, 14, 28] as const).map((days) => (
						<a
							key={days}
							href={`/web-analytics?days=${days}${
								selected ? `&zone=${encodeURIComponent(selected.zone.name)}` : ""
							}`}
							className={rangeDays === days ? "button primary" : "button"}
							aria-current={rangeDays === days ? "page" : undefined}
						>
							直近{days}日
						</a>
					))}
					{fetchedLabel ? (
						<span className="wa-period-label">取得: {fetchedLabel}（日本時間の暦日）</span>
					) : null}
				</div>
			</section>

			{error ? (
				<section className="panel">
					<h2>取得できませんでした</h2>
					<p style={{ margin: 0, fontSize: "0.9rem" }}>{error}</p>
					<p style={{ margin: "0.75rem 0 0", fontSize: "0.85rem", color: "var(--muted)" }}>
						<code>CF_ANALYTICS_API_TOKEN</code> に <strong>Zone → Read</strong> と{" "}
						<strong>Analytics → Read</strong> を付与し、<strong>Zone Resources</strong>{" "}
						に対象ゾーン（または All zones）を含めてください。文字起こし用のトークンとは別です。
					</p>
				</section>
			) : insights && selected ? (
				<>
					<WebAnalyticsSummary insights={insights} rangeDays={rangeDays} />
					<WebAnalyticsTabs
						insights={insights}
						rangeDays={rangeDays}
						selectedZone={selected.zone.name}
					/>
					<WebAnalyticsDomain insights={selected} rangeDays={rangeDays} />
				</>
			) : null}
		</main>
	);
}
