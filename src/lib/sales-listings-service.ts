import { getPool } from "@/lib/pg-db";
import { BlogRuleError } from "@/lib/blog-post-rules";
import { newId } from "@/lib/ids";
import { encodeCursor, type PageQuery } from "@/lib/api-v1/http";
import {
	ISO_WEEK_RE,
	LISTING_STATUSES,
	LISTING_TYPES,
	PRODUCT_FORMATS,
	PRODUCT_STATUSES,
	PUBLICATION_ACTIONS,
	SLUG_ID_RE,
	computePublishSync,
	jstIsoWeek,
	normalizeTags,
	rejectUnknownKeys,
	stableJsonEqual,
	throwValidation,
	toIsoString,
	uiBaseUrl,
	validatePlatformUrlAndId,
	type AuthorAgent,
	type FieldValidationError,
	type ListingContent,
	type ListingStatus,
	type ListingType,
	type MarketResearchRunRow,
	type OpportunityEvidence,
	type PlatformConstraints,
	type ProductFormat,
	type ProductStatus,
	type PublicationAction,
	type SalesListingRevisionRow,
	type SalesListingRow,
	type SalesPerformanceRow,
	type SalesPlatformRow,
	type SalesProductRow,
	type SalesPublicationRow,
} from "@/lib/sales-market-types";
import {
	completeSalesReviewTasksIfResolved,
	insertAuditLog,
	upsertSalesReviewTask,
} from "@/lib/sales-market-ledger";

function formatListingRow(row: SalesListingRow) {
	return {
		...row,
		publish_sync: computePublishSync(row),
		created_at: toIsoString(row.created_at),
		updated_at: toIsoString(row.updated_at),
		ui_url: `${uiBaseUrl()}/sales/listings/${encodeURIComponent(row.id)}`,
	};
}

function formatRevisionRow(row: SalesListingRevisionRow, currentVersion?: number) {
	return {
		...row,
		stale:
			row.status === "proposed" &&
			currentVersion !== undefined &&
			row.base_version !== currentVersion,
		reviewed_at: row.reviewed_at ? toIsoString(row.reviewed_at) : null,
		created_at: toIsoString(row.created_at),
		updated_at: toIsoString(row.updated_at),
	};
}

function validateListingContent(
	content: ListingContent,
	constraints: PlatformConstraints,
	prefix = "",
): FieldValidationError[] {
	const errors: FieldValidationError[] = [];
	const f = (name: string) => (prefix ? `${prefix}.${name}` : name);
	if (!content.title || !content.title.trim()) {
		errors.push({ field: f("title"), message: "タイトルは必須です" });
	} else if (constraints.max_title_length && content.title.length > constraints.max_title_length) {
		errors.push({
			field: f("title"),
			message: `タイトルは ${constraints.max_title_length} 文字以内です`,
		});
	}
	if (
		typeof content.price_yen !== "number" ||
		!Number.isInteger(content.price_yen) ||
		content.price_yen < 0
	) {
		errors.push({ field: f("price_yen"), message: "0以上の整数が必要です" });
	} else {
		if (constraints.min_price_yen !== undefined && content.price_yen < constraints.min_price_yen) {
			errors.push({
				field: f("price_yen"),
				message: `価格は ${constraints.min_price_yen} 円以上です`,
			});
		}
		if (constraints.max_price_yen !== undefined && content.price_yen > constraints.max_price_yen) {
			errors.push({
				field: f("price_yen"),
				message: `価格は ${constraints.max_price_yen} 円以下です`,
			});
		}
	}
	if (constraints.max_tags && content.tags.length > constraints.max_tags) {
		errors.push({
			field: f("tags"),
			message: `タグは ${constraints.max_tags} 個以内です`,
		});
	}
	if (
		constraints.max_description_length &&
		content.description.length > constraints.max_description_length
	) {
		errors.push({
			field: f("description"),
			message: `説明文は ${constraints.max_description_length} 文字以内です`,
		});
	}
	return errors;
}

export async function listSalesProducts(url: URL, page: PageQuery) {
	const pool = getPool();
	const filters: string[] = [];
	const binds: unknown[] = [];
	const status = url.searchParams.get("status")?.trim();
	if (status) {
		binds.push(status);
		filters.push(`status = $${binds.length}`);
	}
	if (page.updatedSince) {
		binds.push(page.updatedSince);
		filters.push(`updated_at >= $${binds.length}::timestamptz`);
	}
	const countWhere = filters.length > 0 ? `WHERE ${filters.join(" AND ")}` : "";
	const countRes = await pool.query<{ cnt: string }>(
		`SELECT COUNT(*)::text AS cnt FROM sales_products ${countWhere}`,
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
	const rowsRes = await pool.query<SalesProductRow>(
		`SELECT * FROM sales_products ${whereSql} ORDER BY updated_at DESC, id DESC LIMIT $${pageBinds.length}`,
		pageBinds,
	);
	const products = rowsRes.rows.map((p) => ({
		...p,
		created_at: toIsoString(p.created_at),
		updated_at: toIsoString(p.updated_at),
	}));
	const last = products[products.length - 1];
	return {
		products,
		total: Number(countRes.rows[0]?.cnt ?? 0),
		next_cursor:
			products.length === page.limit && last ? encodeCursor(last.updated_at, last.id) : null,
	};
}

export async function createSalesProduct(
	raw: Record<string, unknown>,
	actor: string,
	requestId: string,
) {
	const errors: FieldValidationError[] = [];
	errors.push(
		...rejectUnknownKeys(raw, ["id", "name", "target_audience", "format", "opportunity_id", "status"]),
	);
	const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : newId("prod");
	const name = typeof raw.name === "string" ? raw.name.trim() : "";
	const targetAudience = typeof raw.target_audience === "string" ? raw.target_audience.trim() : "";
	const format =
		typeof raw.format === "string" && raw.format.trim() ? raw.format.trim() : "google_sheets";
	const opportunityId =
		typeof raw.opportunity_id === "string" && raw.opportunity_id.trim()
			? raw.opportunity_id.trim()
			: null;
	const status =
		typeof raw.status === "string" && raw.status.trim() ? raw.status.trim() : "planning";

	if (!SLUG_ID_RE.test(id)) errors.push({ field: "id", message: "ID の形式が不正です" });
	if (!name) errors.push({ field: "name", message: "必須です" });
	if (!(PRODUCT_FORMATS as readonly string[]).includes(format)) {
		errors.push({ field: "format", message: `${PRODUCT_FORMATS.join(" / ")} のいずれかです` });
	}
	if (!(PRODUCT_STATUSES as readonly string[]).includes(status)) {
		errors.push({ field: "status", message: `${PRODUCT_STATUSES.join(" / ")} のいずれかです` });
	}
	if (errors.length > 0) throwValidation(errors);

	const pool = getPool();
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		const existing = await client.query<SalesProductRow>(
			`SELECT * FROM sales_products WHERE id = $1`,
			[id],
		);
		if (existing.rows[0]) {
			throw new BlogRuleError(409, "already_exists", `商品 ${id} は既に存在します`, { id });
		}
		const ins = await client.query<SalesProductRow>(
			`INSERT INTO sales_products (id, name, target_audience, format, opportunity_id, status)
			 VALUES ($1, $2, $3, $4, $5, $6)
			 RETURNING *`,
			[id, name, targetAudience, format as ProductFormat, opportunityId, status as ProductStatus],
		);
		await insertAuditLog(client, {
			actor,
			action: "product.create",
			target_type: "sales_product",
			target_id: id,
			after_data: ins.rows[0],
			request_id: requestId,
		});
		await client.query("COMMIT");
		return {
			product: {
				...ins.rows[0],
				created_at: toIsoString(ins.rows[0].created_at),
				updated_at: toIsoString(ins.rows[0].updated_at),
			},
		};
	} catch (err) {
		await client.query("ROLLBACK");
		throw err;
	} finally {
		client.release();
	}
}

export async function listSalesListings(url: URL, page: PageQuery) {
	const pool = getPool();
	const filters: string[] = [];
	const binds: unknown[] = [];
	const add = (cond: string, val: unknown) => {
		binds.push(val);
		filters.push(cond.replace("?", `$${binds.length}`));
	};
	const platform = url.searchParams.get("platform")?.trim();
	const productId = url.searchParams.get("product_id")?.trim();
	const status = url.searchParams.get("status")?.trim();
	const hasProposed = url.searchParams.get("has_proposed")?.trim();

	if (platform) add("l.platform = ?", platform);
	if (productId) add("l.product_id = ?", productId);
	if (status) add("l.status = ?", status);
	if (hasProposed === "true") {
		filters.push(
			`EXISTS (SELECT 1 FROM sales_listing_revisions r WHERE r.listing_id = l.id AND r.status = 'proposed')`,
		);
	}
	if (page.updatedSince) add("l.updated_at >= ?::timestamptz", page.updatedSince);

	const countWhere = filters.length > 0 ? `WHERE ${filters.join(" AND ")}` : "";
	const countRes = await pool.query<{ cnt: string }>(
		`SELECT COUNT(*)::text AS cnt FROM sales_listings l ${countWhere}`,
		binds,
	);
	const pageFilters = [...filters];
	const pageBinds = [...binds];
	if (page.cursor) {
		pageBinds.push(page.cursor.updatedAt, page.cursor.updatedAt, page.cursor.id);
		const n = pageBinds.length;
		pageFilters.push(
			`(l.updated_at < $${n - 2}::timestamptz OR (l.updated_at = $${n - 1}::timestamptz AND l.id < $${n}))`,
		);
	}
	pageBinds.push(page.limit);
	const whereSql = pageFilters.length > 0 ? `WHERE ${pageFilters.join(" AND ")}` : "";
	const rowsRes = await pool.query<
		SalesListingRow & {
			product_name: string;
			current_title: string | null;
			current_price_yen: number | null;
			proposed_count: string;
		}
	>(
		`SELECT l.*,
		        p.name AS product_name,
		        r.content->>'title' AS current_title,
		        (r.content->>'price_yen')::int AS current_price_yen,
		        (SELECT COUNT(*)::text FROM sales_listing_revisions pr WHERE pr.listing_id = l.id AND pr.status = 'proposed') AS proposed_count
		 FROM sales_listings l
		 JOIN sales_products p ON p.id = l.product_id
		 LEFT JOIN sales_listing_revisions r ON r.id = l.current_revision_id
		 ${whereSql}
		 ORDER BY l.updated_at DESC, l.id DESC
		 LIMIT $${pageBinds.length}`,
		pageBinds,
	);
	const listings = rowsRes.rows.map((row) => ({
		...formatListingRow(row),
		product_name: row.product_name,
		current_title: row.current_title,
		current_price_yen: row.current_price_yen,
		proposed_count: Number(row.proposed_count ?? 0),
	}));
	const last = listings[listings.length - 1];
	return {
		listings,
		total: Number(countRes.rows[0]?.cnt ?? 0),
		next_cursor:
			listings.length === page.limit && last ? encodeCursor(last.updated_at, last.id) : null,
	};
}

export async function createSalesListing(
	raw: Record<string, unknown>,
	actor: string,
	requestId: string,
) {
	const errors: FieldValidationError[] = [];
	errors.push(
		...rejectUnknownKeys(raw, [
			"id",
			"product_id",
			"platform",
			"listing_type",
			"external_id",
			"url",
			"status",
			"content",
			"rationale",
		]),
	);
	const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : newId("slst");
	const productId = typeof raw.product_id === "string" ? raw.product_id.trim() : "";
	const platform = typeof raw.platform === "string" ? raw.platform.trim() : "";
	const listingType = typeof raw.listing_type === "string" ? raw.listing_type.trim() : "";
	const externalId =
		typeof raw.external_id === "string" && raw.external_id.trim() ? raw.external_id.trim() : null;
	const rawUrl = typeof raw.url === "string" && raw.url.trim() ? raw.url.trim() : null;
	const status = typeof raw.status === "string" && raw.status.trim() ? raw.status.trim() : "draft";
	const rationale = typeof raw.rationale === "string" ? raw.rationale.trim() : "初版登録";

	if (!SLUG_ID_RE.test(id)) errors.push({ field: "id", message: "ID の形式が不正です" });
	if (!productId) errors.push({ field: "product_id", message: "必須です" });
	if (!platform) errors.push({ field: "platform", message: "必須です" });
	if (!(LISTING_TYPES as readonly string[]).includes(listingType)) {
		errors.push({ field: "listing_type", message: `${LISTING_TYPES.join(" / ")} のいずれかです` });
	}
	if (!(LISTING_STATUSES as readonly string[]).includes(status)) {
		errors.push({ field: "status", message: `${LISTING_STATUSES.join(" / ")} のいずれかです` });
	}
	const contentObj =
		raw.content && typeof raw.content === "object" && !Array.isArray(raw.content)
			? (raw.content as Record<string, unknown>)
			: null;
	if (!contentObj) {
		errors.push({ field: "content", message: "初版の content オブジェクトが必須です" });
	}
	if (errors.length > 0) throwValidation(errors);

	const content: ListingContent = {
		title: typeof contentObj!.title === "string" ? contentObj!.title.trim() : "",
		description: typeof contentObj!.description === "string" ? contentObj!.description : "",
		tags: normalizeTags(contentObj!.tags ?? []),
		price_yen: Number(contentObj!.price_yen ?? 0),
		body: typeof contentObj!.body === "string" ? contentObj!.body : "",
		category: typeof contentObj!.category === "string" ? contentObj!.category.trim() || null : null,
		platform_data:
			contentObj!.platform_data &&
			typeof contentObj!.platform_data === "object" &&
			!Array.isArray(contentObj!.platform_data)
				? (contentObj!.platform_data as Record<string, unknown>)
				: {},
	};

	const pool = getPool();
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		const [platRes, prodRes, existRes] = await Promise.all([
			client.query<SalesPlatformRow>(`SELECT * FROM sales_platforms WHERE code = $1`, [platform]),
			client.query<SalesProductRow>(`SELECT * FROM sales_products WHERE id = $1`, [productId]),
			client.query<SalesListingRow>(`SELECT * FROM sales_listings WHERE id = $1`, [id]),
		]);
		if (!platRes.rows[0]) {
			throwValidation([{ field: "platform", message: "存在しないプラットフォームです" }]);
		}
		if (!prodRes.rows[0]) {
			throwValidation([{ field: "product_id", message: "存在しない商品です" }]);
		}
		if (existRes.rows[0]) {
			throw new BlogRuleError(409, "already_exists", `出品 ${id} は既に存在します`, { id });
		}

		const constraints = platRes.rows[0].constraints ?? {};
		const contentErrors = validateListingContent(content, constraints, "content");
		let normalizedUrl: string | null = rawUrl;
		if (externalId && rawUrl) {
			const urlCheck = validatePlatformUrlAndId(platform, externalId, rawUrl, constraints);
			if (!urlCheck.ok) {
				contentErrors.push({ field: "url", message: urlCheck.message });
			} else {
				normalizedUrl = urlCheck.normalizedUrl;
			}
		}
		if (contentErrors.length > 0) throwValidation(contentErrors);

		// Link existing market_item if any
		let marketItemId: string | null = null;
		if (externalId) {
			const mItem = await client.query<{ id: string }>(
				`SELECT id FROM market_items WHERE platform = $1 AND external_id = $2 LIMIT 1`,
				[platform, externalId],
			);
			if (mItem.rows[0]) {
				marketItemId = mItem.rows[0].id;
				await client.query(`UPDATE market_items SET is_own = TRUE, updated_at = NOW() WHERE id = $1`, [
					marketItemId,
				]);
			}
		}

		const revId = newId("srev");
		const publishedRevId = status === "published" ? revId : null;

		const insListing = await client.query<SalesListingRow>(
			`INSERT INTO sales_listings
				(id, product_id, platform, listing_type, external_id, url, status,
				 current_revision_id, version, published_revision_id, market_item_id)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9, $10)
			 RETURNING *`,
			[
				id,
				productId,
				platform,
				listingType as ListingType,
				externalId,
				normalizedUrl,
				status as ListingStatus,
				revId,
				publishedRevId,
				marketItemId,
			],
		);

		const insRev = await client.query<SalesListingRevisionRow>(
			`INSERT INTO sales_listing_revisions
				(id, listing_id, revision_no, base_version, content, changed_fields, author_agent,
				 rationale, evidence, status, reviewed_by, reviewed_at, review_comment, accepted_version)
			 VALUES ($1, $2, 1, 0, $3::jsonb, $4::jsonb, 'human', $5, '[]'::jsonb, 'accepted', $6, NOW(), '初版登録', 1)
			 RETURNING *`,
			[
				revId,
				id,
				JSON.stringify(content),
				JSON.stringify(["title", "description", "tags", "price_yen", "body"]),
				rationale,
				actor,
			],
		);

		if (status === "published") {
			await client.query(
				`INSERT INTO sales_publications
					(id, listing_id, revision_id, action, external_id, url, performed_by, performed_at, note)
				 VALUES ($1, $2, $3, 'publish', $4, $5, $6, NOW(), '初版登録時に公開済みとして記録')`,
				[newId("spub"), id, revId, externalId, normalizedUrl, actor],
			);
		}

		await insertAuditLog(client, {
			actor,
			action: "listing.create",
			target_type: "sales_listing",
			target_id: id,
			after_data: { listing_id: id, revision_id: revId, status },
			request_id: requestId,
		});
		await client.query("COMMIT");

		return {
			listing: formatListingRow(insListing.rows[0]),
			current: formatRevisionRow(insRev.rows[0], 1),
		};
	} catch (err) {
		await client.query("ROLLBACK");
		throw err;
	} finally {
		client.release();
	}
}

export async function getSalesListingDetail(id: string) {
	const pool = getPool();
	const listingRes = await pool.query<SalesListingRow>(
		`SELECT * FROM sales_listings WHERE id = $1`,
		[id],
	);
	const listing = listingRes.rows[0];
	if (!listing) {
		throw new BlogRuleError(404, "not_found", "出品が見つかりません");
	}
	const [productRes, currentRes, publishedRes, pendingRes, pubsRes, perfRes] = await Promise.all([
		pool.query<SalesProductRow>(`SELECT * FROM sales_products WHERE id = $1`, [listing.product_id]),
		listing.current_revision_id
			? pool.query<SalesListingRevisionRow>(`SELECT * FROM sales_listing_revisions WHERE id = $1`, [
					listing.current_revision_id,
				])
			: Promise.resolve({ rows: [] as SalesListingRevisionRow[] }),
		listing.published_revision_id
			? pool.query<SalesListingRevisionRow>(`SELECT * FROM sales_listing_revisions WHERE id = $1`, [
					listing.published_revision_id,
				])
			: Promise.resolve({ rows: [] as SalesListingRevisionRow[] }),
		pool.query<SalesListingRevisionRow>(
			`SELECT * FROM sales_listing_revisions
			 WHERE listing_id = $1 AND status = 'proposed'
			 ORDER BY revision_no DESC`,
			[id],
		),
		pool.query<SalesPublicationRow>(
			`SELECT * FROM sales_publications WHERE listing_id = $1 ORDER BY performed_at DESC LIMIT 20`,
			[id],
		),
		pool.query<SalesPerformanceRow>(
			`SELECT * FROM sales_performance WHERE listing_id = $1 ORDER BY week DESC LIMIT 12`,
			[id],
		),
	]);

	const current = currentRes.rows[0] ? formatRevisionRow(currentRes.rows[0], listing.version) : null;
	const published = publishedRes.rows[0]
		? formatRevisionRow(publishedRes.rows[0], listing.version)
		: null;

	return {
		listing: formatListingRow(listing),
		product: productRes.rows[0] ?? null,
		current,
		published,
		pending_revisions: pendingRes.rows.map((r) => formatRevisionRow(r, listing.version)),
		publications: pubsRes.rows.map((p) => ({
			...p,
			performed_at: toIsoString(p.performed_at),
			created_at: toIsoString(p.created_at),
		})),
		performance: perfRes.rows,
	};
}

export async function proposeListingRevision(
	listingId: string,
	raw: Record<string, unknown>,
	authorAgent: AuthorAgent,
	actorName: string,
	requestId: string,
) {
	const errors: FieldValidationError[] = [];
	errors.push(
		...rejectUnknownKeys(raw, [
			"base_version",
			"client_request_id",
			"changes",
			"rationale",
			"evidence",
			"author_agent",
		]),
	);
	const baseVersion = Number(raw.base_version);
	const clientRequestId =
		typeof raw.client_request_id === "string" && raw.client_request_id.trim()
			? raw.client_request_id.trim()
			: null;
	const rationale = typeof raw.rationale === "string" ? raw.rationale.trim() : "";
	const evidence = Array.isArray(raw.evidence) ? (raw.evidence as OpportunityEvidence[]) : [];
	const changesObj =
		raw.changes && typeof raw.changes === "object" && !Array.isArray(raw.changes)
			? (raw.changes as Record<string, unknown>)
			: null;

	if (!Number.isInteger(baseVersion) || baseVersion < 1) {
		errors.push({ field: "base_version", message: "1以上の整数が必要です" });
	}
	if (!changesObj) {
		errors.push({ field: "changes", message: "変更項目オブジェクトが必要です" });
	} else {
		errors.push(
			...rejectUnknownKeys(
				changesObj,
				["title", "description", "tags", "price_yen", "body", "category", "platform_data"],
				"changes",
			),
		);
	}
	if (errors.length > 0) throwValidation(errors);

	const pool = getPool();
	const client = await pool.connect();
	try {
		await client.query("BEGIN");

		// 1. Check idempotency BEFORE version check (Spec 3.3 rule 5)
		if (clientRequestId) {
			const dupRes = await client.query<SalesListingRevisionRow>(
				`SELECT * FROM sales_listing_revisions
				 WHERE author_agent = $1 AND client_request_id = $2
				 LIMIT 1`,
				[authorAgent, clientRequestId],
			);
			const dup = dupRes.rows[0];
			if (dup) {
				if (dup.listing_id !== listingId) {
					throw new BlogRuleError(
						409,
						"idempotency_conflict",
						"同じ client_request_id が別の出品で使われています",
					);
				}
				const listingNowRes = await client.query<{ version: number }>(
					`SELECT version FROM sales_listings WHERE id = $1`,
					[listingId],
				);
				const curVer = listingNowRes.rows[0]?.version ?? dup.base_version;
				// Compare requested changes with existing revision
				const sameRationale = dup.rationale === rationale;
				const sameBase = dup.base_version === baseVersion;
				let sameChanges = true;
				for (const [k, v] of Object.entries(changesObj!)) {
					const existingVal = (dup.content as Record<string, unknown>)[k];
					const normalizedIncoming = k === "tags" ? normalizeTags(v) : v;
					if (!stableJsonEqual(existingVal, normalizedIncoming)) {
						sameChanges = false;
						break;
					}
				}
				if (sameRationale && sameBase && sameChanges) {
					await client.query("COMMIT");
					return {
						created: false,
						status: 200,
						revision: formatRevisionRow(dup, curVer),
						current_version: curVer,
						ui_url: `${uiBaseUrl()}/sales/listings/${encodeURIComponent(listingId)}?revision=${encodeURIComponent(dup.id)}`,
					};
				}
				throw new BlogRuleError(
					409,
					"idempotency_conflict",
					"同じ client_request_id で異なる内容が送信されました",
				);
			}
		}

		// 2. Lock listing row & check version
		const listingRes = await client.query<SalesListingRow>(
			`SELECT * FROM sales_listings WHERE id = $1 FOR UPDATE`,
			[listingId],
		);
		const listing = listingRes.rows[0];
		if (!listing) {
			throw new BlogRuleError(404, "not_found", "出品が見つかりません");
		}
		if (baseVersion !== listing.version) {
			throw new BlogRuleError(
				409,
				"version_conflict",
				"現行版が更新されています。最新版を取得してください",
				{
					base_version: baseVersion,
					current_version: listing.version,
					current_url: `${uiBaseUrl()}/api/v1/sales/listings/${encodeURIComponent(listingId)}`,
				},
			);
		}

		const [curRevRes, platRes, maxNoRes] = await Promise.all([
			client.query<SalesListingRevisionRow>(
				`SELECT * FROM sales_listing_revisions WHERE id = $1`,
				[listing.current_revision_id],
			),
			client.query<SalesPlatformRow>(`SELECT * FROM sales_platforms WHERE code = $1`, [
				listing.platform,
			]),
			client.query<{ max_no: number }>(
				`SELECT COALESCE(MAX(revision_no), 0)::int AS max_no FROM sales_listing_revisions WHERE listing_id = $1`,
				[listingId],
			),
		]);
		const baseContent: ListingContent = curRevRes.rows[0]?.content ?? {
			title: "",
			description: "",
			tags: [],
			price_yen: 0,
			body: "",
			category: null,
			platform_data: {},
		};
		const constraints = platRes.rows[0]?.constraints ?? {};

		// Merge changes onto baseContent
		const merged: ListingContent = {
			title:
				"title" in changesObj!
					? typeof changesObj!.title === "string"
						? changesObj!.title.trim()
						: ""
					: baseContent.title,
			description:
				"description" in changesObj!
					? typeof changesObj!.description === "string"
						? changesObj!.description
						: ""
					: baseContent.description,
			tags: "tags" in changesObj! ? normalizeTags(changesObj!.tags) : baseContent.tags,
			price_yen:
				"price_yen" in changesObj! ? Number(changesObj!.price_yen) : baseContent.price_yen,
			body:
				"body" in changesObj!
					? typeof changesObj!.body === "string"
						? changesObj!.body
						: ""
					: baseContent.body,
			category:
				"category" in changesObj!
					? typeof changesObj!.category === "string"
						? changesObj!.category.trim() || null
						: null
					: (baseContent.category ?? null),
			platform_data:
				"platform_data" in changesObj! &&
				changesObj!.platform_data &&
				typeof changesObj!.platform_data === "object"
					? (changesObj!.platform_data as Record<string, unknown>)
					: (baseContent.platform_data ?? {}),
		};

		const contentErrors = validateListingContent(merged, constraints, "changes");
		if (contentErrors.length > 0) throwValidation(contentErrors);

		const changedFields: string[] = [];
		for (const key of [
			"title",
			"description",
			"tags",
			"price_yen",
			"body",
			"category",
			"platform_data",
		] as const) {
			if (!stableJsonEqual(baseContent[key] ?? null, merged[key] ?? null)) {
				changedFields.push(key);
			}
		}
		if (changedFields.length === 0) {
			throwValidation([{ field: "changes", message: "現行版から変更がありません" }]);
		}

		const nextRevNo = (maxNoRes.rows[0]?.max_no ?? 0) + 1;
		const revId = newId("srev");
		const ins = await client.query<SalesListingRevisionRow>(
			`INSERT INTO sales_listing_revisions
				(id, listing_id, revision_no, base_version, content, changed_fields, author_agent,
				 rationale, evidence, status, client_request_id)
			 VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9::jsonb, 'proposed', $10)
			 RETURNING *`,
			[
				revId,
				listingId,
				nextRevNo,
				baseVersion,
				JSON.stringify(merged),
				JSON.stringify(changedFields),
				authorAgent,
				rationale,
				JSON.stringify(evidence),
				clientRequestId,
			],
		);

		const week = jstIsoWeek();
		const reviewTaskId = await upsertSalesReviewTask(client, week);

		await insertAuditLog(client, {
			actor: actorName,
			action: "listing_revision.propose",
			target_type: "sales_listing_revision",
			target_id: revId,
			after_data: {
				listing_id: listingId,
				revision_no: nextRevNo,
				base_version: baseVersion,
				author_agent: authorAgent,
				changed_fields: changedFields,
				review_task_id: reviewTaskId,
			},
			request_id: requestId,
		});
		await client.query("COMMIT");

		return {
			created: true,
			status: 201,
			revision: formatRevisionRow(ins.rows[0], listing.version),
			current_version: listing.version,
			ui_url: `${uiBaseUrl()}/sales/listings/${encodeURIComponent(listingId)}?revision=${encodeURIComponent(revId)}`,
		};
	} catch (err) {
		await client.query("ROLLBACK");
		throw err;
	} finally {
		client.release();
	}
}

export async function listListingRevisions(listingId: string, url: URL, page: PageQuery) {
	const pool = getPool();
	const listingRes = await pool.query<SalesListingRow>(
		`SELECT * FROM sales_listings WHERE id = $1`,
		[listingId],
	);
	const listing = listingRes.rows[0];
	if (!listing) {
		throw new BlogRuleError(404, "not_found", "出品が見つかりません");
	}
	const filters: string[] = ["listing_id = $1"];
	const binds: unknown[] = [listingId];
	const status = url.searchParams.get("status")?.trim();
	if (status) {
		binds.push(status);
		filters.push(`status = $${binds.length}`);
	}
	const whereSql = `WHERE ${filters.join(" AND ")}`;
	const [countRes, rowsRes] = await Promise.all([
		pool.query<{ cnt: string }>(
			`SELECT COUNT(*)::text AS cnt FROM sales_listing_revisions ${whereSql}`,
			binds,
		),
		pool.query<SalesListingRevisionRow>(
			`SELECT * FROM sales_listing_revisions ${whereSql} ORDER BY revision_no DESC LIMIT $${binds.length + 1}`,
			[...binds, page.limit],
		),
	]);
	return {
		listing_id: listingId,
		current_version: listing.version,
		revisions: rowsRes.rows.map((r) => formatRevisionRow(r, listing.version)),
		total: Number(countRes.rows[0]?.cnt ?? 0),
	};
}

export async function getListingRevisionDetail(listingId: string, revisionId: string) {
	const pool = getPool();
	const [listingRes, revRes] = await Promise.all([
		pool.query<SalesListingRow>(`SELECT * FROM sales_listings WHERE id = $1`, [listingId]),
		pool.query<SalesListingRevisionRow>(
			`SELECT * FROM sales_listing_revisions WHERE id = $1 AND listing_id = $2`,
			[revisionId, listingId],
		),
	]);
	const listing = listingRes.rows[0];
	const rev = revRes.rows[0];
	if (!listing || !rev) {
		throw new BlogRuleError(404, "not_found", "改訂案が見つかりません");
	}
	const curRevRes = listing.current_revision_id
		? await pool.query<SalesListingRevisionRow>(
				`SELECT * FROM sales_listing_revisions WHERE id = $1`,
				[listing.current_revision_id],
			)
		: { rows: [] as SalesListingRevisionRow[] };
	const curContent = curRevRes.rows[0]?.content ?? null;

	const diff: Record<string, { current: unknown; proposed: unknown }> = {};
	if (curContent) {
		for (const key of [
			"title",
			"description",
			"tags",
			"price_yen",
			"body",
			"category",
			"platform_data",
		] as const) {
			if (!stableJsonEqual(curContent[key] ?? null, rev.content[key] ?? null)) {
				diff[key] = { current: curContent[key] ?? null, proposed: rev.content[key] ?? null };
			}
		}
	}

	return {
		listing: formatListingRow(listing),
		revision: formatRevisionRow(rev, listing.version),
		current: curRevRes.rows[0] ? formatRevisionRow(curRevRes.rows[0], listing.version) : null,
		diff,
	};
}

export async function decideListingRevision(
	listingId: string,
	revisionId: string,
	raw: Record<string, unknown>,
	actor: string,
	requestId: string,
) {
	const errors: FieldValidationError[] = [];
	errors.push(...rejectUnknownKeys(raw, ["decision", "expected_version", "comment"]));
	const decision = typeof raw.decision === "string" ? raw.decision.trim() : "";
	const comment = typeof raw.comment === "string" ? raw.comment.trim() : "";
	if (decision !== "accepted" && decision !== "rejected") {
		errors.push({ field: "decision", message: "accepted または rejected を指定してください" });
	}
	if (decision === "accepted") {
		const ev = Number(raw.expected_version);
		if (!Number.isInteger(ev) || ev < 1) {
			errors.push({ field: "expected_version", message: "採用時は expected_version（整数）が必要です" });
		}
	}
	if (errors.length > 0) throwValidation(errors);

	const pool = getPool();
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		// Lock listing row first to prevent concurrent acceptances
		const listingRes = await client.query<SalesListingRow>(
			`SELECT * FROM sales_listings WHERE id = $1 FOR UPDATE`,
			[listingId],
		);
		const listing = listingRes.rows[0];
		if (!listing) {
			throw new BlogRuleError(404, "not_found", "出品が見つかりません");
		}
		const revRes = await client.query<SalesListingRevisionRow>(
			`SELECT * FROM sales_listing_revisions WHERE id = $1 AND listing_id = $2 FOR UPDATE`,
			[revisionId, listingId],
		);
		const rev = revRes.rows[0];
		if (!rev) {
			throw new BlogRuleError(404, "not_found", "改訂案が見つかりません");
		}
		if (rev.status !== "proposed") {
			throw new BlogRuleError(409, "already_decided", `この改訂案は既に ${rev.status} です`, {
				status: rev.status,
			});
		}

		if (decision === "accepted") {
			const expectedVersion = Number(raw.expected_version);
			if (expectedVersion !== listing.version || rev.base_version !== listing.version) {
				throw new BlogRuleError(
					409,
					"version_conflict",
					"現行版が更新されているため、この改訂案はそのまま採用できません（stale）",
					{
						expected_version: expectedVersion,
						base_version: rev.base_version,
						current_version: listing.version,
					},
				);
			}
			const nextVersion = listing.version + 1;
			await client.query(
				`UPDATE sales_listing_revisions
				 SET status = 'accepted', reviewed_by = $1, reviewed_at = NOW(),
				     review_comment = $2, accepted_version = $3, updated_at = NOW()
				 WHERE id = $4`,
				[actor, comment, nextVersion, revisionId],
			);
			const updListing = await client.query<SalesListingRow>(
				`UPDATE sales_listings
				 SET current_revision_id = $1, version = $2, updated_at = NOW()
				 WHERE id = $3
				 RETURNING *`,
				[revisionId, nextVersion, listingId],
			);
			const remRes = await client.query<{ cnt: string }>(
				`SELECT COUNT(*)::text AS cnt FROM sales_listing_revisions
				 WHERE listing_id = $1 AND status = 'proposed'`,
				[listingId],
			);
			await completeSalesReviewTasksIfResolved(client);
			await insertAuditLog(client, {
				actor,
				action: "listing_revision.accept",
				target_type: "sales_listing_revision",
				target_id: revisionId,
				before_data: { version: listing.version, current_revision_id: listing.current_revision_id },
				after_data: { version: nextVersion, current_revision_id: revisionId, comment },
				request_id: requestId,
			});
			await client.query("COMMIT");
			return {
				revision_id: revisionId,
				status: "accepted",
				current_version: nextVersion,
				publish_sync: computePublishSync(updListing.rows[0]),
				remaining_proposed: Number(remRes.rows[0]?.cnt ?? 0),
			};
		} else {
			await client.query(
				`UPDATE sales_listing_revisions
				 SET status = 'rejected', reviewed_by = $1, reviewed_at = NOW(),
				     review_comment = $2, updated_at = NOW()
				 WHERE id = $3`,
				[actor, comment, revisionId],
			);
			const remRes = await client.query<{ cnt: string }>(
				`SELECT COUNT(*)::text AS cnt FROM sales_listing_revisions
				 WHERE listing_id = $1 AND status = 'proposed'`,
				[listingId],
			);
			await completeSalesReviewTasksIfResolved(client);
			await insertAuditLog(client, {
				actor,
				action: "listing_revision.reject",
				target_type: "sales_listing_revision",
				target_id: revisionId,
				after_data: { comment },
				request_id: requestId,
			});
			await client.query("COMMIT");
			return {
				revision_id: revisionId,
				status: "rejected",
				current_version: listing.version,
				publish_sync: computePublishSync(listing),
				remaining_proposed: Number(remRes.rows[0]?.cnt ?? 0),
			};
		}
	} catch (err) {
		await client.query("ROLLBACK");
		throw err;
	} finally {
		client.release();
	}
}

export async function recordListingPublication(
	listingId: string,
	raw: Record<string, unknown>,
	actor: string,
	requestId: string,
) {
	const errors: FieldValidationError[] = [];
	errors.push(
		...rejectUnknownKeys(raw, [
			"revision_id",
			"action",
			"external_id",
			"url",
			"performed_at",
			"note",
			"client_request_id",
		]),
	);
	const revisionId = typeof raw.revision_id === "string" ? raw.revision_id.trim() : "";
	const action = typeof raw.action === "string" ? raw.action.trim() : "";
	const externalId =
		typeof raw.external_id === "string" && raw.external_id.trim() ? raw.external_id.trim() : null;
	const rawUrl = typeof raw.url === "string" && raw.url.trim() ? raw.url.trim() : null;
	const performedAtRaw = typeof raw.performed_at === "string" ? raw.performed_at.trim() : "";
	const note = typeof raw.note === "string" ? raw.note.trim() : "";
	const clientRequestId =
		typeof raw.client_request_id === "string" && raw.client_request_id.trim()
			? raw.client_request_id.trim()
			: null;

	if (!revisionId) errors.push({ field: "revision_id", message: "必須です" });
	if (!(PUBLICATION_ACTIONS as readonly string[]).includes(action)) {
		errors.push({ field: "action", message: "publish / update / unpublish のいずれかです" });
	}
	const performedAt = performedAtRaw ? new Date(performedAtRaw) : new Date();
	if (Number.isNaN(performedAt.getTime())) {
		errors.push({ field: "performed_at", message: "ISO8601 日時が必要です" });
	}
	if (errors.length > 0) throwValidation(errors);

	const pool = getPool();
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		const listingRes = await client.query<SalesListingRow>(
			`SELECT * FROM sales_listings WHERE id = $1 FOR UPDATE`,
			[listingId],
		);
		const listing = listingRes.rows[0];
		if (!listing) {
			throw new BlogRuleError(404, "not_found", "出品が見つかりません");
		}
		if (clientRequestId) {
			const dup = await client.query<SalesPublicationRow>(
				`SELECT * FROM sales_publications WHERE listing_id = $1 AND client_request_id = $2 LIMIT 1`,
				[listingId, clientRequestId],
			);
			if (dup.rows[0]) {
				await client.query("COMMIT");
				return {
					created: false,
					publication: {
						...dup.rows[0],
						performed_at: toIsoString(dup.rows[0].performed_at),
					},
					listing: formatListingRow(listing),
				};
			}
		}

		const revRes = await client.query<SalesListingRevisionRow>(
			`SELECT * FROM sales_listing_revisions WHERE id = $1 AND listing_id = $2`,
			[revisionId, listingId],
		);
		const rev = revRes.rows[0];
		if (!rev) {
			throw new BlogRuleError(404, "not_found", "指定された改訂版が見つかりません");
		}
		if (rev.status !== "accepted") {
			throw new BlogRuleError(400, "validation", "公開記録にできるのは採用済み（accepted）の版だけです", {
				fields: [{ field: "revision_id", message: `status=${rev.status} は記録できません` }],
			});
		}

		let normalizedUrl = rawUrl ?? listing.url;
		const effExternalId = externalId ?? listing.external_id;
		if (effExternalId && normalizedUrl) {
			const platRes = await client.query<SalesPlatformRow>(
				`SELECT * FROM sales_platforms WHERE code = $1`,
				[listing.platform],
			);
			const check = validatePlatformUrlAndId(
				listing.platform,
				effExternalId,
				normalizedUrl,
				platRes.rows[0]?.constraints,
			);
			if (!check.ok) {
				throwValidation([{ field: "url", message: check.message }]);
			}
			normalizedUrl = check.normalizedUrl;
		}

		const pubId = newId("spub");
		const ins = await client.query<SalesPublicationRow>(
			`INSERT INTO sales_publications
				(id, listing_id, revision_id, action, external_id, url, performed_by, performed_at, note, client_request_id)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9, $10)
			 RETURNING *`,
			[
				pubId,
				listingId,
				revisionId,
				action as PublicationAction,
				effExternalId,
				normalizedUrl,
				actor,
				performedAt.toISOString(),
				note,
				clientRequestId,
			],
		);

		const nextStatus: ListingStatus = action === "unpublish" ? "unpublished" : "published";
		const nextPublishedRevId = action === "unpublish" ? listing.published_revision_id : revisionId;

		// Link market_items if matching external_id exists
		let marketItemId = listing.market_item_id;
		if (effExternalId) {
			const mi = await client.query<{ id: string }>(
				`SELECT id FROM market_items WHERE platform = $1 AND external_id = $2 LIMIT 1`,
				[listing.platform, effExternalId],
			);
			if (mi.rows[0]) {
				marketItemId = mi.rows[0].id;
				await client.query(`UPDATE market_items SET is_own = TRUE, updated_at = NOW() WHERE id = $1`, [
					marketItemId,
				]);
			}
		}

		const updListing = await client.query<SalesListingRow>(
			`UPDATE sales_listings
			 SET status = $1,
			     published_revision_id = $2,
			     external_id = COALESCE($3, external_id),
			     url = COALESCE($4, url),
			     market_item_id = COALESCE($5, market_item_id),
			     drift_detected = FALSE,
			     drift_detail = NULL,
			     updated_at = NOW()
			 WHERE id = $6
			 RETURNING *`,
			[nextStatus, nextPublishedRevId, effExternalId, normalizedUrl, marketItemId, listingId],
		);

		await insertAuditLog(client, {
			actor,
			action: `listing_publication.${action}`,
			target_type: "sales_listing",
			target_id: listingId,
			after_data: { publication_id: pubId, revision_id: revisionId, action, external_id: effExternalId },
			request_id: requestId,
		});
		await client.query("COMMIT");

		return {
			created: true,
			publication: {
				...ins.rows[0],
				performed_at: toIsoString(ins.rows[0].performed_at),
			},
			listing: formatListingRow(updListing.rows[0]),
		};
	} catch (err) {
		await client.query("ROLLBACK");
		throw err;
	} finally {
		client.release();
	}
}

export async function upsertListingPerformance(
	listingId: string,
	week: string,
	raw: Record<string, unknown>,
	actor: string,
	requestId: string,
) {
	const errors: FieldValidationError[] = [];
	if (!ISO_WEEK_RE.test(week)) {
		errors.push({ field: "week", message: "YYYY-Www 形式の ISO 週が必要です" });
	}
	errors.push(...rejectUnknownKeys(raw, ["orders", "gross_yen", "fee_yen", "views", "note"]));

	const parseOptInt = (field: string, val: unknown): number | null => {
		if (val === undefined || val === null || val === "") return null;
		const n = Number(val);
		if (!Number.isInteger(n) || n < 0) {
			errors.push({ field, message: "0以上の整数または null を指定してください" });
			return null;
		}
		return n;
	};
	const orders = parseOptInt("orders", raw.orders);
	const grossYen = parseOptInt("gross_yen", raw.gross_yen);
	const feeYen = parseOptInt("fee_yen", raw.fee_yen);
	const views = parseOptInt("views", raw.views);
	const note = typeof raw.note === "string" ? raw.note.trim() : "";
	if (errors.length > 0) throwValidation(errors);

	const pool = getPool();
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		const listingRes = await client.query<{ id: string }>(
			`SELECT id FROM sales_listings WHERE id = $1`,
			[listingId],
		);
		if (!listingRes.rows[0]) {
			throw new BlogRuleError(404, "not_found", "出品が見つかりません");
		}
		const existRes = await client.query<SalesPerformanceRow>(
			`SELECT * FROM sales_performance WHERE listing_id = $1 AND week = $2 FOR UPDATE`,
			[listingId, week],
		);
		let saved: SalesPerformanceRow;
		if (existRes.rows[0]) {
			const upd = await client.query<SalesPerformanceRow>(
				`UPDATE sales_performance
				 SET orders = $1, gross_yen = $2, fee_yen = $3, views = $4, recorded_by = $5, note = $6, updated_at = NOW()
				 WHERE id = $7
				 RETURNING *`,
				[orders, grossYen, feeYen, views, actor, note, existRes.rows[0].id],
			);
			saved = upd.rows[0];
		} else {
			const ins = await client.query<SalesPerformanceRow>(
				`INSERT INTO sales_performance
					(id, listing_id, week, orders, gross_yen, fee_yen, views, recorded_by, note)
				 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
				 RETURNING *`,
				[newId("sperf"), listingId, week, orders, grossYen, feeYen, views, actor, note],
			);
			saved = ins.rows[0];
		}
		await insertAuditLog(client, {
			actor,
			action: existRes.rows[0] ? "performance.update" : "performance.create",
			target_type: "sales_performance",
			target_id: saved.id,
			after_data: { listing_id: listingId, week, orders, gross_yen: grossYen, fee_yen: feeYen, views },
			request_id: requestId,
		});
		await client.query("COMMIT");
		return {
			created: !existRes.rows[0],
			performance: {
				...saved,
				net_yen:
					saved.gross_yen !== null && saved.fee_yen !== null
						? saved.gross_yen - saved.fee_yen
						: null,
			},
		};
	} catch (err) {
		await client.query("ROLLBACK");
		throw err;
	} finally {
		client.release();
	}
}

export async function getSalesDashboardSummary(week: string = jstIsoWeek()) {
	const pool = getPool();
	const [platformsRes, runsRes, listingsRes, pendingRevRes, oppCountsRes, reportsRes, productsRes] =
		await Promise.all([
			pool.query<SalesPlatformRow>(`SELECT * FROM sales_platforms ORDER BY code`),
			pool.query<MarketResearchRunRow>(
				`SELECT * FROM market_research_runs WHERE week = $1 ORDER BY platform, updated_at DESC`,
				[week],
			),
			pool.query<
				SalesListingRow & {
					product_name: string;
					current_title: string | null;
					current_price_yen: number | null;
					proposed_count: string;
				}
			>(
				`SELECT l.*,
				        p.name AS product_name,
				        r.content->>'title' AS current_title,
				        (r.content->>'price_yen')::int AS current_price_yen,
				        (SELECT COUNT(*)::text FROM sales_listing_revisions pr WHERE pr.listing_id = l.id AND pr.status = 'proposed') AS proposed_count
				 FROM sales_listings l
				 JOIN sales_products p ON p.id = l.product_id
				 LEFT JOIN sales_listing_revisions r ON r.id = l.current_revision_id
				 ORDER BY l.updated_at DESC`,
			),
			pool.query<{ cnt: string }>(
				`SELECT COUNT(*)::text AS cnt FROM sales_listing_revisions WHERE status = 'proposed'`,
			),
			pool.query<{ status: string; cnt: string }>(
				`SELECT status, COUNT(*)::text AS cnt FROM market_opportunities GROUP BY status`,
			),
			pool.query<{ week: string; updated_at: Date | string }>(
				`SELECT week, updated_at FROM market_weekly_reports ORDER BY week DESC LIMIT 8`,
			),
			pool.query<SalesProductRow>(`SELECT * FROM sales_products ORDER BY updated_at DESC`),
		]);

	const runsByPlatform = new Map<string, MarketResearchRunRow>();
	for (const run of runsRes.rows) {
		if (!runsByPlatform.has(run.platform) || run.run_type === "weekly") {
			runsByPlatform.set(run.platform, run);
		}
	}

	const listings = listingsRes.rows.map((row) => ({
		...formatListingRow(row),
		product_name: row.product_name,
		current_title: row.current_title,
		current_price_yen: row.current_price_yen,
		proposed_count: Number(row.proposed_count ?? 0),
	}));

	const unpublishedChangesCount = listings.filter(
		(l) => l.publish_sync === "unpublished_changes",
	).length;
	const driftCount = listings.filter((l) => l.publish_sync === "drift_detected").length;

	const oppCounts: Record<string, number> = {};
	for (const r of oppCountsRes.rows) {
		oppCounts[r.status] = Number(r.cnt);
	}

	return {
		week,
		platforms: platformsRes.rows.map((p) => {
			const run = runsByPlatform.get(p.code) ?? null;
			return {
				code: p.code,
				name: p.name,
				enabled: p.enabled,
				run: run
					? {
							...run,
							started_at: toIsoString(run.started_at),
							heartbeat_at: toIsoString(run.heartbeat_at),
							finished_at: run.finished_at ? toIsoString(run.finished_at) : null,
						}
					: null,
			};
		}),
		listings,
		products: productsRes.rows,
		counts: {
			pending_revisions: Number(pendingRevRes.rows[0]?.cnt ?? 0),
			proposed_opportunities: oppCounts.proposed ?? 0,
			unpublished_changes: unpublishedChangesCount,
			drift_detected: driftCount,
		},
		opportunity_counts: oppCounts,
		recent_reports: reportsRes.rows.map((r) => ({
			week: r.week,
			updated_at: toIsoString(r.updated_at),
		})),
	};
}
