import { notifyOps } from "@/lib/ops-alerts";
import { getBoundEnv } from "@/lib/db";
import { LOCAL_SOURCE, recordAutomationRun } from "@/lib/automation-ingest";

/** 記事ではない /blog/ 配下のパス（一覧の絞り込み・シリーズ・ページ送りなど） */
const RESERVED_BLOG_SLUGS = new Set(["page", "category", "tag", "tags", "series", "feed", "rss"]);

/**
 * 一覧 HTML から記事の slug を拾う。
 * /blog/<slug> と /blog/<slug>/ だけを記事とし、/blog/series/<id> のような下の階層は含めない。
 */
export function slugsFromHtml(html: string): Set<string> {
	const found = new Set<string>();
	const pattern = /\/blog\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?(?=["'#?\s>]|$)/g;
	for (const match of html.matchAll(pattern)) {
		const slug = match[1];
		if (slug && !RESERVED_BLOG_SLUGS.has(slug)) found.add(slug);
	}
	return found;
}

export function diffPublishedSlugs(site: ReadonlySet<string>, published: ReadonlySet<string>) {
	const missingOnSite = [...published].filter((slug) => !site.has(slug)).sort();
	const missingInDb = [...site].filter((slug) => !published.has(slug)).sort();
	return { missingOnSite, missingInDb };
}

export type ReconcileTarget = {
	destination: "studiofoods_hp" | "agri_lp";
	label: string;
	indexUrl: string;
};

export type TargetResult = {
	destination: string;
	label: string;
	indexUrl: string;
	siteCount?: number;
	publishedCount?: number;
	missingOnSite?: string[];
	missingInDb?: string[];
	error?: string;
};

export const DEFAULT_AGRI_INDEX_URL = "https://agrinext.work/blog/";

/** 照合先。studiofoods HP は BLOG_PUBLIC_INDEX_URL、農業日誌アプリLP は BLOG_AGRI_INDEX_URL（未設定なら既定値） */
export function reconcileTargets(env: {
	BLOG_PUBLIC_INDEX_URL?: string;
	BLOG_AGRI_INDEX_URL?: string;
}): { targets: ReconcileTarget[]; missing: string[] } {
	const targets: ReconcileTarget[] = [];
	const missing: string[] = [];
	const hp = env.BLOG_PUBLIC_INDEX_URL?.trim();
	if (hp) {
		targets.push({ destination: "studiofoods_hp", label: "スタジオフーズHP", indexUrl: hp });
	} else {
		missing.push("BLOG_PUBLIC_INDEX_URL");
	}
	const agri = env.BLOG_AGRI_INDEX_URL?.trim() || DEFAULT_AGRI_INDEX_URL;
	targets.push({ destination: "agri_lp", label: "農業日誌アプリLP", indexUrl: agri });
	return { targets, missing };
}

async function reconcileTarget(
	db: D1Database,
	target: ReconcileTarget,
): Promise<TargetResult> {
	const base = { destination: target.destination, label: target.label, indexUrl: target.indexUrl };
	try {
		// 末尾スラッシュの有無による 307/308 などは fetch が自動で追う
		const response = await fetch(target.indexUrl, {
			redirect: "follow",
			signal: AbortSignal.timeout(15000),
		});
		if (!response.ok) {
			throw new Error(`本番一覧の取得に失敗しました (${response.status})`);
		}
		const site = slugsFromHtml(await response.text());
		if (site.size === 0) {
			throw new Error("本番一覧から記事のリンクを拾えませんでした（照合先 URL を確認してください）");
		}
		const { results } = await db
			.prepare(`SELECT slug FROM blog_posts WHERE status = 'published' AND destination = ?`)
			.bind(target.destination)
			.all<{ slug: string }>();
		const published = new Set((results ?? []).map((row) => row.slug));
		const diff = diffPublishedSlugs(site, published);
		return { ...base, siteCount: site.size, publishedCount: published.size, ...diff };
	} catch (error) {
		return { ...base, error: error instanceof Error ? error.message : String(error) };
	}
}

/**
 * @automation
 * id: blog-status-reconcile
 * name: 本番ブログと記事ステータスの照合
 * runner: program
 * status: active
 * trigger: systemd timer（1時間ごと）
 * summary: 掲載先ごとに、本番一覧の slug と blog_posts の published を突き合わせ、差があれば掲示板へ通知する（スタジオフーズHP と 農業日誌アプリLP）。
 * location: scripts/run-cron.ts → runBlogStatusReconcile
 * href: /board
 */
export async function runBlogStatusReconcile() {
	const env = await getBoundEnv();
	const startedAt = new Date().toISOString();
	const { targets, missing } = reconcileTargets({
		BLOG_PUBLIC_INDEX_URL: process.env.BLOG_PUBLIC_INDEX_URL,
		BLOG_AGRI_INDEX_URL: process.env.BLOG_AGRI_INDEX_URL,
	});
	if (missing.length > 0) {
		await recordAutomationRun(env.DB, {
			source: LOCAL_SOURCE,
			automationId: "blog-status-reconcile",
			ok: false,
			startedAt,
			finishedAt: new Date().toISOString(),
			error: `${missing.join(", ")} が未設定です`,
		});
		await notifyOps(env.DB, {
			kind: "reconcile_unconfigured",
			message: "本番照合の URL が未設定です",
		});
		return;
	}

	const results: TargetResult[] = [];
	for (const target of targets) {
		results.push(await reconcileTarget(env.DB, target));
	}
	const failed = results.filter((result) => result.error);
	const drifted = results.filter(
		(result) => (result.missingOnSite?.length ?? 0) > 0 || (result.missingInDb?.length ?? 0) > 0,
	);

	for (const result of drifted) {
		await notifyOps(env.DB, {
			kind: "status_drift",
			message: `本番一覧と記事ステータスに差があります（${result.label}）`,
			detail: {
				destination: result.destination,
				missingOnSite: result.missingOnSite,
				missingInDb: result.missingInDb,
			},
		});
	}
	if (failed.length > 0) {
		await notifyOps(env.DB, {
			kind: "status_drift",
			message: "本番照合に失敗しました",
			detail: { targets: failed.map((result) => ({ label: result.label, error: result.error })) },
		});
	}

	const problems = [
		...drifted.map((result) => `${result.label}: 差あり`),
		...failed.map((result) => `${result.label}: ${result.error}`),
	];
	await recordAutomationRun(env.DB, {
		source: LOCAL_SOURCE,
		automationId: "blog-status-reconcile",
		ok: problems.length === 0,
		startedAt,
		finishedAt: new Date().toISOString(),
		error: problems.join("; ").slice(0, 2000) || null,
		meta: { targets: results },
	});
}
