import type { PoolClient } from "pg";
import {
	isoWeekDateRange,
	previousIsoWeek,
	toDateString,
	type OpportunityAssessment,
	type OpportunityEvidence,
	type SnapshotRankingEntry,
} from "@/lib/sales-market-types";

export type RankedMarketItem = {
	item_id: string;
	platform: string;
	external_id: string;
	item_type: string;
	url: string;
	is_own: boolean;
	snapshot_id: string;
	observed_date: string;
	title: string;
	seller_name: string | null;
	price_yen: number | null;
	price_label: string | null;
	likes: number | null;
	comments_count: number | null;
	tags: string[];
	category: string | null;
	published_at: string | null;
	availability: string;
	best_rank: number | null;
	prev_best_rank: number | null;
	rank_delta: number | null;
	is_new_rank: boolean;
	likes_delta: number | null;
	weekly_likes_delta: number | null;
	likes_growth_rate: number | null;
	new_item_velocity: number | null;
	attention_score: number;
	is_baseline_week: boolean;
};

export type PriceBandStats = {
	paid_count: number;
	free_count: number;
	unknown_price_count: number;
	free_ratio: number | null;
	median_yen: number | null;
	q1_yen: number | null;
	q3_yen: number | null;
	min_yen: number | null;
	max_yen: number | null;
};

export type TagTrendEntry = {
	tag: string;
	count: number;
	prev_count: number;
	delta: number;
};

export type RankingsResult = {
	platform: string;
	week: string;
	previous_week: string;
	topic: string | null;
	is_baseline_week: boolean;
	competitors: RankedMarketItem[];
	own_items: RankedMarketItem[];
	trending: RankedMarketItem[];
	cumulative_popular: RankedMarketItem[];
	new_arrivals: RankedMarketItem[];
	price_bands: {
		overall: PriceBandStats;
		by_type: Record<string, PriceBandStats>;
	};
	tag_trends: TagTrendEntry[];
	quality: {
		queries_done: number;
		queries_total: number;
		query_completion_rate: number | null;
		likes_coverage_rate: number | null;
		total_relevant_items: number;
	};
};

const PURPOSE_KEYWORDS = [
	"農",
	"作業日誌",
	"防除",
	"個人事業",
	"収支",
	"請求書",
	"家計",
	"NISA",
	"確定申告",
	"資産",
];
const FORMAT_KEYWORDS = [
	"テンプレート",
	"テンプレ",
	"スプレッドシート",
	"Notion",
	"Excel",
	"エクセル",
	"シート",
];

function computeRelevancePoints(title: string, tags: string[]): number {
	const haystack = `${title} ${tags.join(" ")}`;
	const hasPurpose = PURPOSE_KEYWORDS.some((kw) => haystack.includes(kw));
	const hasFormat = FORMAT_KEYWORDS.some((kw) =>
		haystack.toLowerCase().includes(kw.toLowerCase()),
	);
	return hasPurpose && hasFormat ? 30 : 15;
}

function quantile(sorted: number[], p: number): number | null {
	if (sorted.length === 0) return null;
	if (sorted.length === 1) return sorted[0];
	const idx = (sorted.length - 1) * p;
	const lo = Math.floor(idx);
	const hi = Math.ceil(idx);
	if (lo === hi) return sorted[lo];
	return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo));
}

function calcPriceBand(items: { price_yen: number | null }[]): PriceBandStats {
	const paid: number[] = [];
	let freeCount = 0;
	let unknownCount = 0;
	for (const it of items) {
		if (it.price_yen === null || it.price_yen === undefined) {
			unknownCount += 1;
		} else if (it.price_yen === 0) {
			freeCount += 1;
		} else {
			paid.push(it.price_yen);
		}
	}
	paid.sort((a, b) => a - b);
	const knownTotal = paid.length + freeCount;
	return {
		paid_count: paid.length,
		free_count: freeCount,
		unknown_price_count: unknownCount,
		free_ratio: knownTotal > 0 ? Math.round((freeCount / knownTotal) * 1000) / 1000 : null,
		median_yen: quantile(paid, 0.5),
		q1_yen: quantile(paid, 0.25),
		q3_yen: quantile(paid, 0.75),
		min_yen: paid.length > 0 ? paid[0] : null,
		max_yen: paid.length > 0 ? paid[paid.length - 1] : null,
	};
}

function percentileScore(values: number[], target: number): number {
	if (values.length === 0) return 0;
	if (values.length === 1) return 50;
	let below = 0;
	let equal = 0;
	for (const v of values) {
		if (v < target) below += 1;
		else if (v === target) equal += 1;
	}
	const rank = (below + 0.5 * (equal - 1)) / (values.length - 1);
	return Math.round(Math.max(0, Math.min(1, rank)) * 50);
}

type RawSnapJoin = {
	snapshot_id: string;
	item_id: string;
	platform: string;
	external_id: string;
	item_type: string;
	url: string;
	is_own: boolean;
	observed_at: Date | string;
	observed_date: Date | string;
	title: string;
	seller_name: string | null;
	price_yen: number | null;
	price_label: string | null;
	likes: number | null;
	comments_count: number | null;
	tags: string[] | null;
	category: string | null;
	published_at: string | null;
	availability: string;
	rankings: SnapshotRankingEntry[];
	run_type: string;
};

export async function computeRankings(
	client: PoolClient,
	input: { platform: string; week: string; topic?: string | null },
): Promise<RankingsResult> {
	const prevWeek = previousIsoWeek(input.week);
	const curRange = isoWeekDateRange(input.week);
	const prevRange = isoWeekDateRange(prevWeek);

	let topicQueryIds: Set<string> | null = null;
	if (input.topic) {
		const qRes = await client.query<{ id: string }>(
			`SELECT id FROM market_watch_queries WHERE platform = $1 AND topic = $2`,
			[input.platform, input.topic],
		);
		topicQueryIds = new Set(qRes.rows.map((r) => r.id));
	}

	// Fetch snapshots for current week and previous week
	const fetchWeekSnaps = async (weekStr: string, range: { start: string; end: string }) => {
		const res = await client.query<RawSnapJoin>(
			`SELECT DISTINCT ON (s.item_id)
				s.id AS snapshot_id,
				s.item_id,
				i.platform,
				i.external_id,
				i.item_type,
				i.url,
				i.is_own,
				s.observed_at,
				s.observed_date,
				s.title,
				s.seller_name,
				s.price_yen,
				s.price_label,
				s.likes,
				s.comments_count,
				s.tags,
				s.category,
				s.published_at,
				s.availability,
				s.rankings,
				r.run_type
			 FROM market_snapshots s
			 JOIN market_items i ON i.id = s.item_id
			 JOIN market_research_runs r ON r.id = s.run_id
			 WHERE i.platform = $1
			   AND s.relevance = 'relevant'
			   AND (r.week = $2 OR (s.observed_date >= $3::date AND s.observed_date <= $4::date))
			 ORDER BY s.item_id, (CASE WHEN r.run_type = 'weekly' THEN 0 ELSE 1 END), s.observed_date DESC`,
			[input.platform, weekStr, range.start, range.end],
		);
		return res.rows;
	};

	const [curAll, prevAll, runRowRes] = await Promise.all([
		fetchWeekSnaps(input.week, curRange),
		fetchWeekSnaps(prevWeek, prevRange),
		client.query<{ progress: { queries_done?: number; queries_total?: number } }>(
			`SELECT progress FROM market_research_runs
			 WHERE platform = $1 AND week = $2
			 ORDER BY (CASE WHEN run_type = 'weekly' THEN 0 ELSE 1 END), updated_at DESC
			 LIMIT 1`,
			[input.platform, input.week],
		),
	]);

	const filterByTopic = (rows: RawSnapJoin[]): RawSnapJoin[] => {
		if (!topicQueryIds) return rows;
		return rows.filter((r) => {
			const ranks = Array.isArray(r.rankings) ? r.rankings : [];
			return ranks.some((rk) => topicQueryIds!.has(rk.query_id));
		});
	};

	const curRows = filterByTopic(curAll);
	const prevRows = filterByTopic(prevAll);
	const prevByItem = new Map<string, RawSnapJoin>(prevRows.map((r) => [r.item_id, r]));

	const isBaselineWeek = prevRows.length === 0;

	const bestRankOf = (rankings: SnapshotRankingEntry[]): number | null => {
		if (!Array.isArray(rankings) || rankings.length === 0) return null;
		let best: number | null = null;
		for (const rk of rankings) {
			if (topicQueryIds && !topicQueryIds.has(rk.query_id)) continue;
			if (typeof rk.rank === "number" && rk.rank >= 1) {
				if (best === null || rk.rank < best) best = rk.rank;
			}
		}
		return best;
	};

	// First pass: calculate raw metrics
	const prelim = curRows.map((row) => {
		const prev = prevByItem.get(row.item_id);
		const obsDate = toDateString(row.observed_date);
		let likesDelta: number | null = null;
		let weeklyLikesDelta: number | null = null;
		let likesGrowthRate: number | null = null;

		if (row.likes !== null && prev && prev.likes !== null) {
			const curTime = new Date(row.observed_at).getTime();
			const prevTime = new Date(prev.observed_at).getTime();
			const diffDays = (curTime - prevTime) / 86400000;
			if (diffDays >= 1 && diffDays <= 14) {
				likesDelta = row.likes - prev.likes;
				weeklyLikesDelta = Math.round(((likesDelta / diffDays) * 7) * 100) / 100;
				likesGrowthRate = Math.round((likesDelta / Math.max(prev.likes, 1)) * 1000) / 1000;
			}
		}

		// Rank delta (same query_id + sort)
		let rankDelta: number | null = null;
		let isNewRank = false;
		const bestRank = bestRankOf(row.rankings);
		const prevBestRank = prev ? bestRankOf(prev.rankings) : null;
		if (bestRank !== null) {
			if (prevBestRank !== null) {
				rankDelta = prevBestRank - bestRank;
			} else if (!isBaselineWeek) {
				isNewRank = true;
			}
		}

		// New item velocity (published within 30 days)
		let newItemVelocity: number | null = null;
		if (row.published_at && row.likes !== null) {
			const pubTime = new Date(row.published_at).getTime();
			const obsTime = new Date(row.observed_at).getTime();
			if (!Number.isNaN(pubTime) && !Number.isNaN(obsTime)) {
				const ageDays = (obsTime - pubTime) / 86400000;
				if (ageDays >= 0 && ageDays <= 30) {
					newItemVelocity = Math.round((row.likes / Math.max(ageDays, 1)) * 100) / 100;
				}
			}
		}

		const tags = Array.isArray(row.tags) ? row.tags : [];
		return {
			row,
			obsDate,
			tags,
			bestRank,
			prevBestRank,
			rankDelta,
			isNewRank,
			likesDelta,
			weeklyLikesDelta,
			likesGrowthRate,
			newItemVelocity,
		};
	});

	// Collect distribution for percentile (50 points)
	const compPrelim = prelim.filter((p) => !p.row.is_own);
	const metricPool = isBaselineWeek
		? compPrelim.map((p) => p.row.likes).filter((v): v is number => v !== null)
		: compPrelim.map((p) => p.weeklyLikesDelta).filter((v): v is number => v !== null);

	const scored: RankedMarketItem[] = prelim.map((p) => {
		const metricVal = isBaselineWeek ? p.row.likes : p.weeklyLikesDelta;
		const likesPts = metricVal !== null ? percentileScore(metricPool, metricVal) : 0;
		const rankPts =
			p.bestRank !== null && p.bestRank >= 1 && p.bestRank <= 20 ? 21 - p.bestRank : 0;
		const relPts = computeRelevancePoints(p.row.title, p.tags);
		const attentionScore = Math.min(100, Math.max(0, likesPts + rankPts + relPts));

		return {
			item_id: p.row.item_id,
			platform: p.row.platform,
			external_id: p.row.external_id,
			item_type: p.row.item_type,
			url: p.row.url,
			is_own: p.row.is_own,
			snapshot_id: p.row.snapshot_id,
			observed_date: p.obsDate,
			title: p.row.title,
			seller_name: p.row.seller_name,
			price_yen: p.row.price_yen,
			price_label: p.row.price_label,
			likes: p.row.likes,
			comments_count: p.row.comments_count,
			tags: p.tags,
			category: p.row.category,
			published_at: p.row.published_at,
			availability: p.row.availability,
			best_rank: p.bestRank,
			prev_best_rank: p.prevBestRank,
			rank_delta: p.rankDelta,
			is_new_rank: p.isNewRank,
			likes_delta: p.likesDelta,
			weekly_likes_delta: p.weeklyLikesDelta,
			likes_growth_rate: p.likesGrowthRate,
			new_item_velocity: p.newItemVelocity,
			attention_score: attentionScore,
			is_baseline_week: isBaselineWeek,
		};
	});

	const sortByAttention = (a: RankedMarketItem, b: RankedMarketItem) =>
		b.attention_score - a.attention_score ||
		(b.weekly_likes_delta ?? -Infinity) - (a.weekly_likes_delta ?? -Infinity) ||
		(b.likes ?? -1) - (a.likes ?? -1);

	const competitors = scored.filter((s) => !s.is_own).sort(sortByAttention);
	const ownItems = scored.filter((s) => s.is_own).sort(sortByAttention);

	const trending = [...competitors]
		.sort(
			(a, b) =>
				(b.weekly_likes_delta ?? -Infinity) - (a.weekly_likes_delta ?? -Infinity) ||
				b.attention_score - a.attention_score,
		)
		.slice(0, 20);

	const cumulativePopular = [...competitors]
		.sort((a, b) => (b.likes ?? -1) - (a.likes ?? -1))
		.slice(0, 20);

	const newArrivals = competitors
		.filter((s) => s.new_item_velocity !== null)
		.sort((a, b) => (b.new_item_velocity ?? -1) - (a.new_item_velocity ?? -1))
		.slice(0, 20);

	// Price bands by item_type
	const byType: Record<string, PriceBandStats> = {};
	const groupedByType = new Map<string, RankedMarketItem[]>();
	for (const item of competitors) {
		const list = groupedByType.get(item.item_type) ?? [];
		list.push(item);
		groupedByType.set(item.item_type, list);
	}
	for (const [type, list] of groupedByType.entries()) {
		byType[type] = calcPriceBand(list);
	}

	// Tag trends
	const curTagCounts = new Map<string, number>();
	for (const item of competitors) {
		for (const t of item.tags) curTagCounts.set(t, (curTagCounts.get(t) ?? 0) + 1);
	}
	const prevTagCounts = new Map<string, number>();
	for (const row of prevRows) {
		if (row.is_own) continue;
		for (const t of Array.isArray(row.tags) ? row.tags : []) {
			prevTagCounts.set(t, (prevTagCounts.get(t) ?? 0) + 1);
		}
	}
	const tagTrends: TagTrendEntry[] = Array.from(curTagCounts.entries())
		.map(([tag, count]) => {
			const prevCount = prevTagCounts.get(tag) ?? 0;
			return { tag, count, prev_count: prevCount, delta: count - prevCount };
		})
		.sort((a, b) => b.count - a.count || b.delta - a.delta)
		.slice(0, 30);

	// Quality metrics
	const runProg = runRowRes.rows[0]?.progress ?? {};
	const queriesDone = Number(runProg.queries_done ?? 0);
	const queriesTotal = Number(runProg.queries_total ?? 0);
	const withLikes = scored.filter((s) => s.likes !== null).length;

	return {
		platform: input.platform,
		week: input.week,
		previous_week: prevWeek,
		topic: input.topic ?? null,
		is_baseline_week: isBaselineWeek,
		competitors,
		own_items: ownItems,
		trending,
		cumulative_popular: cumulativePopular,
		new_arrivals: newArrivals,
		price_bands: {
			overall: calcPriceBand(competitors),
			by_type: byType,
		},
		tag_trends: tagTrends,
		quality: {
			queries_done: queriesDone,
			queries_total: queriesTotal,
			query_completion_rate:
				queriesTotal > 0 ? Math.round((queriesDone / queriesTotal) * 1000) / 1000 : null,
			likes_coverage_rate:
				scored.length > 0 ? Math.round((withLikes / scored.length) * 1000) / 1000 : null,
			total_relevant_items: scored.length,
		},
	};
}

/** 商品化候補スコア（0〜100）: 需要40 + 適合20 + 差別化20 + 作りやすさ20 */
export async function computeOpportunityScore(
	client: PoolClient,
	evidence: OpportunityEvidence[],
	assessment: OpportunityAssessment,
): Promise<{ score: number; score_detail: Record<string, unknown> }> {
	const fitPts = Math.round((Math.max(0, Math.min(5, assessment.fit)) / 5) * 20);
	const diffPts = Math.round((Math.max(0, Math.min(5, assessment.differentiation)) / 5) * 20);
	const easePts = Math.round((Math.max(0, Math.min(5, assessment.ease)) / 5) * 20);

	// Look up evidence snapshots to estimate demand score (0-40)
	const snapIds = evidence
		.map((e) => e.snapshot_id)
		.filter((v): v is string => typeof v === "string" && v.length > 0);

	let demandPts = 0;
	const evidenceScores: number[] = [];

	if (snapIds.length > 0) {
		const snapRes = await client.query<{
			id: string;
			likes: number | null;
			title: string;
			tags: string[] | null;
			rankings: SnapshotRankingEntry[];
		}>(
			`SELECT id, likes, title, tags, rankings FROM market_snapshots WHERE id = ANY($1::text[])`,
			[snapIds],
		);
		for (const s of snapRes.rows) {
			const likesVal = s.likes ?? 0;
			// Scale likes to 0-50 attention component heuristically when snapshot-level
			const likesPart = Math.min(50, Math.round(Math.log10(likesVal + 1) * 25));
			let bestRank: number | null = null;
			for (const rk of Array.isArray(s.rankings) ? s.rankings : []) {
				if (typeof rk.rank === "number" && rk.rank >= 1) {
					if (bestRank === null || rk.rank < bestRank) bestRank = rk.rank;
				}
			}
			const rankPart = bestRank !== null && bestRank <= 20 ? 21 - bestRank : 0;
			const relPart = computeRelevancePoints(s.title, Array.isArray(s.tags) ? s.tags : []);
			evidenceScores.push(Math.min(100, likesPart + rankPart + relPart));
		}
	}

	if (evidenceScores.length > 0) {
		evidenceScores.sort((a, b) => b - a);
		const top3 = evidenceScores.slice(0, 3);
		const avg = top3.reduce((acc, v) => acc + v, 0) / top3.length;
		demandPts = Math.round((avg / 100) * 40);
	}

	const score = Math.min(100, Math.max(0, demandPts + fitPts + diffPts + easePts));
	return {
		score,
		score_detail: {
			demand: demandPts,
			fit: fitPts,
			differentiation: diffPts,
			ease: easePts,
			evidence_attention_scores: evidenceScores.slice(0, 3),
		},
	};
}
