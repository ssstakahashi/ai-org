import type { PoolClient } from "pg";
import { newId } from "@/lib/ids";
import { jstDateFromDate, uiBaseUrl } from "@/lib/sales-market-types";

export async function insertAuditLog(
	client: PoolClient,
	input: {
		actor: string;
		action: string;
		target_type: string;
		target_id: string;
		before_data?: unknown;
		after_data?: unknown;
		request_id?: string | null;
	},
): Promise<void> {
	await client.query(
		`INSERT INTO sales_audit_log
			(id, actor, action, target_type, target_id, before_data, after_data, request_id)
		 VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8)`,
		[
			newId("saud"),
			input.actor,
			input.action,
			input.target_type,
			input.target_id,
			input.before_data === undefined ? null : JSON.stringify(input.before_data),
			input.after_data === undefined ? null : JSON.stringify(input.after_data),
			input.request_id ?? null,
		],
	);
}

export async function insertOpsAlertPg(
	client: PoolClient,
	input: { kind: string; message: string; detail?: unknown },
): Promise<void> {
	const hourAgo = new Date(Date.now() - 60 * 60 * 1000)
		.toISOString()
		.replace("T", " ")
		.slice(0, 19);
	const recent = await client.query<{ id: string }>(
		`SELECT id FROM ops_alerts WHERE kind = $1 AND message = $2 AND created_at > $3 LIMIT 1`,
		[input.kind, input.message, hourAgo],
	);
	if (recent.rowCount && recent.rowCount > 0) return;

	await client.query(
		`INSERT INTO ops_alerts (id, kind, message, detail_json) VALUES ($1, $2, $3, $4)`,
		[newId("alert"), input.kind, input.message, JSON.stringify(input.detail ?? {})],
	);
}

function todayEndAtJst(): string {
	return `${jstDateFromDate(new Date())} 23:59`;
}

function todayStartAtJst(): string {
	return `${jstDateFromDate(new Date())} 09:00`;
}

function appNowUtcString(): string {
	return new Date().toISOString().replace("T", " ").slice(0, 19);
}

async function ensureEmpCeoExists(client: PoolClient): Promise<boolean> {
	const res = await client.query<{ id: string }>(
		`SELECT id FROM employees WHERE id = 'emp-ceo' LIMIT 1`,
	);
	return Boolean(res.rowCount && res.rowCount > 0);
}

async function upsertTaskLinks(
	client: PoolClient,
	taskId: string,
	links: { url: string; label: string }[],
): Promise<void> {
	const existing = await client.query<{ url: string }>(
		`SELECT url FROM task_links WHERE task_id = $1`,
		[taskId],
	);
	const seen = new Set(existing.rows.map((r) => r.url));
	let order = existing.rows.length;
	for (const link of links) {
		if (!link.url || seen.has(link.url)) continue;
		seen.add(link.url);
		await client.query(
			`INSERT INTO task_links (id, task_id, url, label, sort_order, created_at)
			 VALUES ($1, $2, $3, $4, $5, $6)`,
			[newId("tlink"), taskId, link.url, link.label, order++, appNowUtcString()],
		);
	}
}

/**
 * 週次レビュー確認タスク（task_sales_review_{week}）を作成または更新する。
 * 同じ週に未完了タスクがあれば更新し、完了済みしかなければ追番 (-2, -3...) で作成する。
 */
export async function upsertSalesReviewTask(
	client: PoolClient,
	week: string,
): Promise<string | null> {
	if (!(await ensureEmpCeoExists(client))) return null;

	const [oppCountRes, revCountRes] = await Promise.all([
		client.query<{ cnt: string }>(
			`SELECT COUNT(*)::text AS cnt FROM market_opportunities WHERE status = 'proposed'`,
		),
		client.query<{ cnt: string }>(
			`SELECT COUNT(*)::text AS cnt FROM sales_listing_revisions WHERE status = 'proposed'`,
		),
	]);
	const oppCount = Number(oppCountRes.rows[0]?.cnt ?? 0);
	const revCount = Number(revCountRes.rows[0]?.cnt ?? 0);

	const base = uiBaseUrl();
	const links = [
		{ url: `${base}/sales`, label: "販売・市場調査ダッシュボード" },
		{ url: `${base}/sales/reports/${week}`, label: `週報（${week}）` },
		{ url: `${base}/sales/opportunities`, label: `商品化候補（${oppCount}件）` },
	];

	const body = [
		`【要確認】BOOTH・note 週次レビュー（${week}）`,
		`- 未審査の商品化候補: ${oppCount}件`,
		`- 未審査の改訂案: ${revCount}件`,
		"",
		"確認リンク:",
		...links.map((l) => `- ${l.label}: ${l.url}`),
	].join("\n");

	const baseId = `task_sales_review_${week}`;
	const existingRes = await client.query<{ id: string; status: string }>(
		`SELECT id, status FROM tasks WHERE id = $1 OR id LIKE $2 ORDER BY created_at DESC`,
		[baseId, `${baseId}-%`],
	);

	const openTask = existingRes.rows.find((r) => r.status !== "done");
	const nowStr = appNowUtcString();
	if (openTask) {
		await client.query(
			`UPDATE tasks SET body = $1, updated_at = $2 WHERE id = $3`,
			[body, nowStr, openTask.id],
		);
		await upsertTaskLinks(client, openTask.id, links);
		return openTask.id;
	}

	let nextId = baseId;
	if (existingRes.rows.length > 0) {
		const used = new Set(existingRes.rows.map((r) => r.id));
		let seq = 2;
		while (used.has(`${baseId}-${seq}`)) seq += 1;
		nextId = `${baseId}-${seq}`;
	}

	await client.query(
		`INSERT INTO tasks
			(id, employee_id, title, body, status, start_at, end_at, notes, created_at, updated_at)
		 VALUES ($1, 'emp-ceo', $2, $3, 'approved', $4, $5, '', $6, $6)`,
		[
			nextId,
			`【要確認】BOOTH・note 週次レビュー（${week}）`,
			body,
			todayStartAtJst(),
			todayEndAtJst(),
			nowStr,
		],
	);
	await upsertTaskLinks(client, nextId, links);
	return nextId;
}

/** すべての未審査候補・改訂案が解消されたら未完了の週次レビュータスクを done にする */
export async function completeSalesReviewTasksIfResolved(client: PoolClient): Promise<void> {
	const [oppRes, revRes] = await Promise.all([
		client.query<{ cnt: string }>(
			`SELECT COUNT(*)::text AS cnt FROM market_opportunities WHERE status = 'proposed'`,
		),
		client.query<{ cnt: string }>(
			`SELECT COUNT(*)::text AS cnt FROM sales_listing_revisions WHERE status = 'proposed'`,
		),
	]);
	if (Number(oppRes.rows[0]?.cnt ?? 0) > 0 || Number(revRes.rows[0]?.cnt ?? 0) > 0) {
		return;
	}
	await client.query(
		`UPDATE tasks SET status = 'done', updated_at = $1
		 WHERE id LIKE 'task_sales_review_%' AND status <> 'done'`,
		[appNowUtcString()],
	);
}

/** 調査中断・失敗・遅延タスク（task_sales_issue_{run_id}）を冪等に作成・更新 */
export async function upsertSalesIssueTask(
	client: PoolClient,
	input: { runId: string; platform: string; week: string; status: string; reason: string },
): Promise<string | null> {
	if (!(await ensureEmpCeoExists(client))) return null;
	const taskId = `task_sales_issue_${input.runId}`;
	const base = uiBaseUrl();
	const runUrl = `${base}/sales/research/${encodeURIComponent(input.runId)}`;
	const title = `【要確認】市場調査の中断・遅延（${input.runId}）`;
	const body = [
		`対象調査回: ${input.runId}（${input.platform} / ${input.week}）`,
		`状態: ${input.status}`,
		`原因・詳細: ${input.reason}`,
		`確認URL: ${runUrl}`,
	].join("\n");
	const nowStr = appNowUtcString();

	const existing = await client.query<{ id: string }>(
		`SELECT id FROM tasks WHERE id = $1`,
		[taskId],
	);
	if (existing.rowCount && existing.rowCount > 0) {
		await client.query(
			`UPDATE tasks SET title = $1, body = $2, updated_at = $3 WHERE id = $4`,
			[title, body, nowStr, taskId],
		);
	} else {
		await client.query(
			`INSERT INTO tasks
				(id, employee_id, title, body, status, start_at, end_at, notes, created_at, updated_at)
			 VALUES ($1, 'emp-ceo', $2, $3, 'approved', $4, $5, '', $6, $6)`,
			[taskId, title, body, todayStartAtJst(), todayEndAtJst(), nowStr],
		);
	}
	await upsertTaskLinks(client, taskId, [{ url: runUrl, label: `調査回 ${input.runId}` }]);
	return taskId;
}

/** 公開内容の食い違いタスク（task_sales_drift_{listing_id}_{week}）を冪等に作成・更新 */
export async function upsertSalesDriftTask(
	client: PoolClient,
	input: { listingId: string; week: string; diffs: string[] },
): Promise<string | null> {
	if (!(await ensureEmpCeoExists(client))) return null;
	const taskId = `task_sales_drift_${input.listingId}_${input.week}`;
	const base = uiBaseUrl();
	const listingUrl = `${base}/sales/listings/${encodeURIComponent(input.listingId)}`;
	const title = `【要確認】公開内容とai-orgの差分（${input.listingId}）`;
	const body = [
		`対象出品: ${input.listingId}（${input.week}）`,
		"検出された差分:",
		...input.diffs.map((d) => `- ${d}`),
		`確認URL: ${listingUrl}`,
	].join("\n");
	const nowStr = appNowUtcString();

	const existing = await client.query<{ id: string }>(
		`SELECT id FROM tasks WHERE id = $1`,
		[taskId],
	);
	if (existing.rowCount && existing.rowCount > 0) {
		await client.query(
			`UPDATE tasks SET body = $1, updated_at = $2 WHERE id = $3`,
			[body, nowStr, taskId],
		);
	} else {
		await client.query(
			`INSERT INTO tasks
				(id, employee_id, title, body, status, start_at, end_at, notes, created_at, updated_at)
			 VALUES ($1, 'emp-ceo', $2, $3, 'approved', $4, $5, '', $6, $6)`,
			[taskId, title, body, todayStartAtJst(), todayEndAtJst(), nowStr],
		);
	}
	await upsertTaskLinks(client, taskId, [{ url: listingUrl, label: `出品 ${input.listingId}` }]);
	return taskId;
}

/** 承認済み商品化候補をネタ帳（blog_ideas, topic=sidebusiness）へ冪等登録 */
export async function registerOpportunityToBlogIdeas(
	client: PoolClient,
	opp: {
		id: string;
		title: string;
		hypothesis: string;
		target_platforms: string[];
		proposed_price_yen: Record<string, number>;
	},
): Promise<string> {
	const externalId = `sales/opportunity/${opp.id}`;
	const existing = await client.query<{ id: string }>(
		`SELECT id FROM blog_ideas WHERE external_id = $1 LIMIT 1`,
		[externalId],
	);
	if (existing.rows[0]?.id) return existing.rows[0].id;

	const id = newId("idea");
	const nowStr = appNowUtcString();
	const details = [
		{ label: "商品化候補ID", value: opp.id },
		{ label: "想定販売先", value: opp.target_platforms.join(", ") },
		{ label: "提案価格", value: JSON.stringify(opp.proposed_price_yen) },
	];
	await client.query(
		`INSERT INTO blog_ideas
			(id, topic, no, title, category, summary, badge, details, external_id, created_at, updated_at)
		 VALUES ($1, 'sidebusiness', '', $2, 'デジタル商品', $3, '候補承認', $4, $5, $6, $6)`,
		[id, opp.title, opp.hypothesis, JSON.stringify(details), externalId, nowStr],
	);
	return id;
}
