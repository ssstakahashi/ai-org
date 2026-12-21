import {
	percentChange,
	sumInsightDays,
	type CfBreakdownRow,
	type CfPageChange,
	type CfWebAnalyticsInsights,
	type CfZoneInsights,
	type TrafficTotals,
} from "@/lib/web-analytics-insights";
import { formatTrafficBytes } from "@/lib/cloudflare-analytics";

const TOP_PAGES_LIMIT = 15;
const CHANGE_PAGES_LIMIT = 5;
const ERROR_PATHS_LIMIT = 8;
const ATTENTION_LIMIT = 6;

function formatCount(value: number): string {
	return value.toLocaleString("ja-JP");
}

function formatPercent(value: number | null): string {
	if (value === null) return "—";
	const sign = value > 0 ? "+" : "";
	return `${sign}${value.toFixed(1)}%`;
}

function changeClass(value: number | null): string {
	if (value === null || Math.abs(value) < 0.05) return "wa-change is-flat";
	return value > 0 ? "wa-change is-up" : "wa-change is-down";
}

function ratio(part: number, total: number): number | null {
	if (total <= 0) return null;
	return (part / total) * 100;
}

function formatRatio(value: number | null): string {
	return value === null ? "—" : `${value.toFixed(1)}%`;
}

function pageLabel(host: string, path: string): string {
	return `${host}${path}`;
}

function tabHref(days: number, zone?: string): string {
	return zone
		? `/web-analytics?days=${days}&zone=${encodeURIComponent(zone)}`
		: `/web-analytics?days=${days}`;
}

function ChangeBadge({ current, previous }: { current: number; previous: number }) {
	const change = percentChange(current, previous);
	return <span className={changeClass(change)}>{formatPercent(change)}</span>;
}

function MetricCard({
	label,
	value,
	previous,
	note,
}: {
	label: string;
	value: string;
	previous?: { current: number; previous: number; complete: boolean };
	note?: string;
}) {
	return (
		<div className="wa-metric">
			<div className="wa-metric-label">{label}</div>
			<div className="wa-metric-value">{value}</div>
			{previous ? (
				<div className="wa-metric-sub">
					前期比{" "}
					{previous.complete ? (
						<ChangeBadge current={previous.current} previous={previous.previous} />
					) : (
						<span className="wa-change is-flat">前期データ不足</span>
					)}
				</div>
			) : null}
			{note ? <div className="wa-metric-sub">{note}</div> : null}
		</div>
	);
}

type ZoneSummary = {
	insights: CfZoneInsights;
	current: TrafficTotals;
	previous: TrafficTotals;
};

function summarize(insights: CfZoneInsights): ZoneSummary {
	return {
		insights,
		current: sumInsightDays(insights.days),
		previous: sumInsightDays(insights.previousDays),
	};
}

function sumTotals(list: TrafficTotals[]): TrafficTotals {
	return list.reduce<TrafficTotals>(
		(acc, item) => ({
			requests: acc.requests + item.requests,
			pageViews: acc.pageViews + item.pageViews,
			bytes: acc.bytes + item.bytes,
			ok: acc.ok + item.ok,
			clientError: acc.clientError + item.clientError,
			serverError: acc.serverError + item.serverError,
		}),
		{ requests: 0, pageViews: 0, bytes: 0, ok: 0, clientError: 0, serverError: 0 },
	);
}

type Attention = { zone: string; kind: string; text: string; severity: number };

/** データから機械的に拾う「要注目」。しきい値は目安で、判断は人が行う */
function buildAttention(summaries: ZoneSummary[]): Attention[] {
	const items: Attention[] = [];
	for (const { insights, current, previous } of summaries) {
		const zone = insights.zone.name;
		if (insights.previousComplete) {
			const pv = percentChange(current.pageViews, previous.pageViews);
			if (pv !== null && pv <= -20) {
				items.push({
					zone,
					kind: "減少",
					text: `ページビューが前期比 ${formatPercent(pv)}（${formatCount(previous.pageViews)} → ${formatCount(current.pageViews)}）`,
					severity: 3 + Math.min(-pv, 100) / 100,
				});
			}
			const req = percentChange(current.requests, previous.requests);
			if (req !== null && req <= -30) {
				items.push({
					zone,
					kind: "減少",
					text: `リクエストが前期比 ${formatPercent(req)}`,
					severity: 2 + Math.min(-req, 100) / 100,
				});
			}
		}
		const serverShare = ratio(current.serverError, current.requests);
		if (serverShare !== null && serverShare >= 1) {
			items.push({
				zone,
				kind: "5xx",
				text: `サーバーエラー（5xx）が ${formatRatio(serverShare)}（${formatCount(current.serverError)} 件）`,
				severity: 3 + serverShare / 10,
			});
		}
	}
	return items.sort((a, b) => b.severity - a.severity).slice(0, ATTENTION_LIMIT);
}

function comparisonLabel(insights: CfZoneInsights): string {
	const comparison = insights.pageComparison;
	if (comparison.mode === "previous") {
		return `今期 ${comparison.current.since}〜${comparison.current.until} と 前期 ${comparison.previous.since}〜${comparison.previous.until} の比較`;
	}
	if (comparison.mode === "halves") {
		return `期間の後半 ${comparison.current.since}〜${comparison.current.until} と 前半 ${comparison.previous.since}〜${comparison.previous.until} の比較（前期ぶんのページ別データが無いため）`;
	}
	return "比較できるページ別データがありません";
}

function splitChanges(pages: CfPageChange[]): { rising: CfPageChange[]; falling: CfPageChange[] } {
	const withDelta = pages.map((page) => ({ page, delta: page.requests - page.previousRequests }));
	const rising = withDelta
		.filter((item) => item.delta > 0)
		.sort((a, b) => b.delta - a.delta)
		.slice(0, CHANGE_PAGES_LIMIT)
		.map((item) => item.page);
	const falling = withDelta
		.filter((item) => item.delta < 0)
		.sort((a, b) => a.delta - b.delta)
		.slice(0, CHANGE_PAGES_LIMIT)
		.map((item) => item.page);
	return { rising, falling };
}

function BreakdownTable({ title, rows }: { title: string; rows: CfBreakdownRow[] }) {
	const total = rows.reduce((acc, row) => acc + row.requests, 0);
	return (
		<div className="wa-block">
			<h3 className="wa-h3">{title}</h3>
			{rows.length === 0 ? (
				<p className="wa-muted">データはありません。</p>
			) : (
				<table className="apps-sheet-table x-schedule-table wa-table">
					<thead>
						<tr>
							<th>区分</th>
							<th>リクエスト</th>
							<th>割合</th>
							<th>訪問</th>
						</tr>
					</thead>
					<tbody>
						{rows.map((row) => (
							<tr key={row.label}>
								<td>{row.label}</td>
								<td>{formatCount(row.requests)}</td>
								<td>{formatRatio(ratio(row.requests, total))}</td>
								<td>{row.visits === null ? "—" : formatCount(row.visits)}</td>
							</tr>
						))}
					</tbody>
				</table>
			)}
		</div>
	);
}

function ChangeTable({
	pages,
	previousHeader,
}: {
	pages: CfPageChange[];
	previousHeader: string;
}) {
	if (pages.length === 0) {
		return <p className="wa-muted">該当するページはありません。</p>;
	}
	return (
		<table className="apps-sheet-table x-schedule-table wa-table">
			<thead>
				<tr>
					<th>ページ（ホスト名 + パス）</th>
					<th>{previousHeader}</th>
					<th>今期</th>
					<th>増減</th>
				</tr>
			</thead>
			<tbody>
				{pages.map((page) => {
					const delta = page.requests - page.previousRequests;
					return (
						<tr key={pageLabel(page.host, page.path)}>
							<td className="wa-path">{pageLabel(page.host, page.path)}</td>
							<td>{formatCount(page.previousRequests)}</td>
							<td>{formatCount(page.requests)}</td>
							<td>
								<span className={changeClass(delta)}>
									{delta > 0 ? "+" : ""}
									{formatCount(delta)}
								</span>
							</td>
						</tr>
					);
				})}
			</tbody>
		</table>
	);
}

/** データから導く「次の一手」の候補。事実（数値）と、そこから考えられる確認事項を書く */
function buildSuggestions(summary: ZoneSummary): string[] {
	const { insights, current, previous } = summary;
	const suggestions: string[] = [];
	if (insights.previousComplete) {
		const pv = percentChange(current.pageViews, previous.pageViews);
		if (pv !== null && pv <= -20) {
			suggestions.push(
				`ページビューが前期比 ${formatPercent(pv)} です。下の「減ったページ」を見て、内容の更新や導線を確認してください。`,
			);
		} else if (pv !== null && pv >= 20) {
			suggestions.push(
				`ページビューが前期比 ${formatPercent(pv)} です。伸びたページの要因（更新・流入）を確認し、同じ施策を広げられないか検討してください。`,
			);
		}
	}
	const serverShare = ratio(current.serverError, current.requests);
	if (serverShare !== null && serverShare >= 0.5) {
		suggestions.push(
			`5xx が ${formatRatio(serverShare)}（${formatCount(current.serverError)} 件）あります。下の「エラーの多いパス」で該当箇所を確認してください。`,
		);
	}
	const clientShare = ratio(current.clientError, current.requests);
	if (clientShare !== null && clientShare >= 10) {
		suggestions.push(
			`4xx が ${formatRatio(clientShare)} あります。エラーの多いパスに /.env や /wp-login.php のようなスキャン用のパスが多ければ、サイト改善ではなくセキュリティ側の話です。実在ページの 404 があればリンク切れを直してください。`,
		);
	}
	if (insights.pageComparison.mode !== "unavailable") {
		const { falling, rising } = splitChanges(insights.pages);
		if (falling.length > 0) {
			const top = falling[0];
			suggestions.push(
				`最も減ったページは ${pageLabel(top.host, top.path)}（${formatCount(top.previousRequests)} → ${formatCount(top.requests)}）です。`,
			);
		}
		if (rising.length > 0) {
			const top = rising[0];
			suggestions.push(
				`最も増えたページは ${pageLabel(top.host, top.path)}（${formatCount(top.previousRequests)} → ${formatCount(top.requests)}）です。`,
			);
		}
	}
	const mobile = insights.devices.find((row) => row.label === "モバイル");
	const deviceTotal = insights.devices.reduce((acc, row) => acc + row.requests, 0);
	const mobileShare = mobile ? ratio(mobile.requests, deviceTotal) : null;
	if (mobileShare !== null && mobileShare >= 30) {
		suggestions.push(
			`モバイルからのリクエストが ${formatRatio(mobileShare)} です。スマホでの表示・操作性を優先して確認してください。`,
		);
	}
	if (suggestions.length === 0) {
		suggestions.push("大きな変化やエラーの偏りは、しきい値の範囲では見つかりませんでした。");
	}
	return suggestions;
}

export function WebAnalyticsSummary({
	insights,
	rangeDays,
}: {
	insights: CfWebAnalyticsInsights;
	rangeDays: number;
}) {
	const summaries = insights.zones.map(summarize);
	const current = sumTotals(summaries.map((item) => item.current));
	const previous = sumTotals(summaries.map((item) => item.previous));
	const allComplete = summaries.length > 0 && summaries.every((item) => item.insights.previousComplete);
	const attention = buildAttention(summaries);

	return (
		<section className="panel">
			<div className="panel-head">
				<h2>全ドメインのまとめ（直近 {rangeDays} 日）</h2>
			</div>
			<div className="wa-metrics">
				<MetricCard
					label="リクエスト"
					value={formatCount(current.requests)}
					previous={{ current: current.requests, previous: previous.requests, complete: allComplete }}
				/>
				<MetricCard
					label="ページビュー"
					value={formatCount(current.pageViews)}
					previous={{ current: current.pageViews, previous: previous.pageViews, complete: allComplete }}
				/>
				<MetricCard
					label="転送量"
					value={formatTrafficBytes(current.bytes)}
					previous={{ current: current.bytes, previous: previous.bytes, complete: allComplete }}
				/>
				<MetricCard
					label="4xx の割合"
					value={formatRatio(ratio(current.clientError, current.requests))}
					note={`${formatCount(current.clientError)} 件`}
				/>
				<MetricCard
					label="5xx の割合"
					value={formatRatio(ratio(current.serverError, current.requests))}
					note={`${formatCount(current.serverError)} 件`}
				/>
			</div>

			<div className="apps-sheet-scroll">
				<table className="apps-sheet-table x-schedule-table wa-table">
					<thead>
						<tr>
							<th>ドメイン</th>
							<th>リクエスト</th>
							<th>前期比</th>
							<th>ページビュー</th>
							<th>前期比</th>
							<th>4xx</th>
							<th>5xx</th>
						</tr>
					</thead>
					<tbody>
						{summaries.map(({ insights: zone, current: cur, previous: prev }) => (
							<tr key={zone.zone.id}>
								<td>
									<a href={tabHref(rangeDays, zone.zone.name)}>{zone.zone.name}</a>
								</td>
								<td>{formatCount(cur.requests)}</td>
								<td>
									{zone.previousComplete ? (
										<ChangeBadge current={cur.requests} previous={prev.requests} />
									) : (
										"—"
									)}
								</td>
								<td>{formatCount(cur.pageViews)}</td>
								<td>
									{zone.previousComplete ? (
										<ChangeBadge current={cur.pageViews} previous={prev.pageViews} />
									) : (
										"—"
									)}
								</td>
								<td>{formatRatio(ratio(cur.clientError, cur.requests))}</td>
								<td>{formatRatio(ratio(cur.serverError, cur.requests))}</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>

			<div className="wa-block">
				<h3 className="wa-h3">注目したいドメイン</h3>
				{attention.length === 0 ? (
					<p className="wa-muted">
						前期比の大きな減少や、エラーの偏りは見つかりませんでした（目安: ページビュー −20% 以下、リクエスト −30% 以下、5xx 1% 以上）。
					</p>
				) : (
					<ul className="wa-attention">
						{attention.map((item) => (
							<li key={`${item.zone}-${item.kind}-${item.text}`}>
								<a href={tabHref(rangeDays, item.zone)}>{item.zone}</a>
								<span className="wa-attention-kind">{item.kind}</span>
								{item.text}
							</li>
						))}
					</ul>
				)}
			</div>
			<p className="wa-muted">
				前期は、表示期間と同じ日数だけ前の期間です。今日は途中までの集計なので、前期比はやや小さく出ます。リクエストにはボットや API、静的ファイルへのアクセスも含まれます。
			</p>
			{insights.warnings.length > 0 ? (
				<ul className="wa-attention">
					{insights.warnings.map((warning) => (
						<li key={warning}>{warning}</li>
					))}
				</ul>
			) : null}
		</section>
	);
}

export function WebAnalyticsTabs({
	insights,
	rangeDays,
	selectedZone,
}: {
	insights: CfWebAnalyticsInsights;
	rangeDays: number;
	selectedZone: string;
}) {
	return (
		<nav className="view-tabs wa-tabs" aria-label="ドメインの切り替え">
			{insights.zones.map((zone) => {
				const active = zone.zone.name === selectedZone;
				return (
					<a
						key={zone.zone.id}
						href={tabHref(rangeDays, zone.zone.name)}
						className={active ? "view-tab active" : "view-tab"}
						aria-current={active ? "page" : undefined}
					>
						{zone.zone.name}
					</a>
				);
			})}
		</nav>
	);
}

export function WebAnalyticsDomain({
	insights,
	rangeDays,
}: {
	insights: CfZoneInsights;
	rangeDays: number;
}) {
	const summary = summarize(insights);
	const { current, previous } = summary;
	const topPages = insights.topPages.slice(0, TOP_PAGES_LIMIT);
	const { rising, falling } = splitChanges(insights.pages);
	const previousHeader =
		insights.pageComparison.mode === "halves" ? "前半" : "前期";
	const currentHeader = insights.pageComparison.mode === "halves" ? "後半" : "今期";
	const suggestions = buildSuggestions(summary);
	const maxRequests = Math.max(...insights.days.map((day) => day.requests), 1);

	return (
		<>
			<section className="panel">
				<div className="panel-head">
					<h2>{insights.zone.name}</h2>
				</div>
				{insights.notes.length > 0 ? (
					<ul className="wa-muted" style={{ margin: "0 0 0.75rem", paddingLeft: "1.2rem" }}>
						{insights.notes.map((note) => (
							<li key={note}>{note}</li>
						))}
					</ul>
				) : null}
				<div className="wa-metrics">
					<MetricCard
						label={`直近 ${rangeDays} 日 リクエスト`}
						value={formatCount(current.requests)}
						previous={{
							current: current.requests,
							previous: previous.requests,
							complete: insights.previousComplete,
						}}
					/>
					<MetricCard
						label={`直近 ${rangeDays} 日 ページビュー`}
						value={formatCount(current.pageViews)}
						previous={{
							current: current.pageViews,
							previous: previous.pageViews,
							complete: insights.previousComplete,
						}}
					/>
					<MetricCard
						label="転送量"
						value={formatTrafficBytes(current.bytes)}
						previous={{
							current: current.bytes,
							previous: previous.bytes,
							complete: insights.previousComplete,
						}}
					/>
					<MetricCard
						label="4xx の割合"
						value={formatRatio(ratio(current.clientError, current.requests))}
						note={`${formatCount(current.clientError)} 件`}
					/>
					<MetricCard
						label="5xx の割合"
						value={formatRatio(ratio(current.serverError, current.requests))}
						note={`${formatCount(current.serverError)} 件`}
					/>
				</div>

				<div className="wa-block">
					<h3 className="wa-h3">次の改善の候補（データから）</h3>
					<ul className="wa-suggestions">
						{suggestions.map((text) => (
							<li key={text}>{text}</li>
						))}
					</ul>
				</div>
			</section>

			<section className="panel">
				<div className="wa-grid-2">
					<div className="wa-block">
						<h3 className="wa-h3">人気ページ 上位 {TOP_PAGES_LIMIT}（直近 {rangeDays} 日）</h3>
						<p className="wa-muted">画像・CSS・JS など静的ファイルは除外しています。ホスト名ごとに分けています。</p>
						{topPages.length === 0 ? (
							<p className="wa-muted">データはありません。</p>
						) : (
							<table className="apps-sheet-table x-schedule-table wa-table">
								<thead>
									<tr>
										<th>ページ（ホスト名 + パス）</th>
										<th>リクエスト</th>
										<th>訪問</th>
									</tr>
								</thead>
								<tbody>
									{topPages.map((page) => (
										<tr key={pageLabel(page.host, page.path)}>
											<td className="wa-path">{pageLabel(page.host, page.path)}</td>
											<td>{formatCount(page.requests)}</td>
											<td>{insights.omitVisits ? "—" : formatCount(page.visits)}</td>
										</tr>
									))}
								</tbody>
							</table>
						)}
					</div>

					<div className="wa-block">
						<h3 className="wa-h3">エラー（4xx / 5xx）の多いパス</h3>
						{insights.errorPaths.length === 0 ? (
							<p className="wa-muted">データはありません。</p>
						) : (
							<table className="apps-sheet-table x-schedule-table wa-table">
								<thead>
									<tr>
										<th>パス</th>
										<th>ステータス</th>
										<th>件数</th>
									</tr>
								</thead>
								<tbody>
									{insights.errorPaths.slice(0, ERROR_PATHS_LIMIT).map((row) => (
										<tr key={`${row.host}${row.path}-${row.status}`}>
											<td className="wa-path">{pageLabel(row.host, row.path)}</td>
											<td>{row.status}</td>
											<td>{formatCount(row.requests)}</td>
										</tr>
									))}
								</tbody>
							</table>
						)}
					</div>
				</div>
			</section>

			<section className="panel">
				<h3 className="wa-h3">増えたページ・減ったページ</h3>
				<p className="wa-muted">{comparisonLabel(insights)}</p>
				{insights.pageComparison.mode === "unavailable" ? null : (
					<div className="wa-grid-2">
						<div className="wa-block">
							<h4 className="wa-h4">増えたページ</h4>
							<ChangeTable pages={rising} previousHeader={previousHeader} />
						</div>
						<div className="wa-block">
							<h4 className="wa-h4">減ったページ</h4>
							<ChangeTable pages={falling} previousHeader={previousHeader} />
						</div>
					</div>
				)}
				{insights.pageComparison.mode === "halves" ? (
					<p className="wa-muted">表の「{previousHeader}」「{currentHeader}」は期間の前半・後半です。</p>
				) : null}
			</section>

			<section className="panel">
				<div className="wa-grid-3">
					<BreakdownTable title="ホスト名別" rows={insights.hosts} />
					<BreakdownTable title="端末別" rows={insights.devices} />
					<BreakdownTable title="国別" rows={insights.countries} />
				</div>
				<p className="wa-muted">
					参照元（どこから来たか）は、この Cloudflare のプランでは取得できないため表示していません。
					{insights.omitUniques
						? "ユニーク訪問者・訪問数・国・端末は、このホストの集計では取れません。"
						: insights.source === "stored"
							? "端末別・ホスト名別はサンプリングされたデータ（人のアクセスのみ）、国別は日次集計の全リクエストです（訪問数は無し）。"
							: "端末別・国別・ホスト名別は、サンプリングされたデータです。"}
				</p>
			</section>

			<section className="panel">
				<details open={insights.days.length <= 31}>
				<summary className="wa-h3" style={{ cursor: "pointer" }}>
					日別の推移（{insights.days.length} 日、日付は UTC。最終行の今日は途中経過）
				</summary>
				<div className="apps-sheet-scroll">
					<table className="apps-sheet-table x-schedule-table wa-table">
						<thead>
							<tr>
								<th>日付(UTC)</th>
								<th>リクエスト</th>
								<th>ページビュー</th>
								<th>ユニーク訪問者</th>
								<th>4xx</th>
								<th>5xx</th>
								<th style={{ minWidth: "8rem" }}>リクエスト推移</th>
							</tr>
						</thead>
						<tbody>
							{insights.days.length === 0 ? (
								<tr>
									<td colSpan={7}>この期間のデータはありません。</td>
								</tr>
							) : (
								insights.days.map((day) => (
									<tr key={day.date}>
										<td className="when">{day.date}</td>
										<td>{formatCount(day.requests)}</td>
										<td>{formatCount(day.pageViews)}</td>
										<td>
											{insights.omitUniques || day.uniques === undefined
												? "—"
												: formatCount(day.uniques)}
										</td>
										<td>{formatCount(day.clientError)}</td>
										<td>{formatCount(day.serverError)}</td>
										<td>
											<div className="wa-bar">
												<div
													style={{
														width: `${Math.round((day.requests / maxRequests) * 100)}%`,
													}}
												/>
											</div>
										</td>
									</tr>
								))
							)}
						</tbody>
					</table>
				</div>
				</details>
			</section>
		</>
	);
}
