import { getPool } from "@/lib/pg-db";
import { BlogRuleError } from "@/lib/blog-post-rules";
import { newId } from "@/lib/ids";
import { encodeCursor, type PageQuery } from "@/lib/api-v1/http";
import {
	AVAILABILITY_VALUES,
	ISO_WEEK_RE,
	MARKET_ITEM_TYPES,
	OPPORTUNITY_EFFORTS,
	OPPORTUNITY_KINDS,
	OPPORTUNITY_STATUSES,
	RELEVANCE_VALUES,
	RUN_STAGES,
	RUN_STATUSES,
	RUN_TYPES,
	SALES_TOPICS,
	SLUG_ID_RE,
	SNAPSHOT_SOURCES,
	WATCH_FREQUENCIES,
	WATCH_METHODS,
	jstDateFromDate,
	jstIsoWeek,
	normalizeTags,
	rejectUnknownKeys,
	stableJsonEqual,
	throwValidation,
	toDateString,
	toIsoString,
	uiBaseUrl,
	validatePlatformUrlAndId,
	type Availability,
	type FieldValidationError,
	type MarketItemRow,
	type MarketItemType,
	type MarketOpportunityRow,
	type MarketResearchRunRow,
	type MarketSnapshotRow,
	type MarketWatchQueryRow,
	type MarketWeeklyReportRow,
	type OpportunityAssessment,
	type OpportunityEffort,
	type OpportunityEvidence,
	type OpportunityKind,
	type OpportunityStatus,
	type PlatformConstraints,
	type Relevance,
	type RunErrorEntry,
	type RunStage,
	type RunStatus,
	type RunType,
	type SalesPlatformRow,
	type SalesTopic,
	type SnapshotRankingEntry,
	type SnapshotSource,
	type WatchFrequency,
	type WatchMethod,
} from "@/lib/sales-market-types";
import {
	completeSalesReviewTasksIfResolved,
	insertAuditLog,
	insertOpsAlertPg,
	registerOpportunityToBlogIdeas,
	upsertSalesDriftTask,
	upsertSalesIssueTask,
	upsertSalesReviewTask,
} from "@/lib/sales-market-ledger";
import { computeOpportunityScore, computeRankings } from "@/lib/sales-market-analytics";

const LEASE_MS = 30 * 60 * 1000;

function formatRunRow(row: MarketResearchRunRow) {
	return {
		...row,
		started_at: toIsoString(row.started_at),
		heartbeat_at: toIsoString(row.heartbeat_at),
		finished_at: row.finished_at ? toIsoString(row.finished_at) : null,
		created_at: toIsoString(row.created_at),
		updated_at: toIsoString(row.updated_at),
		ui_url: `${uiBaseUrl()}/sales/research/${encodeURIComponent(row.id)}`,
	};
}

function formatSnapshotRow(row: MarketSnapshotRow) {
	return {
		...row,
		observed_at: toIsoString(row.observed_at),
		observed_date: toDateString(row.observed_date),
		created_at: toIsoString(row.created_at),
		updated_at: toIsoString(row.updated_at),
	};
}

function formatItemRow(row: MarketItemRow) {
	return {
		...row,
		first_seen_at: toIsoString(row.first_seen_at),
		last_seen_at: toIsoString(row.last_seen_at),
		created_at: toIsoString(row.created_at),
		updated_at: toIsoString(row.updated_at),
	};
}

function formatOpportunityRow(row: MarketOpportunityRow) {
	return {
		...row,
		created_at: toIsoString(row.created_at),
		updated_at: toIsoString(row.updated_at),
	};
}

export async function getMarketResearchConfig(platform: string) {
	const pool = getPool();
	const platRes = await pool.query<SalesPlatformRow>(
		`SELECT * FROM sales_platforms WHERE code = $1`,
		[platform],
	);
	const plat = platRes.rows[0];
	if (!plat) {
		throw new BlogRuleError(404, "not_found", `プラットフォーム ${platform} が見つかりません`);
	}

	const [queriesRes, watchedRes, ownListingsRes] = await Promise.all([
		pool.query<MarketWatchQueryRow>(
			`SELECT * FROM market_watch_queries WHERE platform = $1 AND enabled = TRUE ORDER BY id`,
			[platform],
		),
		pool.query<MarketItemRow>(
			`SELECT * FROM market_items
			 WHERE platform = $1 AND watch = TRUE AND is_own = FALSE
			 ORDER BY last_seen_at DESC
			 LIMIT 30`,
			[platform],
		),
		pool.query(
			`SELECT id, product_id, platform, listing_type, external_id, url, status, version, current_revision_id, published_revision_id
			 FROM sales_listings
			 WHERE platform = $1 AND status IN ('published', 'draft')
			 ORDER BY id`,
			[platform],
		),
	]);

	return {
		platform: {
			code: plat.code,
			name: plat.name,
			enabled: plat.enabled,
			constraints: plat.constraints,
		},
		watch_queries: queriesRes.rows,
		watched_competitors: watchedRes.rows.map(formatItemRow),
		own_listings: ownListingsRes.rows,
		collection_rules: plat.constraints?.collection_rules ?? {},
	};
}

export async function upsertWatchQuery(
	id: string,
	raw: Record<string, unknown>,
	actor: string,
	requestId: string,
) {
	const errors: FieldValidationError[] = [];
	if (!SLUG_ID_RE.test(id)) {
		errors.push({ field: "id", message: "ID の形式が不正です" });
	}
	errors.push(
		...rejectUnknownKeys(raw, [
			"platform",
			"topic",
			"query",
			"method",
			"url",
			"sorts",
			"frequency",
			"top_n",
			"enabled",
		]),
	);
	const platform = typeof raw.platform === "string" ? raw.platform.trim() : "";
	const topic = typeof raw.topic === "string" ? raw.topic.trim() : "";
	const query = typeof raw.query === "string" ? raw.query.trim() : "";
	const method = typeof raw.method === "string" ? raw.method.trim() : "";
	const url = typeof raw.url === "string" ? raw.url.trim() : "";
	const frequency =
		typeof raw.frequency === "string" && raw.frequency.trim() ? raw.frequency.trim() : "weekly";
	const topN = raw.top_n === undefined ? 20 : Number(raw.top_n);
	const enabled = raw.enabled === undefined ? true : Boolean(raw.enabled);
	const sorts = Array.isArray(raw.sorts)
		? raw.sorts.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
		: [];

	if (!platform) errors.push({ field: "platform", message: "必須です" });
	if (!(SALES_TOPICS as readonly string[]).includes(topic)) {
		errors.push({ field: "topic", message: `${SALES_TOPICS.join(" / ")} のいずれかです` });
	}
	if (!query) errors.push({ field: "query", message: "必須です" });
	if (!(WATCH_METHODS as readonly string[]).includes(method)) {
		errors.push({ field: "method", message: `${WATCH_METHODS.join(" / ")} のいずれかです` });
	}
	if (!url) errors.push({ field: "url", message: "必須です" });
	else {
		try {
			new URL(url);
		} catch {
			errors.push({ field: "url", message: "URL の形式が不正です" });
		}
	}
	if (sorts.length === 0) errors.push({ field: "sorts", message: "1件以上の配列が必要です" });
	if (!(WATCH_FREQUENCIES as readonly string[]).includes(frequency)) {
		errors.push({ field: "frequency", message: "weekly または monthly です" });
	}
	if (!Number.isInteger(topN) || topN < 1 || topN > 200) {
		errors.push({ field: "top_n", message: "1〜200 の整数です" });
	}
	if (errors.length > 0) throwValidation(errors);

	const pool = getPool();
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		const platCheck = await client.query<{ code: string }>(
			`SELECT code FROM sales_platforms WHERE code = $1`,
			[platform],
		);
		if (!platCheck.rowCount) {
			throw new BlogRuleError(400, "validation", `未知のプラットフォーム: ${platform}`, {
				fields: [{ field: "platform", message: "存在しないプラットフォームです" }],
			});
		}
		const prevRes = await client.query<MarketWatchQueryRow>(
			`SELECT * FROM market_watch_queries WHERE id = $1 FOR UPDATE`,
			[id],
		);
		const prev = prevRes.rows[0] ?? null;
		let saved: MarketWatchQueryRow;
		if (prev) {
			const upd = await client.query<MarketWatchQueryRow>(
				`UPDATE market_watch_queries
				 SET platform = $1, topic = $2, query = $3, method = $4, url = $5,
				     sorts = $6::jsonb, frequency = $7, top_n = $8, enabled = $9,
				     config_version = config_version + 1, updated_at = NOW()
				 WHERE id = $10
				 RETURNING *`,
				[
					platform,
					topic as SalesTopic,
					query,
					method as WatchMethod,
					url,
					JSON.stringify(sorts),
					frequency as WatchFrequency,
					topN,
					enabled,
					id,
				],
			);
			saved = upd.rows[0];
		} else {
			const ins = await client.query<MarketWatchQueryRow>(
				`INSERT INTO market_watch_queries
					(id, platform, topic, query, method, url, sorts, frequency, top_n, enabled)
				 VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)
				 RETURNING *`,
				[
					id,
					platform,
					topic as SalesTopic,
					query,
					method as WatchMethod,
					url,
					JSON.stringify(sorts),
					frequency as WatchFrequency,
					topN,
					enabled,
				],
			);
			saved = ins.rows[0];
		}
		await insertAuditLog(client, {
			actor,
			action: prev ? "watch_query.update" : "watch_query.create",
			target_type: "market_watch_query",
			target_id: id,
			before_data: prev,
			after_data: saved,
			request_id: requestId,
		});
		await client.query("COMMIT");
		return { created: !prev, watch_query: saved };
	} catch (err) {
		await client.query("ROLLBACK");
		throw err;
	} finally {
		client.release();
	}
}

export async function putResearchRun(
	id: string,
	raw: Record<string, unknown>,
	actor: string,
	requestId: string,
) {
	const errors: FieldValidationError[] = [];
	if (!SLUG_ID_RE.test(id)) {
		errors.push({ field: "id", message: "ID の形式が不正です" });
	}
	errors.push(...rejectUnknownKeys(raw, ["platform", "week", "run_type", "worker_id"]));
	const platform = typeof raw.platform === "string" ? raw.platform.trim() : "";
	const week = typeof raw.week === "string" ? raw.week.trim() : "";
	const runType = typeof raw.run_type === "string" ? raw.run_type.trim() : "";
	const workerId = typeof raw.worker_id === "string" ? raw.worker_id.trim() : "";

	if (!platform) errors.push({ field: "platform", message: "必須です" });
	if (!ISO_WEEK_RE.test(week)) {
		errors.push({ field: "week", message: "YYYY-Www 形式の ISO 週が必要です" });
	}
	if (!(RUN_TYPES as readonly string[]).includes(runType)) {
		errors.push({ field: "run_type", message: "weekly または manual です" });
	}
	if (!workerId) errors.push({ field: "worker_id", message: "必須です" });
	if (errors.length > 0) throwValidation(errors);

	const pool = getPool();
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		const platRes = await client.query<{ code: string }>(
			`SELECT code FROM sales_platforms WHERE code = $1`,
			[platform],
		);
		if (!platRes.rowCount) {
			throw new BlogRuleError(400, "validation", `プラットフォーム ${platform} は存在しません`, {
				fields: [{ field: "platform", message: "存在しないプラットフォームです" }],
			});
		}

		const existingRes = await client.query<MarketResearchRunRow>(
			`SELECT * FROM market_research_runs WHERE id = $1 FOR UPDATE`,
			[id],
		);
		const existing = existingRes.rows[0] ?? null;
		const now = new Date();
		const expiresAt = new Date(now.getTime() + LEASE_MS).toISOString();

		if (existing) {
			if (existing.platform !== platform || existing.week !== week) {
				throw new BlogRuleError(409, "already_exists", "既存調査回の platform または week と一致しません", {
					id,
					existing_platform: existing.platform,
					existing_week: existing.week,
				});
			}
			if (existing.status === "completed") {
				await client.query("COMMIT");
				return { created: false, status: 200, run: formatRunRow(existing) };
			}
			if (existing.status === "cancelled") {
				throw new BlogRuleError(409, "run_closed", "この調査回はキャンセル済みです", { id });
			}
			const leaseWorker = existing.lease?.worker_id;
			const leaseExpires = existing.lease?.expires_at
				? new Date(existing.lease.expires_at).getTime()
				: 0;
			const leaseValid = Boolean(leaseWorker && leaseExpires > now.getTime());

			if (existing.status === "running" && leaseValid && leaseWorker !== workerId) {
				throw new BlogRuleError(409, "run_in_progress", "別のワーカーが実行中です", {
					id,
					worker_id: leaseWorker,
					expires_at: existing.lease?.expires_at,
				});
			}

			// Resume (same worker or expired lease or partial/failed)
			const upd = await client.query<MarketResearchRunRow>(
				`UPDATE market_research_runs
				 SET status = 'running',
				     stage = CASE WHEN stage = 'done' THEN 'collecting' ELSE stage END,
				     heartbeat_at = NOW(),
				     lease = $1::jsonb,
				     updated_at = NOW()
				 WHERE id = $2
				 RETURNING *`,
				[JSON.stringify({ worker_id: workerId, expires_at: expiresAt }), id],
			);
			await insertAuditLog(client, {
				actor,
				action: "research_run.resume",
				target_type: "market_research_run",
				target_id: id,
				before_data: { status: existing.status, lease: existing.lease },
				after_data: { status: upd.rows[0].status, lease: upd.rows[0].lease },
				request_id: requestId,
			});
			await client.query("COMMIT");
			return { created: false, status: 200, run: formatRunRow(upd.rows[0]) };
		}

		// Check weekly uniqueness before insert
		if (runType === "weekly") {
			const dupWeekly = await client.query<{ id: string }>(
				`SELECT id FROM market_research_runs WHERE platform = $1 AND week = $2 AND run_type = 'weekly'`,
				[platform, week],
			);
			if (dupWeekly.rowCount && dupWeekly.rowCount > 0) {
				throw new BlogRuleError(409, "already_exists", "このプラットフォーム・週の定期調査回が既に存在します", {
					existing_id: dupWeekly.rows[0].id,
				});
			}
		}

		const queriesRes = await client.query<MarketWatchQueryRow>(
			`SELECT * FROM market_watch_queries WHERE platform = $1 AND enabled = TRUE ORDER BY id`,
			[platform],
		);
		const configSnapshot = queriesRes.rows;
		const queriesTotal = configSnapshot.reduce(
			(sum, q) => sum + (Array.isArray(q.sorts) && q.sorts.length > 0 ? q.sorts.length : 1),
			0,
		);
		const progress = {
			queries_done: 0,
			queries_total: queriesTotal,
			completed_query_ids: [],
		};
		const ins = await client.query<MarketResearchRunRow>(
			`INSERT INTO market_research_runs
				(id, platform, week, run_type, status, stage, progress, config_snapshot, lease, created_by)
			 VALUES ($1, $2, $3, $4, 'running', 'collecting', $5::jsonb, $6::jsonb, $7::jsonb, $8)
			 RETURNING *`,
			[
				id,
				platform,
				week,
				runType as RunType,
				JSON.stringify(progress),
				JSON.stringify(configSnapshot),
				JSON.stringify({ worker_id: workerId, expires_at: expiresAt }),
				actor,
			],
		);
		await insertAuditLog(client, {
			actor,
			action: "research_run.create",
			target_type: "market_research_run",
			target_id: id,
			after_data: { platform, week, run_type: runType, worker_id: workerId },
			request_id: requestId,
		});
		await client.query("COMMIT");
		return { created: true, status: 201, run: formatRunRow(ins.rows[0]) };
	} catch (err) {
		await client.query("ROLLBACK");
		throw err;
	} finally {
		client.release();
	}
}

export async function patchResearchRun(
	id: string,
	raw: Record<string, unknown>,
	actor: string,
	requestId: string,
) {
	const errors: FieldValidationError[] = [];
	errors.push(
		...rejectUnknownKeys(raw, [
			"worker_id",
			"status",
			"stage",
			"progress",
			"summary",
			"errors",
		]),
	);
	const workerId = typeof raw.worker_id === "string" ? raw.worker_id.trim() : "";
	if (!workerId) errors.push({ field: "worker_id", message: "必須です" });

	const statusRaw = raw.status !== undefined ? String(raw.status).trim() : undefined;
	if (statusRaw !== undefined && !(RUN_STATUSES as readonly string[]).includes(statusRaw)) {
		errors.push({ field: "status", message: `${RUN_STATUSES.join(" / ")} のいずれかです` });
	}
	const stageRaw = raw.stage !== undefined ? String(raw.stage).trim() : undefined;
	if (stageRaw !== undefined && !(RUN_STAGES as readonly string[]).includes(stageRaw)) {
		errors.push({ field: "stage", message: `${RUN_STAGES.join(" / ")} のいずれかです` });
	}
	const summaryRaw = raw.summary !== undefined ? String(raw.summary) : undefined;
	if (summaryRaw !== undefined && summaryRaw.length > 5000) {
		errors.push({ field: "summary", message: "5,000文字以内で指定してください" });
	}
	if (raw.errors !== undefined && !Array.isArray(raw.errors)) {
		errors.push({ field: "errors", message: "配列で指定してください" });
	}
	if (errors.length > 0) throwValidation(errors);

	const pool = getPool();
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		const existingRes = await client.query<MarketResearchRunRow>(
			`SELECT * FROM market_research_runs WHERE id = $1 FOR UPDATE`,
			[id],
		);
		const existing = existingRes.rows[0];
		if (!existing) {
			throw new BlogRuleError(404, "not_found", "調査回が見つかりません");
		}
		if (existing.status === "completed" || existing.status === "cancelled") {
			throw new BlogRuleError(409, "run_closed", "完了またはキャンセル済みの調査回は更新できません");
		}
		const leaseWorker = existing.lease?.worker_id;
		const leaseExpires = existing.lease?.expires_at
			? new Date(existing.lease.expires_at).getTime()
			: 0;
		if (leaseWorker && leaseWorker !== workerId) {
			throw new BlogRuleError(409, "lease_lost", "別のワーカーがリースを保持しています", {
				holder: leaseWorker,
			});
		}
		if (leaseExpires && leaseExpires < Date.now()) {
			throw new BlogRuleError(409, "lease_lost", "リース期限が切れています。PUT で再開してください");
		}

		const nextStatus = (statusRaw as RunStatus | undefined) ?? existing.status;
		const nextStage = (stageRaw as RunStage | undefined) ?? existing.stage;
		const nextSummary = summaryRaw !== undefined ? summaryRaw : existing.summary;
		const nextErrors: RunErrorEntry[] =
			raw.errors !== undefined ? (raw.errors as RunErrorEntry[]) : existing.errors;

		const nextProgress = {
			queries_done:
				raw.progress && typeof raw.progress === "object" && "queries_done" in raw.progress
					? Number((raw.progress as Record<string, unknown>).queries_done)
					: existing.progress.queries_done,
			queries_total:
				raw.progress && typeof raw.progress === "object" && "queries_total" in raw.progress
					? Number((raw.progress as Record<string, unknown>).queries_total)
					: existing.progress.queries_total,
			completed_query_ids:
				raw.progress &&
				typeof raw.progress === "object" &&
				Array.isArray((raw.progress as Record<string, unknown>).completed_query_ids)
					? ((raw.progress as Record<string, unknown>).completed_query_ids as string[])
					: existing.progress.completed_query_ids,
		};

		const snapCountRes = await client.query<{ total: string; relevant: string }>(
			`SELECT COUNT(*)::text AS total,
			        COUNT(*) FILTER (WHERE relevance = 'relevant')::text AS relevant
			 FROM market_snapshots
			 WHERE run_id = $1 OR run_ids ? $1`,
			[id],
		);
		const savedTotal = Number(snapCountRes.rows[0]?.total ?? 0);
		const savedRelevant = Number(snapCountRes.rows[0]?.relevant ?? 0);

		if (nextStatus === "completed") {
			if (!nextSummary.trim()) {
				throwValidation([{ field: "summary", message: "完了時は summary が必須です" }]);
			}
			if (
				nextProgress.queries_total > 0 &&
				nextProgress.queries_done < nextProgress.queries_total
			) {
				throwValidation([
					{
						field: "progress",
						message: "予定された調査条件がすべて完了していないため completed にできません（partial を使用してください）",
					},
				]);
			}
		}

		const isTerminal =
			nextStatus === "completed" ||
			nextStatus === "partial" ||
			nextStatus === "failed" ||
			nextStatus === "cancelled";

		const expiresAt = new Date(Date.now() + LEASE_MS).toISOString();
		const upd = await client.query<MarketResearchRunRow>(
			`UPDATE market_research_runs
			 SET status = $1,
			     stage = $2,
			     progress = $3::jsonb,
			     summary = $4,
			     errors = $5::jsonb,
			     heartbeat_at = NOW(),
			     finished_at = CASE WHEN $6 THEN COALESCE(finished_at, NOW()) ELSE finished_at END,
			     lease = $7::jsonb,
			     updated_at = NOW()
			 WHERE id = $8
			 RETURNING *`,
			[
				nextStatus,
				isTerminal ? "done" : nextStage,
				JSON.stringify(nextProgress),
				nextSummary,
				JSON.stringify(nextErrors),
				isTerminal,
				JSON.stringify({ worker_id: workerId, expires_at: expiresAt }),
				id,
			],
		);

		let issueTaskId: string | null = null;
		if (nextStatus === "partial" || nextStatus === "failed") {
			const reason =
				nextSummary.trim() ||
				nextErrors.map((e) => `${e.code}: ${e.message}`).join(" / ") ||
				`調査が ${nextStatus} で終了しました`;
			issueTaskId = await upsertSalesIssueTask(client, {
				runId: id,
				platform: existing.platform,
				week: existing.week,
				status: nextStatus,
				reason,
			});
			await insertOpsAlertPg(client, {
				kind: "market_research_issue",
				message: `市場調査 ${id} が ${nextStatus} で終了しました`,
				detail: { run_id: id, platform: existing.platform, week: existing.week, errors: nextErrors },
			});
		}

		await insertAuditLog(client, {
			actor,
			action: "research_run.patch",
			target_type: "market_research_run",
			target_id: id,
			before_data: { status: existing.status, stage: existing.stage },
			after_data: { status: nextStatus, stage: upd.rows[0].stage, saved_snapshots: savedTotal },
			request_id: requestId,
		});
		await client.query("COMMIT");

		return {
			run: formatRunRow(upd.rows[0]),
			saved_snapshots: savedTotal,
			relevant_snapshots: savedRelevant,
			issue_task_id: issueTaskId,
		};
	} catch (err) {
		await client.query("ROLLBACK");
		throw err;
	} finally {
		client.release();
	}
}

export async function listResearchRuns(url: URL, page: PageQuery) {
	const pool = getPool();
	const filters: string[] = [];
	const binds: unknown[] = [];
	const add = (cond: string, val: unknown) => {
		binds.push(val);
		filters.push(cond.replace("?", `$${binds.length}`));
	};

	const platform = url.searchParams.get("platform")?.trim();
	const week = url.searchParams.get("week")?.trim();
	const status = url.searchParams.get("status")?.trim();
	if (platform) add("platform = ?", platform);
	if (week) add("week = ?", week);
	if (status) add("status = ?", status);
	if (page.updatedSince) add("updated_at >= ?::timestamptz", page.updatedSince);

	const countWhere = filters.length > 0 ? `WHERE ${filters.join(" AND ")}` : "";
	const countRes = await pool.query<{ cnt: string }>(
		`SELECT COUNT(*)::text AS cnt FROM market_research_runs ${countWhere}`,
		binds,
	);

	const pageFilters = [...filters];
	const pageBinds = [...binds];
	if (page.cursor) {
		pageBinds.push(page.cursor.updatedAt, page.cursor.updatedAt, page.cursor.id);
		const n = pageBinds.length;
		pageFilters.push(
			`(updated_at < $${n - 2}::timestamptz OR (updated_at = $${n - 1}::timestamptz AND id < $${n}))`,
		);
	}
	pageBinds.push(page.limit);
	const whereSql = pageFilters.length > 0 ? `WHERE ${pageFilters.join(" AND ")}` : "";
	const rowsRes = await pool.query<MarketResearchRunRow>(
		`SELECT * FROM market_research_runs ${whereSql} ORDER BY updated_at DESC, id DESC LIMIT $${pageBinds.length}`,
		pageBinds,
	);
	const runs = rowsRes.rows.map(formatRunRow);
	const last = runs[runs.length - 1];
	return {
		runs,
		total: Number(countRes.rows[0]?.cnt ?? 0),
		next_cursor:
			runs.length === page.limit && last ? encodeCursor(last.updated_at, last.id) : null,
	};
}

export async function getResearchRun(id: string) {
	const pool = getPool();
	const [runRes, snapsRes] = await Promise.all([
		pool.query<MarketResearchRunRow>(`SELECT * FROM market_research_runs WHERE id = $1`, [id]),
		pool.query<{ total: string; relevant: string; with_likes: string }>(
			`SELECT COUNT(*)::text AS total,
			        COUNT(*) FILTER (WHERE relevance = 'relevant')::text AS relevant,
			        COUNT(*) FILTER (WHERE likes IS NOT NULL)::text AS with_likes
			 FROM market_snapshots
			 WHERE run_id = $1 OR run_ids ? $1`,
			[id],
		),
	]);
	const run = runRes.rows[0];
	if (!run) {
		throw new BlogRuleError(404, "not_found", "調査回が見つかりません");
	}
	return {
		run: formatRunRow(run),
		counts: {
			total_snapshots: Number(snapsRes.rows[0]?.total ?? 0),
			relevant_snapshots: Number(snapsRes.rows[0]?.relevant ?? 0),
			with_likes: Number(snapsRes.rows[0]?.with_likes ?? 0),
		},
	};
}

type ValidatedSnapshotInput = {
	external_id: string;
	item_type: MarketItemType;
	url: string;
	observed_at: string;
	observed_date: string;
	title: string;
	seller_id: string | null;
	seller_name: string | null;
	price_yen: number | null;
	price_max_yen: number | null;
	price_label: string | null;
	likes: number | null;
	comments_count: number | null;
	tags: string[] | null;
	category: string | null;
	published_at: string | null;
	availability: Availability;
	relevance: Relevance;
	exclusion_reason: string | null;
	rankings: SnapshotRankingEntry[];
	platform_data: Record<string, unknown>;
	source: SnapshotSource;
	watch?: boolean;
};

const SNAPSHOT_ALLOWED_KEYS = [
	"external_id",
	"item_type",
	"url",
	"observed_at",
	"title",
	"seller_id",
	"seller_name",
	"price_yen",
	"price_max_yen",
	"price_label",
	"likes",
	"comments_count",
	"tags",
	"category",
	"published_at",
	"availability",
	"relevance",
	"exclusion_reason",
	"rankings",
	"platform_data",
	"source",
	"watch",
] as const;

export async function postRunSnapshots(
	runId: string,
	raw: Record<string, unknown>,
	actor: string,
	requestId: string,
	options?: { allowManualWithoutWorker?: boolean },
) {
	const topErrors: FieldValidationError[] = [];
	topErrors.push(...rejectUnknownKeys(raw, ["worker_id", "snapshots"]));
	const workerId = typeof raw.worker_id === "string" ? raw.worker_id.trim() : "";
	if (!workerId && !options?.allowManualWithoutWorker) {
		topErrors.push({ field: "worker_id", message: "必須です" });
	}
	if (!Array.isArray(raw.snapshots) || raw.snapshots.length === 0) {
		topErrors.push({ field: "snapshots", message: "1件以上の配列が必要です" });
	}
	if (Array.isArray(raw.snapshots) && raw.snapshots.length > 50) {
		throw new BlogRuleError(413, "payload_too_large", "1回のリクエストは50件以下にしてください", {
			max_items: 50,
			received: raw.snapshots.length,
		});
	}
	if (topErrors.length > 0) throwValidation(topErrors);

	const pool = getPool();
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		const runRes = await client.query<MarketResearchRunRow>(
			`SELECT * FROM market_research_runs WHERE id = $1 FOR UPDATE`,
			[runId],
		);
		const run = runRes.rows[0];
		if (!run) {
			throw new BlogRuleError(404, "not_found", "調査回が見つかりません");
		}
		if (run.status === "completed" || run.status === "cancelled") {
			throw new BlogRuleError(409, "run_closed", "完了またはキャンセル済みの調査回には保存できません");
		}
		if (!options?.allowManualWithoutWorker) {
			const leaseWorker = run.lease?.worker_id;
			const leaseExpires = run.lease?.expires_at ? new Date(run.lease.expires_at).getTime() : 0;
			if (leaseWorker && leaseWorker !== workerId) {
				throw new BlogRuleError(409, "lease_lost", "別のワーカーがリースを保持しています");
			}
			if (leaseExpires && leaseExpires < Date.now()) {
				throw new BlogRuleError(409, "lease_lost", "リース期限が切れています");
			}
		}

		const platRes = await client.query<SalesPlatformRow>(
			`SELECT * FROM sales_platforms WHERE code = $1`,
			[run.platform],
		);
		const constraints: PlatformConstraints = platRes.rows[0]?.constraints ?? {};

		// Validate ALL items before saving any
		const fieldErrors: FieldValidationError[] = [];
		const validated: ValidatedSnapshotInput[] = [];
		const rawList = raw.snapshots as unknown[];

		for (let i = 0; i < rawList.length; i += 1) {
			const prefix = `snapshots[${i}]`;
			const entry = rawList[i];
			if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
				fieldErrors.push({ field: prefix, message: "オブジェクトが必要です" });
				continue;
			}
			const obj = entry as Record<string, unknown>;
			fieldErrors.push(...rejectUnknownKeys(obj, SNAPSHOT_ALLOWED_KEYS, prefix));

			const externalId = typeof obj.external_id === "string" ? obj.external_id.trim() : "";
			const itemType = typeof obj.item_type === "string" ? obj.item_type.trim() : "";
			const rawUrl = typeof obj.url === "string" ? obj.url.trim() : "";
			const obsRaw = typeof obj.observed_at === "string" ? obj.observed_at.trim() : "";
			const title = typeof obj.title === "string" ? obj.title.trim() : "";
			const availability =
				typeof obj.availability === "string" && obj.availability.trim()
					? obj.availability.trim()
					: "available";
			const relevance = typeof obj.relevance === "string" ? obj.relevance.trim() : "";
			const source =
				typeof obj.source === "string" && obj.source.trim()
					? obj.source.trim()
					: "automated";

			if (!externalId) fieldErrors.push({ field: `${prefix}.external_id`, message: "必須です" });
			if (!(MARKET_ITEM_TYPES as readonly string[]).includes(itemType)) {
				fieldErrors.push({
					field: `${prefix}.item_type`,
					message: `${MARKET_ITEM_TYPES.join(" / ")} のいずれかです`,
				});
			}
			let normalizedUrl = rawUrl;
			if (!rawUrl) {
				fieldErrors.push({ field: `${prefix}.url`, message: "必須です" });
			} else if (externalId) {
				const check = validatePlatformUrlAndId(run.platform, externalId, rawUrl, constraints);
				if (!check.ok) {
					fieldErrors.push({ field: `${prefix}.url`, message: check.message });
				} else {
					normalizedUrl = check.normalizedUrl;
				}
			}

			let obsDateObj: Date | null = null;
			if (!obsRaw) {
				fieldErrors.push({ field: `${prefix}.observed_at`, message: "必須です" });
			} else {
				const d = new Date(obsRaw);
				if (Number.isNaN(d.getTime())) {
					fieldErrors.push({ field: `${prefix}.observed_at`, message: "ISO8601 日時が必要です" });
				} else {
					obsDateObj = d;
				}
			}
			if (!title) fieldErrors.push({ field: `${prefix}.title`, message: "必須です" });

			if (!("price_yen" in obj)) {
				fieldErrors.push({ field: `${prefix}.price_yen`, message: "必須です（不明は null）" });
			} else if (
				obj.price_yen !== null &&
				(typeof obj.price_yen !== "number" || !Number.isInteger(obj.price_yen) || obj.price_yen < 0)
			) {
				fieldErrors.push({ field: `${prefix}.price_yen`, message: "0以上の整数または null です" });
			}

			if (!("likes" in obj)) {
				fieldErrors.push({ field: `${prefix}.likes`, message: "必須です（取得不可は null）" });
			} else if (
				obj.likes !== null &&
				(typeof obj.likes !== "number" || !Number.isInteger(obj.likes) || obj.likes < 0)
			) {
				fieldErrors.push({ field: `${prefix}.likes`, message: "0以上の整数または null です" });
			}

			if (
				obj.price_max_yen !== undefined &&
				obj.price_max_yen !== null &&
				(typeof obj.price_max_yen !== "number" ||
					!Number.isInteger(obj.price_max_yen) ||
					obj.price_max_yen < 0)
			) {
				fieldErrors.push({ field: `${prefix}.price_max_yen`, message: "0以上の整数または null です" });
			}
			if (
				obj.comments_count !== undefined &&
				obj.comments_count !== null &&
				(typeof obj.comments_count !== "number" ||
					!Number.isInteger(obj.comments_count) ||
					obj.comments_count < 0)
			) {
				fieldErrors.push({ field: `${prefix}.comments_count`, message: "0以上の整数または null です" });
			}

			if (!(AVAILABILITY_VALUES as readonly string[]).includes(availability)) {
				fieldErrors.push({
					field: `${prefix}.availability`,
					message: `${AVAILABILITY_VALUES.join(" / ")} のいずれかです`,
				});
			}
			if (!(RELEVANCE_VALUES as readonly string[]).includes(relevance)) {
				fieldErrors.push({ field: `${prefix}.relevance`, message: "relevant または irrelevant です" });
			}
			if (relevance === "irrelevant" && !String(obj.exclusion_reason ?? "").trim()) {
				fieldErrors.push({
					field: `${prefix}.exclusion_reason`,
					message: "irrelevant の場合は除外理由が必要です",
				});
			}
			if (!(SNAPSHOT_SOURCES as readonly string[]).includes(source)) {
				fieldErrors.push({ field: `${prefix}.source`, message: "automated または manual です" });
			}
			if (!Array.isArray(obj.rankings)) {
				fieldErrors.push({ field: `${prefix}.rankings`, message: "配列が必須です（直接確認のみなら []）" });
			}

			if (obsDateObj) {
				validated.push({
					external_id: externalId,
					item_type: itemType as MarketItemType,
					url: normalizedUrl,
					observed_at: obsDateObj.toISOString(),
					observed_date: jstDateFromDate(obsDateObj),
					title,
					seller_id: typeof obj.seller_id === "string" ? obj.seller_id.trim() || null : null,
					seller_name: typeof obj.seller_name === "string" ? obj.seller_name.trim() || null : null,
					price_yen: obj.price_yen === null ? null : Number(obj.price_yen),
					price_max_yen:
						obj.price_max_yen === undefined || obj.price_max_yen === null
							? null
							: Number(obj.price_max_yen),
					price_label: typeof obj.price_label === "string" ? obj.price_label.trim() || null : null,
					likes: obj.likes === null ? null : Number(obj.likes),
					comments_count:
						obj.comments_count === undefined || obj.comments_count === null
							? null
							: Number(obj.comments_count),
					tags:
						obj.tags === undefined || obj.tags === null
							? null
							: normalizeTags(obj.tags),
					category: typeof obj.category === "string" ? obj.category.trim() || null : null,
					published_at:
						typeof obj.published_at === "string" ? obj.published_at.trim() || null : null,
					availability: availability as Availability,
					relevance: relevance as Relevance,
					exclusion_reason:
						typeof obj.exclusion_reason === "string" ? obj.exclusion_reason.trim() || null : null,
					rankings: Array.isArray(obj.rankings) ? (obj.rankings as SnapshotRankingEntry[]) : [],
					platform_data:
						obj.platform_data && typeof obj.platform_data === "object" && !Array.isArray(obj.platform_data)
							? (obj.platform_data as Record<string, unknown>)
							: {},
					source: source as SnapshotSource,
					watch: typeof obj.watch === "boolean" ? obj.watch : undefined,
				});
			}
		}

		if (fieldErrors.length > 0) {
			throwValidation(fieldErrors, "スナップショットに検証エラーがあります");
		}

		const results: Array<{
			index: number;
			result: "created" | "existing";
			item_id: string;
			snapshot_id: string;
			observed_date: string;
			differences?: Array<{ field: string; existing: unknown; incoming: unknown }>;
		}> = [];
		let createdCount = 0;
		let existingCount = 0;

		for (let i = 0; i < validated.length; i += 1) {
			const snap = validated[i];

			// Check if own listing matches (platform, external_id)
			const ownListingRes = await client.query<{
				id: string;
				published_revision_id: string | null;
				status: string;
			}>(
				`SELECT id, published_revision_id, status FROM sales_listings
				 WHERE platform = $1 AND external_id = $2
				 LIMIT 1`,
				[run.platform, snap.external_id],
			);
			const ownListing = ownListingRes.rows[0] ?? null;
			const isOwn = Boolean(ownListing);

			// Upsert market_items
			let itemId: string;
			const itemRes = await client.query<MarketItemRow>(
				`SELECT * FROM market_items WHERE platform = $1 AND external_id = $2 FOR UPDATE`,
				[run.platform, snap.external_id],
			);
			if (itemRes.rows[0]) {
				itemId = itemRes.rows[0].id;
				await client.query(
					`UPDATE market_items
					 SET url = $1,
					     seller_id = COALESCE($2, seller_id),
					     seller_name = COALESCE($3, seller_name),
					     last_seen_at = GREATEST(last_seen_at, $4::timestamptz),
					     watch = COALESCE($5, watch),
					     is_own = $6,
					     updated_at = NOW()
					 WHERE id = $7`,
					[
						snap.url,
						snap.seller_id,
						snap.seller_name,
						snap.observed_at,
						snap.watch ?? null,
						isOwn,
						itemId,
					],
				);
			} else {
				itemId = newId("mitem");
				await client.query(
					`INSERT INTO market_items
						(id, platform, external_id, item_type, url, seller_id, seller_name, first_seen_at, last_seen_at, watch, is_own)
					 VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $8::timestamptz, $9, $10)`,
					[
						itemId,
						run.platform,
						snap.external_id,
						snap.item_type,
						snap.url,
						snap.seller_id,
						snap.seller_name,
						snap.observed_at,
						snap.watch ?? false,
						isOwn,
					],
				);
			}

			if (ownListing) {
				await client.query(
					`UPDATE sales_listings SET market_item_id = $1 WHERE id = $2 AND market_item_id IS NULL`,
					[itemId, ownListing.id],
				);
			}

			// Check existing snapshot on same (item_id, observed_date)
			const existSnapRes = await client.query<MarketSnapshotRow>(
				`SELECT * FROM market_snapshots WHERE item_id = $1 AND observed_date = $2::date FOR UPDATE`,
				[itemId, snap.observed_date],
			);
			const existSnap = existSnapRes.rows[0] ?? null;

			if (!existSnap) {
				const snapId = newId("msnap");
				await client.query(
					`INSERT INTO market_snapshots
						(id, item_id, run_id, run_ids, observed_at, observed_date, title, seller_name,
						 price_yen, price_max_yen, price_label, likes, comments_count, tags, category,
						 published_at, availability, relevance, exclusion_reason, rankings, platform_data, source)
					 VALUES
						($1, $2, $3, $4::jsonb, $5::timestamptz, $6::date, $7, $8,
						 $9, $10, $11, $12, $13, $14::jsonb, $15,
						 $16, $17, $18, $19, $20::jsonb, $21::jsonb, $22)`,
					[
						snapId,
						itemId,
						runId,
						JSON.stringify([runId]),
						snap.observed_at,
						snap.observed_date,
						snap.title,
						snap.seller_name,
						snap.price_yen,
						snap.price_max_yen,
						snap.price_label,
						snap.likes,
						snap.comments_count,
						snap.tags === null ? null : JSON.stringify(snap.tags),
						snap.category,
						snap.published_at,
						snap.availability,
						snap.relevance,
						snap.exclusion_reason,
						JSON.stringify(snap.rankings),
						JSON.stringify(snap.platform_data),
						snap.source,
					],
				);
				createdCount += 1;
				results.push({
					index: i,
					result: "created",
					item_id: itemId,
					snapshot_id: snapId,
					observed_date: snap.observed_date,
				});
			} else {
				// Preserve existing numeric values, supplement nulls, merge rankings and run_ids
				const differences: Array<{ field: string; existing: unknown; incoming: unknown }> = [];
				const checkDiff = (field: string, prevVal: unknown, nextVal: unknown) => {
					if (prevVal !== null && prevVal !== undefined && nextVal !== null && nextVal !== undefined) {
						if (prevVal !== nextVal) {
							differences.push({ field, existing: prevVal, incoming: nextVal });
						}
					}
				};
				checkDiff("price_yen", existSnap.price_yen, snap.price_yen);
				checkDiff("likes", existSnap.likes, snap.likes);
				checkDiff("comments_count", existSnap.comments_count, snap.comments_count);
				checkDiff("title", existSnap.title, snap.title);

				const mergedRunIds = Array.from(
					new Set([...(Array.isArray(existSnap.run_ids) ? existSnap.run_ids : [existSnap.run_id]), runId]),
				);
				const existRankings = Array.isArray(existSnap.rankings) ? existSnap.rankings : [];
				const rankKey = (r: SnapshotRankingEntry) => `${r.query_id}|${r.sort}|${r.page}|${r.rank}`;
				const rankSeen = new Set(existRankings.map(rankKey));
				const mergedRankings = [...existRankings];
				for (const r of snap.rankings) {
					const k = rankKey(r);
					if (!rankSeen.has(k)) {
						rankSeen.add(k);
						mergedRankings.push(r);
					}
				}

				await client.query(
					`UPDATE market_snapshots
					 SET run_ids = $1::jsonb,
					     seller_name = COALESCE(seller_name, $2),
					     price_yen = COALESCE(price_yen, $3),
					     price_max_yen = COALESCE(price_max_yen, $4),
					     price_label = COALESCE(price_label, $5),
					     likes = COALESCE(likes, $6),
					     comments_count = COALESCE(comments_count, $7),
					     tags = COALESCE(tags, $8::jsonb),
					     category = COALESCE(category, $9),
					     published_at = COALESCE(published_at, $10),
					     rankings = $11::jsonb,
					     updated_at = NOW()
					 WHERE id = $12`,
					[
						JSON.stringify(mergedRunIds),
						snap.seller_name,
						snap.price_yen,
						snap.price_max_yen,
						snap.price_label,
						snap.likes,
						snap.comments_count,
						snap.tags === null ? null : JSON.stringify(snap.tags),
						snap.category,
						snap.published_at,
						JSON.stringify(mergedRankings),
						existSnap.id,
					],
				);
				existingCount += 1;
				results.push({
					index: i,
					result: "existing",
					item_id: itemId,
					snapshot_id: existSnap.id,
					observed_date: snap.observed_date,
					differences,
				});
			}

			// Drift detection for own published listing
			if (ownListing && ownListing.status === "published" && ownListing.published_revision_id) {
				const pubRevRes = await client.query<{
					content: { title?: string; price_yen?: number; tags?: string[] };
				}>(
					`SELECT content FROM sales_listing_revisions WHERE id = $1`,
					[ownListing.published_revision_id],
				);
				const pubContent = pubRevRes.rows[0]?.content;
				if (pubContent) {
					const diffs: string[] = [];
					if (pubContent.title && pubContent.title !== snap.title) {
						diffs.push(`タイトル相違: 記録="${pubContent.title}" / 公開="${snap.title}"`);
					}
					if (
						typeof pubContent.price_yen === "number" &&
						snap.price_yen !== null &&
						pubContent.price_yen !== snap.price_yen
					) {
						diffs.push(`価格相違: 記録=¥${pubContent.price_yen} / 公開=¥${snap.price_yen}`);
					}
					if (Array.isArray(pubContent.tags) && Array.isArray(snap.tags)) {
						const expectedTags = [...pubContent.tags].sort();
						const actualTags = [...snap.tags].sort();
						if (!stableJsonEqual(expectedTags, actualTags)) {
							diffs.push(
								`タグ相違: 記録=[${expectedTags.join(",")}] / 公開=[${actualTags.join(",")}]`,
							);
						}
					}
					if (diffs.length > 0) {
						await client.query(
							`UPDATE sales_listings
							 SET drift_detected = TRUE, drift_detail = $1::jsonb, updated_at = NOW()
							 WHERE id = $2`,
							[
								JSON.stringify({
									detected_at: new Date().toISOString(),
									run_id: runId,
									diffs,
								}),
								ownListing.id,
							],
						);
						await upsertSalesDriftTask(client, {
							listingId: ownListing.id,
							week: run.week,
							diffs,
						});
					}
				}
			}
		}

		// Touch run heartbeat
		const expiresAt = new Date(Date.now() + LEASE_MS).toISOString();
		await client.query(
			`UPDATE market_research_runs
			 SET heartbeat_at = NOW(),
			     lease = CASE WHEN $1 <> '' THEN $2::jsonb ELSE lease END,
			     updated_at = NOW()
			 WHERE id = $3`,
			[workerId, JSON.stringify({ worker_id: workerId, expires_at: expiresAt }), runId],
		);

		await insertAuditLog(client, {
			actor,
			action: "research_run.snapshots",
			target_type: "market_research_run",
			target_id: runId,
			after_data: { created: createdCount, existing: existingCount },
			request_id: requestId,
		});

		await client.query("COMMIT");
		return {
			results,
			created: createdCount,
			existing: existingCount,
		};
	} catch (err) {
		await client.query("ROLLBACK");
		throw err;
	} finally {
		client.release();
	}
}

export async function listMarketItems(url: URL, page: PageQuery) {
	const pool = getPool();
	const filters: string[] = [];
	const binds: unknown[] = [];
	const add = (cond: string, val: unknown) => {
		binds.push(val);
		filters.push(cond.replace("?", `$${binds.length}`));
	};
	const platform = url.searchParams.get("platform")?.trim();
	const isOwnParam = url.searchParams.get("is_own")?.trim();
	const q = url.searchParams.get("q")?.trim();
	if (platform) add("platform = ?", platform);
	if (isOwnParam === "true") add("is_own = ?", true);
	else if (isOwnParam === "false") add("is_own = ?", false);
	if (q) {
		binds.push(`%${q}%`);
		const n = binds.length;
		filters.push(`(external_id ILIKE $${n} OR COALESCE(seller_name,'') ILIKE $${n} OR url ILIKE $${n})`);
	}
	if (page.updatedSince) add("updated_at >= ?::timestamptz", page.updatedSince);

	const countWhere = filters.length > 0 ? `WHERE ${filters.join(" AND ")}` : "";
	const countRes = await pool.query<{ cnt: string }>(
		`SELECT COUNT(*)::text AS cnt FROM market_items ${countWhere}`,
		binds,
	);
	const pageFilters = [...filters];
	const pageBinds = [...binds];
	if (page.cursor) {
		pageBinds.push(page.cursor.updatedAt, page.cursor.updatedAt, page.cursor.id);
		const n = pageBinds.length;
		pageFilters.push(
			`(updated_at < $${n - 2}::timestamptz OR (updated_at = $${n - 1}::timestamptz AND id < $${n}))`,
		);
	}
	pageBinds.push(page.limit);
	const whereSql = pageFilters.length > 0 ? `WHERE ${pageFilters.join(" AND ")}` : "";
	const rowsRes = await pool.query<MarketItemRow>(
		`SELECT * FROM market_items ${whereSql} ORDER BY updated_at DESC, id DESC LIMIT $${pageBinds.length}`,
		pageBinds,
	);
	const items = rowsRes.rows.map(formatItemRow);
	const last = items[items.length - 1];
	return {
		items,
		total: Number(countRes.rows[0]?.cnt ?? 0),
		next_cursor:
			items.length === page.limit && last ? encodeCursor(last.updated_at, last.id) : null,
	};
}

export async function listItemSnapshots(itemId: string, page: PageQuery) {
	const pool = getPool();
	const itemRes = await pool.query<MarketItemRow>(`SELECT * FROM market_items WHERE id = $1`, [
		itemId,
	]);
	if (!itemRes.rows[0]) {
		throw new BlogRuleError(404, "not_found", "観測対象が見つかりません");
	}
	const countRes = await pool.query<{ cnt: string }>(
		`SELECT COUNT(*)::text AS cnt FROM market_snapshots WHERE item_id = $1`,
		[itemId],
	);
	const rowsRes = await pool.query<MarketSnapshotRow>(
		`SELECT * FROM market_snapshots
		 WHERE item_id = $1
		 ORDER BY observed_date DESC, observed_at DESC
		 LIMIT $2`,
		[itemId, page.limit],
	);
	return {
		item: formatItemRow(itemRes.rows[0]),
		snapshots: rowsRes.rows.map(formatSnapshotRow),
		total: Number(countRes.rows[0]?.cnt ?? 0),
	};
}

export async function getMarketRankings(input: {
	platform: string;
	week?: string | null;
	topic?: string | null;
}) {
	if (!input.platform) {
		throwValidation([{ field: "platform", message: "platform は必須です" }]);
	}
	const week = input.week?.trim() || jstIsoWeek();
	if (!ISO_WEEK_RE.test(week)) {
		throwValidation([{ field: "week", message: "YYYY-Www 形式が必要です" }]);
	}
	const pool = getPool();
	const client = await pool.connect();
	try {
		return await computeRankings(client, {
			platform: input.platform,
			week,
			topic: input.topic?.trim() || null,
		});
	} finally {
		client.release();
	}
}

export async function putOpportunity(
	id: string,
	raw: Record<string, unknown>,
	actor: string,
	requestId: string,
) {
	const errors: FieldValidationError[] = [];
	if (!SLUG_ID_RE.test(id)) {
		errors.push({ field: "id", message: "ID の形式が不正です" });
	}
	errors.push(
		...rejectUnknownKeys(raw, [
			"run_id",
			"title",
			"kind",
			"target_platforms",
			"hypothesis",
			"evidence",
			"proposed_price_yen",
			"related_product_ids",
			"blog_idea_ids",
			"effort",
			"work_notes",
			"assessment",
		]),
	);
	const title = typeof raw.title === "string" ? raw.title.trim() : "";
	const kind = typeof raw.kind === "string" ? raw.kind.trim() : "";
	const targetPlatforms = Array.isArray(raw.target_platforms)
		? raw.target_platforms.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
		: [];
	const hypothesis = typeof raw.hypothesis === "string" ? raw.hypothesis.trim() : "";
	const evidence = Array.isArray(raw.evidence) ? (raw.evidence as OpportunityEvidence[]) : [];
	const proposedPriceYen =
		raw.proposed_price_yen && typeof raw.proposed_price_yen === "object" && !Array.isArray(raw.proposed_price_yen)
			? (raw.proposed_price_yen as Record<string, number>)
			: {};
	const relatedProductIds = Array.isArray(raw.related_product_ids)
		? (raw.related_product_ids as string[])
		: [];
	const blogIdeaIds = Array.isArray(raw.blog_idea_ids) ? (raw.blog_idea_ids as string[]) : [];
	const effort = typeof raw.effort === "string" ? raw.effort.trim() : "";
	const workNotes = typeof raw.work_notes === "string" ? raw.work_notes.trim() : "";

	if (!title) errors.push({ field: "title", message: "必須です" });
	if (!(OPPORTUNITY_KINDS as readonly string[]).includes(kind)) {
		errors.push({ field: "kind", message: `${OPPORTUNITY_KINDS.join(" / ")} のいずれかです` });
	}
	if (targetPlatforms.length === 0) {
		errors.push({ field: "target_platforms", message: "1件以上の販売先が必要です" });
	}
	if (!hypothesis) errors.push({ field: "hypothesis", message: "必須です" });
	if (evidence.length === 0) {
		errors.push({ field: "evidence", message: "1件以上の根拠が必要です" });
	}
	if (!(OPPORTUNITY_EFFORTS as readonly string[]).includes(effort)) {
		errors.push({ field: "effort", message: `${OPPORTUNITY_EFFORTS.join(" / ")} のいずれかです` });
	}
	const assessRaw = raw.assessment as Record<string, unknown> | undefined;
	const fit = Number(assessRaw?.fit);
	const differentiation = Number(assessRaw?.differentiation);
	const ease = Number(assessRaw?.ease);
	if (
		!assessRaw ||
		!Number.isFinite(fit) ||
		fit < 0 ||
		fit > 5 ||
		!Number.isFinite(differentiation) ||
		differentiation < 0 ||
		differentiation > 5 ||
		!Number.isFinite(ease) ||
		ease < 0 ||
		ease > 5
	) {
		errors.push({
			field: "assessment",
			message: "fit / differentiation / ease を各 0〜5 で指定してください",
		});
	}
	if (errors.length > 0) throwValidation(errors);

	const assessment: OpportunityAssessment = { fit, differentiation, ease };
	const pool = getPool();
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		const existRes = await client.query<MarketOpportunityRow>(
			`SELECT * FROM market_opportunities WHERE id = $1 FOR UPDATE`,
			[id],
		);
		const existing = existRes.rows[0] ?? null;
		if (existing) {
			const samePayload =
				existing.title === title &&
				existing.kind === kind &&
				existing.hypothesis === hypothesis &&
				existing.effort === effort &&
				stableJsonEqual(existing.target_platforms, targetPlatforms) &&
				stableJsonEqual(existing.assessment, assessment);
			if (samePayload) {
				await client.query("COMMIT");
				return { created: false, status: 200, opportunity: formatOpportunityRow(existing) };
			}
			throw new BlogRuleError(
				409,
				"already_exists",
				"同じ ID の商品化候補が既に存在します。追記には POST /opportunities/{id}/updates を使ってください",
				{ id },
			);
		}

		const { score, score_detail } = await computeOpportunityScore(client, evidence, assessment);
		const ins = await client.query<MarketOpportunityRow>(
			`INSERT INTO market_opportunities
				(id, title, kind, target_platforms, hypothesis, evidence, proposed_price_yen,
				 related_product_ids, blog_idea_ids, effort, work_notes, assessment, score, score_detail,
				 status, created_by)
			 VALUES
				($1, $2, $3, $4::jsonb, $5, $6::jsonb, $7::jsonb,
				 $8::jsonb, $9::jsonb, $10, $11, $12::jsonb, $13, $14::jsonb,
				 'proposed', $15)
			 RETURNING *`,
			[
				id,
				title,
				kind as OpportunityKind,
				JSON.stringify(targetPlatforms),
				hypothesis,
				JSON.stringify(evidence),
				JSON.stringify(proposedPriceYen),
				JSON.stringify(relatedProductIds),
				JSON.stringify(blogIdeaIds),
				effort as OpportunityEffort,
				workNotes,
				JSON.stringify(assessment),
				score,
				JSON.stringify(score_detail),
				actor,
			],
		);
		await insertAuditLog(client, {
			actor,
			action: "opportunity.create",
			target_type: "market_opportunity",
			target_id: id,
			after_data: { title, kind, score },
			request_id: requestId,
		});
		await client.query("COMMIT");
		return { created: true, status: 201, opportunity: formatOpportunityRow(ins.rows[0]) };
	} catch (err) {
		await client.query("ROLLBACK");
		throw err;
	} finally {
		client.release();
	}
}

export async function postOpportunityUpdate(
	id: string,
	raw: Record<string, unknown>,
	actor: string,
	requestId: string,
) {
	const errors: FieldValidationError[] = [];
	errors.push(...rejectUnknownKeys(raw, ["run_id", "note", "evidence", "client_request_id"]));
	const note = typeof raw.note === "string" ? raw.note.trim() : "";
	const runId = typeof raw.run_id === "string" ? raw.run_id.trim() || undefined : undefined;
	const clientRequestId =
		typeof raw.client_request_id === "string" ? raw.client_request_id.trim() || undefined : undefined;
	const evidence = Array.isArray(raw.evidence) ? (raw.evidence as OpportunityEvidence[]) : [];
	if (!note) errors.push({ field: "note", message: "必須です" });
	if (errors.length > 0) throwValidation(errors);

	const pool = getPool();
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		const res = await client.query<MarketOpportunityRow>(
			`SELECT * FROM market_opportunities WHERE id = $1 FOR UPDATE`,
			[id],
		);
		const opp = res.rows[0];
		if (!opp) {
			throw new BlogRuleError(404, "not_found", "商品化候補が見つかりません");
		}
		const updates = Array.isArray(opp.updates) ? [...opp.updates] : [];
		if (clientRequestId) {
			const dup = updates.find((u) => u.client_request_id === clientRequestId);
			if (dup) {
				if (dup.note === note && stableJsonEqual(dup.evidence ?? [], evidence)) {
					await client.query("COMMIT");
					return { created: false, opportunity: formatOpportunityRow(opp) };
				}
				throw new BlogRuleError(409, "idempotency_conflict", "同じ client_request_id で内容が異なります");
			}
		}
		updates.push({
			run_id: runId,
			author: actor,
			note,
			evidence,
			client_request_id: clientRequestId,
			created_at: new Date().toISOString(),
		});
		const upd = await client.query<MarketOpportunityRow>(
			`UPDATE market_opportunities
			 SET updates = $1::jsonb, version = version + 1, updated_at = NOW()
			 WHERE id = $2
			 RETURNING *`,
			[JSON.stringify(updates), id],
		);
		await insertAuditLog(client, {
			actor,
			action: "opportunity.update_note",
			target_type: "market_opportunity",
			target_id: id,
			after_data: { note, run_id: runId },
			request_id: requestId,
		});
		await client.query("COMMIT");
		return { created: true, opportunity: formatOpportunityRow(upd.rows[0]) };
	} catch (err) {
		await client.query("ROLLBACK");
		throw err;
	} finally {
		client.release();
	}
}

export async function listOpportunities(url: URL, page: PageQuery) {
	const pool = getPool();
	const filters: string[] = [];
	const binds: unknown[] = [];
	const add = (cond: string, val: unknown) => {
		binds.push(val);
		filters.push(cond.replace("?", `$${binds.length}`));
	};
	const status = url.searchParams.get("status")?.trim();
	const platform = url.searchParams.get("platform")?.trim();
	if (status) add("status = ?", status);
	if (platform) add("target_platforms ? ?", platform);
	if (page.updatedSince) add("updated_at >= ?::timestamptz", page.updatedSince);

	const countWhere = filters.length > 0 ? `WHERE ${filters.join(" AND ")}` : "";
	const countRes = await pool.query<{ cnt: string }>(
		`SELECT COUNT(*)::text AS cnt FROM market_opportunities ${countWhere}`,
		binds,
	);
	const pageFilters = [...filters];
	const pageBinds = [...binds];
	if (page.cursor) {
		pageBinds.push(page.cursor.updatedAt, page.cursor.updatedAt, page.cursor.id);
		const n = pageBinds.length;
		pageFilters.push(
			`(updated_at < $${n - 2}::timestamptz OR (updated_at = $${n - 1}::timestamptz AND id < $${n}))`,
		);
	}
	pageBinds.push(page.limit);
	const whereSql = pageFilters.length > 0 ? `WHERE ${pageFilters.join(" AND ")}` : "";
	const rowsRes = await pool.query<MarketOpportunityRow>(
		`SELECT * FROM market_opportunities ${whereSql} ORDER BY score DESC, updated_at DESC, id DESC LIMIT $${pageBinds.length}`,
		pageBinds,
	);
	const opportunities = rowsRes.rows.map(formatOpportunityRow);
	const last = opportunities[opportunities.length - 1];
	return {
		opportunities,
		total: Number(countRes.rows[0]?.cnt ?? 0),
		next_cursor:
			opportunities.length === page.limit && last
				? encodeCursor(last.updated_at, last.id)
				: null,
	};
}

export async function decideOpportunity(
	id: string,
	raw: Record<string, unknown>,
	actor: string,
	requestId: string,
) {
	const errors: FieldValidationError[] = [];
	errors.push(
		...rejectUnknownKeys(raw, [
			"status",
			"reason",
			"approved_price_yen",
			"approved_platforms",
			"assignee",
			"register_blog_idea",
		]),
	);
	const status = typeof raw.status === "string" ? raw.status.trim() : "";
	const reason = typeof raw.reason === "string" ? raw.reason.trim() : "";
	if (!(OPPORTUNITY_STATUSES as readonly string[]).includes(status) || status === "proposed") {
		errors.push({
			field: "status",
			message: "approved / in_production / ready_to_publish / published / on_hold / rejected のいずれかです",
		});
	}
	if (errors.length > 0) throwValidation(errors);

	const pool = getPool();
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		const res = await client.query<MarketOpportunityRow>(
			`SELECT * FROM market_opportunities WHERE id = $1 FOR UPDATE`,
			[id],
		);
		const opp = res.rows[0];
		if (!opp) {
			throw new BlogRuleError(404, "not_found", "商品化候補が見つかりません");
		}
		const decisionObj = {
			...(opp.decision ?? {}),
			status,
			reason,
			decided_by: actor,
			decided_at: new Date().toISOString(),
			approved_price_yen: raw.approved_price_yen ?? (opp.decision?.approved_price_yen ?? opp.proposed_price_yen),
			approved_platforms: raw.approved_platforms ?? (opp.decision?.approved_platforms ?? opp.target_platforms),
			assignee: typeof raw.assignee === "string" ? raw.assignee.trim() : (opp.decision?.assignee ?? null),
		};

		let blogIdeaIds = Array.isArray(opp.blog_idea_ids) ? [...opp.blog_idea_ids] : [];
		let registeredIdeaId: string | null = null;
		if (raw.register_blog_idea === true && status === "approved") {
			registeredIdeaId = await registerOpportunityToBlogIdeas(client, {
				id: opp.id,
				title: opp.title,
				hypothesis: opp.hypothesis,
				target_platforms: opp.target_platforms,
				proposed_price_yen: opp.proposed_price_yen,
			});
			if (!blogIdeaIds.includes(registeredIdeaId)) {
				blogIdeaIds = [...blogIdeaIds, registeredIdeaId];
			}
		}

		const upd = await client.query<MarketOpportunityRow>(
			`UPDATE market_opportunities
			 SET status = $1,
			     decision = $2::jsonb,
			     blog_idea_ids = $3::jsonb,
			     version = version + 1,
			     updated_at = NOW()
			 WHERE id = $4
			 RETURNING *`,
			[status as OpportunityStatus, JSON.stringify(decisionObj), JSON.stringify(blogIdeaIds), id],
		);
		await completeSalesReviewTasksIfResolved(client);
		await insertAuditLog(client, {
			actor,
			action: "opportunity.decision",
			target_type: "market_opportunity",
			target_id: id,
			before_data: { status: opp.status },
			after_data: { status, decision: decisionObj, registered_idea_id: registeredIdeaId },
			request_id: requestId,
		});
		await client.query("COMMIT");
		return {
			opportunity: formatOpportunityRow(upd.rows[0]),
			registered_blog_idea_id: registeredIdeaId,
		};
	} catch (err) {
		await client.query("ROLLBACK");
		throw err;
	} finally {
		client.release();
	}
}

export async function putWeeklyReport(
	week: string,
	raw: Record<string, unknown>,
	actor: string,
	requestId: string,
) {
	const errors: FieldValidationError[] = [];
	if (!ISO_WEEK_RE.test(week)) {
		errors.push({ field: "week", message: "YYYY-Www 形式の ISO 週が必要です" });
	}
	errors.push(...rejectUnknownKeys(raw, ["run_ids", "body", "base_version"]));
	const body = typeof raw.body === "string" ? raw.body.trim() : "";
	const runIds = Array.isArray(raw.run_ids)
		? raw.run_ids.filter((r): r is string => typeof r === "string" && r.trim().length > 0)
		: [];
	if (!body) errors.push({ field: "body", message: "必須です" });
	if (errors.length > 0) throwValidation(errors);

	const pool = getPool();
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		const existRes = await client.query<MarketWeeklyReportRow>(
			`SELECT * FROM market_weekly_reports WHERE week = $1 FOR UPDATE`,
			[week],
		);
		const existing = existRes.rows[0] ?? null;
		let saved: MarketWeeklyReportRow;
		if (existing) {
			const baseVersion = raw.base_version !== undefined ? Number(raw.base_version) : NaN;
			if (!Number.isInteger(baseVersion) || baseVersion !== existing.version) {
				throw new BlogRuleError(
					409,
					"version_conflict",
					"週報のバージョンが一致しません。最新の version を base_version に指定してください",
					{ base_version: raw.base_version ?? null, current_version: existing.version },
				);
			}
			const upd = await client.query<MarketWeeklyReportRow>(
				`UPDATE market_weekly_reports
				 SET run_ids = $1::jsonb, body = $2, author = $3, version = version + 1, updated_at = NOW()
				 WHERE week = $4
				 RETURNING *`,
				[JSON.stringify(runIds), body, actor, week],
			);
			saved = upd.rows[0];
		} else {
			const ins = await client.query<MarketWeeklyReportRow>(
				`INSERT INTO market_weekly_reports (week, run_ids, body, author, version)
				 VALUES ($1, $2::jsonb, $3, $4, 1)
				 RETURNING *`,
				[week, JSON.stringify(runIds), body, actor],
			);
			saved = ins.rows[0];
		}

		const reviewTaskId = await upsertSalesReviewTask(client, week);
		await insertAuditLog(client, {
			actor,
			action: existing ? "weekly_report.update" : "weekly_report.create",
			target_type: "market_weekly_report",
			target_id: week,
			after_data: { version: saved.version, run_ids: runIds, review_task_id: reviewTaskId },
			request_id: requestId,
		});
		await client.query("COMMIT");
		return {
			created: !existing,
			report: {
				...saved,
				created_at: toIsoString(saved.created_at),
				updated_at: toIsoString(saved.updated_at),
				ui_url: `${uiBaseUrl()}/sales/reports/${encodeURIComponent(week)}`,
			},
			review_task_id: reviewTaskId,
		};
	} catch (err) {
		await client.query("ROLLBACK");
		throw err;
	} finally {
		client.release();
	}
}

export async function getWeeklyReport(week: string) {
	const pool = getPool();
	const res = await pool.query<MarketWeeklyReportRow>(
		`SELECT * FROM market_weekly_reports WHERE week = $1`,
		[week],
	);
	const report = res.rows[0];
	if (!report) {
		throw new BlogRuleError(404, "not_found", "週報が見つかりません");
	}
	return {
		report: {
			...report,
			created_at: toIsoString(report.created_at),
			updated_at: toIsoString(report.updated_at),
			ui_url: `${uiBaseUrl()}/sales/reports/${encodeURIComponent(week)}`,
		},
	};
}

export async function listWeeklyReports(limit = 20) {
	const pool = getPool();
	const res = await pool.query<MarketWeeklyReportRow>(
		`SELECT * FROM market_weekly_reports ORDER BY week DESC LIMIT $1`,
		[limit],
	);
	return res.rows.map((r) => ({
		...r,
		created_at: toIsoString(r.created_at),
		updated_at: toIsoString(r.updated_at),
	}));
}

/** 月曜18:30 JST の遅延監視用（scripts/run-cron.ts sales-delay-check） */
export async function checkSalesWeeklyRunDelay(week: string = jstIsoWeek()) {
	const pool = getPool();
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		const platsRes = await client.query<{ code: string }>(
			`SELECT code FROM sales_platforms WHERE enabled = TRUE ORDER BY code`,
		);
		const issues: string[] = [];
		for (const p of platsRes.rows) {
			const expectedRunId = `${p.code}-${week}`;
			const runRes = await client.query<MarketResearchRunRow>(
				`SELECT * FROM market_research_runs WHERE platform = $1 AND week = $2 AND run_type = 'weekly' LIMIT 1`,
				[p.code, week],
			);
			const run = runRes.rows[0];
			if (!run || run.status !== "completed") {
				const reason = !run
					? `${week} の定期調査が未開始です`
					: `${week} の定期調査が完了していません（現在: ${run.status}）`;
				await upsertSalesIssueTask(client, {
					runId: run?.id ?? expectedRunId,
					platform: p.code,
					week,
					status: run?.status ?? "not_started",
					reason,
				});
				await insertOpsAlertPg(client, {
					kind: "market_research_delay",
					message: `市場調査 ${run?.id ?? expectedRunId} が期限までに完了していません`,
					detail: { platform: p.code, week, status: run?.status ?? "not_started" },
				});
				issues.push(run?.id ?? expectedRunId);
			}
		}
		await client.query("COMMIT");
		return { week, issues };
	} catch (err) {
		await client.query("ROLLBACK");
		throw err;
	} finally {
		client.release();
	}
}
