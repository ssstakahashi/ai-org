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
} from "@/lib/cloudflare-analytics";
import { fetchWebAnalyticsInsightsHybrid } from "@/lib/web-analytics-hybrid";
import { formatInAppTz } from "@/lib/timezone";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ days?: string; zone?: string }>;

function parseRangeDays(raw: string | undefined): number {
	const parsed = Number(raw);
	if (RANGE_OPTIONS.some((option) => option.days === parsed)) return parsed;
	return 28;
}

const RANGE_OPTIONS = [
	{ days: 7, label: "直近7日" },
	{ days: 14, label: "直近14日" },
	{ days: 28, label: "直近28日" },
	{ days: 90, label: "直近90日" },
	{ days: 365, label: "直近1年" },
] as const;

export default async function WebAnalyticsPage({
	searchParams,
}: {
	searchParams: SearchParams;
}) {
	const params = await searchParams;
	const rangeDays = parseRangeDays(params.days);
	const env = await getBoundEnv();

	let error: string | null = null;
	let insights = null;

	try {
		insights = await fetchWebAnalyticsInsightsHybrid(env, rangeDays);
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
	const fetchedLabel = insights
		? formatInAppTz(insights.fetchedAt, {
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
				lede="Cloudflare の HTTP トラフィックを、全ドメインのまとめとドメインごとのタブで見ます。ゾーンに加えて、Pages の kurayoshi-climb.pages.dev も別タブです。過去の日は毎日 09:30（日本時間）に蓄積したデータ、今日の分は Cloudflare から直接取得しています。次の改善の候補は、データから機械的に出しています。"
			/>

			<section className="panel wa-period">
				<div className="task-actions" style={{ flexWrap: "wrap" }}>
					<span className="wa-period-label">表示期間</span>
					{RANGE_OPTIONS.map(({ days, label }) => (
						<a
							key={days}
							href={`/web-analytics?days=${days}${
								selected ? `&zone=${encodeURIComponent(selected.zone.name)}` : ""
							}`}
							className={rangeDays === days ? "button primary" : "button"}
							aria-current={rangeDays === days ? "page" : undefined}
						>
							{label}
						</a>
					))}
					{fetchedLabel ? (
						<span className="wa-period-label">
							取得: {fetchedLabel}（日本時間）／ 集計の区切りは日付(UTC)。今日(UTC)の分は途中経過
						</span>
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
