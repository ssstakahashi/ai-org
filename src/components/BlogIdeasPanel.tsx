"use client";

import {
	useActionState,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useTransition,
	type FormEvent,
	type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import {
	addBlogIdeaTagsAction,
	setBlogIdeaTagAction,
	setBlogIdeaUseAction,
	uploadBlogIdeasAction,
	type UploadBlogIdeasState,
} from "@/app/blog-ideas/actions";
import { SideBusinessQuadrantMap } from "@/components/SideBusinessQuadrantMap";
import { StatusIcon } from "@/components/StatusIcon";
import { BLOG_IDEAS_SHEET_LABEL, type BlogIdeasSheetKey } from "@/lib/bulletin-board";
import { masterTintStyle } from "@/lib/colors";
import {
	BLOG_IDEA_DRAFT_COVERAGE_LABEL,
	BLOG_IDEA_MEDIA_OPTIONS,
	BLOG_IDEA_MEDIUM_LABEL,
	blogIdeaDraftCoverage,
	formatBlogIdeaUse,
	type BlogIdeaMedium,
} from "@/lib/blog-ideas";
import type { BlogIdeaRow, BlogIdeaUse } from "@/lib/blog-ideas-sheets";
import { compareBlogIdeas } from "@/lib/blog-ideas";
import {
	getSideBusinessSortMetrics,
	SIDE_BUSINESS_QUADRANTS,
	formatAxisUsd,
	scoreSideBusinessIdeas,
} from "@/lib/sidebusiness-quadrant";
import { formatInAppTz } from "@/lib/timezone";
import type { Tag } from "@/lib/types";

type Props = {
	sheet: BlogIdeasSheetKey;
	rows: BlogIdeaRow[];
	tags: Tag[];
};

const URL_RE = /(https?:\/\/[^\s<>;、,）)]+)/g;
const uploadInitial: UploadBlogIdeasState = {
	error: null,
	ok: false,
	inserted: 0,
	updated: 0,
};

type BlogIdeaListSort =
	| "no"
	| "title"
	| "category"
	| "updated_desc"
	| "updated_asc"
	| "difficulty_desc"
	| "difficulty_asc"
	| "income_desc"
	| "income_asc";

const BLOG_IDEA_LIST_SORT_OPTIONS: { value: BlogIdeaListSort; label: string; sideBusinessOnly?: boolean }[] =
	[
		{ value: "no", label: "No. 順" },
		{ value: "title", label: "タイトル順" },
		{ value: "category", label: "カテゴリ順" },
		{ value: "updated_desc", label: "更新が新しい順" },
		{ value: "updated_asc", label: "更新が古い順" },
		{ value: "difficulty_desc", label: "参入障壁が高い順", sideBusinessOnly: true },
		{ value: "difficulty_asc", label: "参入障壁が低い順", sideBusinessOnly: true },
		{ value: "income_desc", label: "収入が多い順", sideBusinessOnly: true },
		{ value: "income_asc", label: "収入が少ない順", sideBusinessOnly: true },
	];

const SORT_STORAGE_PREFIX = "ai-org:blog-ideas-sort:";
const FILTER_STORAGE_PREFIX = "ai-org:blog-ideas-filter:";

const COVERAGE_FILTERS = ["all", "none", "blog", "x", "both"] as const;
type CoverageFilter = (typeof COVERAGE_FILTERS)[number];

type BlogIdeaListFilter = {
	query: string;
	coverage: CoverageFilter;
	category: string;
	tagId: string;
};

const EMPTY_FILTER: BlogIdeaListFilter = {
	query: "",
	coverage: "all",
	category: "",
	tagId: "",
};

function isBlogIdeaListSort(value: string): value is BlogIdeaListSort {
	return BLOG_IDEA_LIST_SORT_OPTIONS.some((option) => option.value === value);
}

function isSideBusinessMetricSort(sort: BlogIdeaListSort): boolean {
	return sort.startsWith("difficulty_") || sort.startsWith("income_");
}

function formatWhen(value: string) {
	const formatted = formatInAppTz(value, {
		year: "numeric",
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
	return formatted || value || "—";
}

function sortBlogIdeaRows(
	rows: BlogIdeaRow[],
	sort: BlogIdeaListSort,
	metricsById: Map<string, ReturnType<typeof getSideBusinessSortMetrics>>,
): BlogIdeaRow[] {
	const list = [...rows];
	const tieBreak = (a: BlogIdeaRow, b: BlogIdeaRow) => compareBlogIdeas(a, b);

	if (sort === "no") {
		list.sort(tieBreak);
		return list;
	}

	if (sort === "updated_desc" || sort === "updated_asc") {
		const sign = sort === "updated_desc" ? -1 : 1;
		list.sort((a, b) => {
			const au = a.updated_at.trim();
			const bu = b.updated_at.trim();
			if (au && bu && au !== bu) return au.localeCompare(bu) * sign;
			if (au && !bu) return -1 * sign;
			if (!au && bu) return 1 * sign;
			return tieBreak(a, b);
		});
		return list;
	}

	if (sort === "title") {
		list.sort((a, b) => a.title.localeCompare(b.title, "ja") || tieBreak(a, b));
		return list;
	}

	if (sort === "category") {
		list.sort((a, b) => {
			const ac = a.category.trim();
			const bc = b.category.trim();
			if (ac && bc && ac !== bc) return ac.localeCompare(bc, "ja");
			if (ac && !bc) return -1;
			if (!ac && bc) return 1;
			return tieBreak(a, b);
		});
		return list;
	}

	const metricKey = sort.startsWith("difficulty_") ? "difficultyScore" : "monthlyUsd";
	const desc = sort.endsWith("_desc");

	list.sort((a, b) => {
		const am = metricsById.get(a.id);
		const bm = metricsById.get(b.id);
		if (am && bm) {
			const av = am[metricKey];
			const bv = bm[metricKey];
			if (av !== bv) return desc ? bv - av : av - bv;
		} else if (am && !bm) return -1;
		else if (!am && bm) return 1;
		return tieBreak(a, b);
	});
	return list;
}

function isCoverageFilter(value: string): value is CoverageFilter {
	return (COVERAGE_FILTERS as readonly string[]).includes(value);
}

function readStoredSort(sheet: BlogIdeasSheetKey): BlogIdeaListSort {
	try {
		const stored = localStorage.getItem(`${SORT_STORAGE_PREFIX}${sheet}`);
		if (
			stored &&
			isBlogIdeaListSort(stored) &&
			(sheet === "sidebusiness" || !isSideBusinessMetricSort(stored))
		) {
			return stored;
		}
	} catch {
		// ignore
	}
	return "no";
}

function readStoredFilter(sheet: BlogIdeasSheetKey): BlogIdeaListFilter {
	try {
		const raw = localStorage.getItem(`${FILTER_STORAGE_PREFIX}${sheet}`);
		if (!raw) return EMPTY_FILTER;
		const parsed = JSON.parse(raw) as Partial<BlogIdeaListFilter>;
		return {
			query: typeof parsed.query === "string" ? parsed.query : "",
			coverage:
				typeof parsed.coverage === "string" && isCoverageFilter(parsed.coverage)
					? parsed.coverage
					: "all",
			category: typeof parsed.category === "string" ? parsed.category : "",
			tagId: typeof parsed.tagId === "string" ? parsed.tagId : "",
		};
	} catch {
		return EMPTY_FILTER;
	}
}

function writeStoredFilter(sheet: BlogIdeasSheetKey, filter: BlogIdeaListFilter) {
	try {
		localStorage.setItem(`${FILTER_STORAGE_PREFIX}${sheet}`, JSON.stringify(filter));
	} catch {
		// ignore
	}
}

function blogIdeaSearchText(row: BlogIdeaRow): string {
	return [
		row.no,
		row.title,
		row.category,
		row.summary,
		row.badge,
		...row.tags.map((tag) => tag.name),
		...row.details.flatMap((detail) => [detail.label, detail.value]),
		...row.uses.map((use) => formatBlogIdeaUse(use)),
	]
		.join("\n")
		.toLocaleLowerCase("ja");
}

function matchesNarrowFilter(
	row: BlogIdeaRow,
	filter: BlogIdeaListFilter,
	searchText: string,
): boolean {
	if (filter.category && row.category.trim() !== filter.category) return false;
	if (filter.tagId && !row.tags.some((tag) => tag.id === filter.tagId)) return false;
	const tokens = filter.query.trim().toLocaleLowerCase("ja").split(/[\s\u3000]+/).filter(Boolean);
	return tokens.every((token) => searchText.includes(token));
}

function truncate(text: string, max = 80) {
	const trimmed = text.trim();
	if (!trimmed) return "—";
	if (trimmed.length <= max) return trimmed;
	return `${trimmed.slice(0, max)}…`;
}

function TextWithLinks({ text }: { text: string }) {
	const trimmed = text.trim();
	if (!trimmed) return "—";
	const parts = trimmed.split(URL_RE);
	return (
		<>
			{parts.map((part, index) =>
				/^https?:\/\//i.test(part) ? (
					<a
						key={`${part}-${index}`}
						href={part}
						target="_blank"
						rel="noreferrer"
						className="automation-link"
					>
						{part}
					</a>
				) : (
					<span key={`${part}-${index}`}>{part}</span>
				),
			)}
		</>
	);
}

function ActionButtonIcon({ children }: { children: ReactNode }) {
	return <span className="x-schedule-action-icon">{children}</span>;
}

function BlogIdeasUpload({ sheet }: { sheet: BlogIdeasSheetKey }) {
	const router = useRouter();
	const [uploadState, uploadAction, uploadPending] = useActionState(
		uploadBlogIdeasAction,
		uploadInitial,
	);

	useEffect(() => {
		if (!uploadState.ok) return;
		router.refresh();
	}, [uploadState, router]);

	return (
		<>
			<form action={uploadAction} className="task-form">
				<input type="hidden" name="topic" value={sheet} />
				<label>
					<span>CSV アップロード</span>
					<input type="file" name="file" accept=".csv,text/csv" required />
				</label>
				<button type="submit" className="primary" disabled={uploadPending}>
					{uploadPending ? "取り込み中…" : "アップロード"}
				</button>
			</form>
			<p className="field-hint">
				UTF-8 の CSV です。1行目はヘッダー（No. / 記事タイトル案またはネタ / カテゴリ /
				概要）。同じ No. は上書きし、転用先とタグの記録は残します。
			</p>
			{uploadState.error ? <p className="run-due-message">{uploadState.error}</p> : null}
			{uploadState.ok ? (
				<p className="field-hint">
					{uploadState.inserted} 件追加、{uploadState.updated} 件更新しました。
				</p>
			) : null}
		</>
	);
}

function hasUse(uses: BlogIdeaUse[], medium: BlogIdeaMedium, destination: string) {
	return uses.some((use) => use.medium === medium && use.destination === destination);
}

function sortTags(tags: Tag[]): Tag[] {
	return [...tags].sort((a, b) => a.name.localeCompare(b.name, "ja"));
}

function IdeaTagChips({ tags }: { tags: Tag[] }) {
	if (tags.length === 0) return null;
	return (
		<span className="tag-list">
			{tags.map((tag) => (
				<span
					key={tag.id}
					className="tag-chip"
					style={masterTintStyle(tag.color, tag.text_color)}
				>
					{tag.name}
				</span>
			))}
		</span>
	);
}

export function BlogIdeasPanel({ sheet, rows, tags }: Props) {
	const router = useRouter();
	const detailDialogRef = useRef<HTMLDialogElement>(null);
	const [detailing, setDetailing] = useState<BlogIdeaRow | null>(null);
	const [availableTags, setAvailableTags] = useState(tags);
	const [newTagName, setNewTagName] = useState("");
	const [useError, setUseError] = useState<string | null>(null);
	const [tagError, setTagError] = useState<string | null>(null);
	const [usePending, startUseTransition] = useTransition();
	const [tagPending, startTagTransition] = useTransition();
	const [listSort, setListSort] = useState<BlogIdeaListSort>("no");
	const [listFilter, setListFilter] = useState<BlogIdeaListFilter>(EMPTY_FILTER);
	const [prefsSheet, setPrefsSheet] = useState(sheet);
	if (prefsSheet !== sheet) {
		setPrefsSheet(sheet);
		setListSort(readStoredSort(sheet));
		setListFilter(readStoredFilter(sheet));
	}
	const sidePlacement = useMemo(
		() => (sheet === "sidebusiness" ? scoreSideBusinessIdeas(rows) : null),
		[sheet, rows],
	);
	const sideBusinessMetrics = useMemo(() => {
		if (sheet !== "sidebusiness") return new Map<string, ReturnType<typeof getSideBusinessSortMetrics>>();
		const map = new Map<string, ReturnType<typeof getSideBusinessSortMetrics>>();
		for (const row of rows) {
			const metrics = getSideBusinessSortMetrics(row);
			if (metrics) map.set(row.id, metrics);
		}
		return map;
	}, [sheet, rows]);
	const categoryOptions = useMemo(() => {
		const names = new Set<string>();
		for (const row of rows) {
			const category = row.category.trim();
			if (category) names.add(category);
		}
		return [...names].sort((a, b) => a.localeCompare(b, "ja"));
	}, [rows]);
	const tagOptions = useMemo(() => {
		const byId = new Map<string, Tag>();
		for (const row of rows) {
			for (const tag of row.tags) byId.set(tag.id, tag);
		}
		return sortTags([...byId.values()]);
	}, [rows]);
	const searchTextById = useMemo(() => {
		const map = new Map<string, string>();
		for (const row of rows) map.set(row.id, blogIdeaSearchText(row));
		return map;
	}, [rows]);
	const activeCategory = categoryOptions.includes(listFilter.category) ? listFilter.category : "";
	const activeTagId = tagOptions.some((tag) => tag.id === listFilter.tagId) ? listFilter.tagId : "";
	const narrowedRows = useMemo(() => {
		const filter = { ...listFilter, category: activeCategory, tagId: activeTagId };
		return rows.filter((row) =>
			matchesNarrowFilter(row, filter, searchTextById.get(row.id) ?? ""),
		);
	}, [rows, listFilter, activeCategory, activeTagId, searchTextById]);
	const coverageCounts = useMemo(() => {
		const counts: Record<Exclude<CoverageFilter, "all">, number> = {
			none: 0,
			blog: 0,
			x: 0,
			both: 0,
		};
		for (const row of narrowedRows) counts[blogIdeaDraftCoverage(row.uses)] += 1;
		return counts;
	}, [narrowedRows]);
	const filteredRows = useMemo(() => {
		if (listFilter.coverage === "all") return narrowedRows;
		return narrowedRows.filter((row) => blogIdeaDraftCoverage(row.uses) === listFilter.coverage);
	}, [narrowedRows, listFilter.coverage]);
	const sortOptions = useMemo(
		() =>
			BLOG_IDEA_LIST_SORT_OPTIONS.filter(
				(option) => sheet === "sidebusiness" || !option.sideBusinessOnly,
			),
		[sheet],
	);
	const activeSort = sortOptions.some((option) => option.value === listSort) ? listSort : "no";
	const sortedRows = useMemo(
		() => sortBlogIdeaRows(filteredRows, activeSort, sideBusinessMetrics),
		[filteredRows, activeSort, sideBusinessMetrics],
	);
	const filterActive =
		listFilter.query.trim() !== "" ||
		listFilter.coverage !== "all" ||
		activeCategory !== "" ||
		activeTagId !== "";

	useLayoutEffect(() => {
		setListSort(readStoredSort(sheet));
		setListFilter(readStoredFilter(sheet));
	}, [sheet]);

	function changeListSort(value: BlogIdeaListSort) {
		setListSort(value);
		try {
			localStorage.setItem(`${SORT_STORAGE_PREFIX}${sheet}`, value);
		} catch {
			// ignore
		}
	}

	function changeListFilter(patch: Partial<BlogIdeaListFilter>) {
		setListFilter((current) => {
			const next = { ...current, ...patch };
			writeStoredFilter(sheet, next);
			return next;
		});
	}

	function clearListFilter() {
		setListFilter(EMPTY_FILTER);
		writeStoredFilter(sheet, EMPTY_FILTER);
	}
	const detailPlacement =
		detailing && sidePlacement
			? (sidePlacement.points.find((point) => point.id === detailing.id) ?? null)
			: null;

	useEffect(() => {
		setAvailableTags(tags);
	}, [tags]);
	const closeDetailDialog = useCallback(() => {
		detailDialogRef.current?.close();
		setDetailing(null);
		setUseError(null);
		setTagError(null);
		setNewTagName("");
	}, []);

	function openDetail(row: BlogIdeaRow) {
		flushSync(() => {
			setUseError(null);
			setTagError(null);
			setNewTagName("");
			setDetailing(row);
		});
		detailDialogRef.current?.showModal();
	}

	function toggleUse(medium: BlogIdeaMedium, destination: string, enabled: boolean) {
		if (!detailing) return;
		const ideaId = detailing.id;
		setUseError(null);
		setDetailing((current) => {
			if (!current || current.id !== ideaId) return current;
			const uses = enabled
				? [...current.uses, { medium, destination }]
				: current.uses.filter(
						(use) => !(use.medium === medium && use.destination === destination),
					);
			return { ...current, uses };
		});
		startUseTransition(async () => {
			try {
				const formData = new FormData();
				formData.set("idea_id", ideaId);
				formData.set("medium", medium);
				formData.set("destination", destination);
				formData.set("enabled", enabled ? "1" : "0");
				await setBlogIdeaUseAction(formData);
				router.refresh();
			} catch (error) {
				setUseError(error instanceof Error ? error.message : "転用先の更新に失敗しました");
				router.refresh();
			}
		});
	}

	function toggleTag(tag: Tag, enabled: boolean) {
		if (!detailing) return;
		const ideaId = detailing.id;
		setTagError(null);
		setDetailing((current) => {
			if (!current || current.id !== ideaId) return current;
			const next = enabled
				? sortTags([...current.tags.filter((item) => item.id !== tag.id), tag])
				: current.tags.filter((item) => item.id !== tag.id);
			return { ...current, tags: next };
		});
		startTagTransition(async () => {
			try {
				const formData = new FormData();
				formData.set("idea_id", ideaId);
				formData.set("tag_id", tag.id);
				formData.set("enabled", enabled ? "1" : "0");
				await setBlogIdeaTagAction(formData);
				router.refresh();
			} catch (error) {
				setTagError(error instanceof Error ? error.message : "タグの更新に失敗しました");
				router.refresh();
			}
		});
	}

	function addTags(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!detailing) return;
		const names = newTagName.trim();
		if (!names) return;
		const ideaId = detailing.id;
		setTagError(null);
		startTagTransition(async () => {
			try {
				const formData = new FormData();
				formData.set("idea_id", ideaId);
				formData.set("names", names);
				const created = await addBlogIdeaTagsAction(formData);
				setNewTagName("");
				setAvailableTags((current) => {
					const byId = new Map(current.map((tag) => [tag.id, tag]));
					for (const tag of created) byId.set(tag.id, tag);
					return sortTags([...byId.values()]);
				});
				setDetailing((current) => {
					if (!current || current.id !== ideaId) return current;
					const byId = new Map(current.tags.map((tag) => [tag.id, tag]));
					for (const tag of created) byId.set(tag.id, tag);
					return { ...current, tags: sortTags([...byId.values()]) };
				});
				router.refresh();
			} catch (error) {
				setTagError(error instanceof Error ? error.message : "タグの追加に失敗しました");
				router.refresh();
			}
		});
	}

	return (
		<section className="panel">
			<div className="panel-head">
				<h2>
					{BLOG_IDEAS_SHEET_LABEL[sheet]}（
					{filterActive ? `${sortedRows.length} / ${rows.length}` : rows.length}）
				</h2>
				<div className="task-actions">
					{rows.length > 0 ? (
						<label className="requirement-app-sort-field">
							<span className="requirement-list-sort-label">並び替え</span>
							<select
								className="requirement-app-sort"
								value={activeSort}
								aria-label="ネタ一覧の並び替え"
								onChange={(event) => {
									const value = event.target.value;
									if (isBlogIdeaListSort(value)) changeListSort(value);
								}}
							>
								{sortOptions.map((option) => (
									<option key={option.value} value={option.value}>
										{option.label}
									</option>
								))}
							</select>
						</label>
					) : null}
					<button type="button" onClick={() => router.refresh()}>
						再読み込み
					</button>
				</div>
			</div>
			<div className="x-schedule">
				<BlogIdeasUpload key={sheet} sheet={sheet} />

				{rows.length > 0 ? (
					<div className="apps-filters">
						<div className="apps-filter-row">
							<p className="apps-filter-label">キーワード</p>
							<input
								type="search"
								value={listFilter.query}
								placeholder="タイトル、概要、詳細、タグ"
								aria-label="キーワードで絞り込み"
								onChange={(event) => changeListFilter({ query: event.target.value })}
							/>
						</div>
						<div className="apps-filter-row">
							<p className="apps-filter-label">下書き</p>
							<div className="view-tabs" role="group" aria-label="下書きで絞り込み">
								<button
									type="button"
									className={listFilter.coverage === "all" ? "view-tab active" : "view-tab"}
									aria-pressed={listFilter.coverage === "all"}
									onClick={() => changeListFilter({ coverage: "all" })}
								>
									すべて（{narrowedRows.length}）
								</button>
								{(["none", "blog", "x", "both"] as const).map((coverage) => {
									const active = listFilter.coverage === coverage;
									return (
										<button
											key={coverage}
											type="button"
											className={active ? "view-tab active" : "view-tab"}
											aria-pressed={active}
											onClick={() => changeListFilter({ coverage })}
										>
											{BLOG_IDEA_DRAFT_COVERAGE_LABEL[coverage]}（{coverageCounts[coverage]}）
										</button>
									);
								})}
							</div>
						</div>
						{categoryOptions.length > 0 || tagOptions.length > 0 ? (
							<div className="requirement-list-toolbar">
								{categoryOptions.length > 0 ? (
									<label className="requirement-app-sort-field">
										<span className="requirement-list-sort-label">カテゴリ</span>
										<select
											className="requirement-app-sort"
											value={activeCategory}
											aria-label="カテゴリで絞り込み"
											onChange={(event) => changeListFilter({ category: event.target.value })}
										>
											<option value="">すべて</option>
											{categoryOptions.map((category) => (
												<option key={category} value={category}>
													{category}
												</option>
											))}
										</select>
									</label>
								) : null}
								{tagOptions.length > 0 ? (
									<label className="requirement-app-sort-field">
										<span className="requirement-list-sort-label">タグ</span>
										<select
											className="requirement-app-sort"
											value={activeTagId}
											aria-label="タグで絞り込み"
											onChange={(event) => changeListFilter({ tagId: event.target.value })}
										>
											<option value="">すべて</option>
											{tagOptions.map((tag) => (
												<option key={tag.id} value={tag.id}>
													{tag.name}
												</option>
											))}
										</select>
									</label>
								) : null}
							</div>
						) : null}
						{filterActive ? (
							<div>
								<button type="button" onClick={clearListFilter}>
									絞り込み解除
								</button>
							</div>
						) : null}
					</div>
				) : null}

				{sheet === "sidebusiness" ? (
					<>
						{filterActive ? (
							<p className="field-hint">4象限は、絞り込み前の全件です。</p>
						) : null}
						<SideBusinessQuadrantMap rows={rows} onSelect={openDetail} />
					</>
				) : null}

				{rows.length === 0 ? (
					<p className="empty">
						{BLOG_IDEAS_SHEET_LABEL[sheet]} のネタはまだありません。
					</p>
				) : sortedRows.length === 0 ? (
					<p className="empty">
						条件に合うネタはありません。{" "}
						<button type="button" onClick={clearListFilter}>
							絞り込み解除
						</button>
					</p>
				) : (
					<div className="x-schedule-scroll">
						<table className="x-schedule-table">
							<thead>
								<tr>
									<th>No.</th>
									<th>更新</th>
									<th>ネタ</th>
									<th>下書き</th>
									<th className="actions-col">操作</th>
								</tr>
							</thead>
							<tbody>
								{sortedRows.map((row) => (
									<tr key={row.id}>
										<td className="meta-cell">
											<p className="x-schedule-when">{row.no ? `No. ${row.no}` : "—"}</p>
											{row.badge ? <p className="field-hint">{row.badge}</p> : null}
										</td>
										<td className="meta-cell">
											<p className="x-schedule-when">{formatWhen(row.updated_at)}</p>
										</td>
										<td className="content-cell">
											<button
												type="button"
												className="x-schedule-content-btn"
												onClick={() => openDetail(row)}
											>
												<p className="x-schedule-post-title">{row.title}</p>
												<p className="x-schedule-post-body">{truncate(row.summary)}</p>
												{row.category ? (
													<p className="x-schedule-post-chars">{row.category}</p>
												) : null}
												<IdeaTagChips tags={row.tags} />
											</button>
										</td>
										<td className="meta-cell">
											<p className="x-schedule-when">
												{BLOG_IDEA_DRAFT_COVERAGE_LABEL[blogIdeaDraftCoverage(row.uses)]}
											</p>
											{row.uses.length > 0 ? (
												<p className="field-hint">
													{row.uses.map(formatBlogIdeaUse).join(" / ")}
												</p>
											) : null}
										</td>
										<td className="actions-col">
											<div className="x-schedule-actions">
												<button
													type="button"
													className="x-schedule-action-btn x-action-edit"
													onClick={() => openDetail(row)}
												>
													<ActionButtonIcon>
														<StatusIcon
															status="scheduled"
															className="x-schedule-action-svg"
														/>
													</ActionButtonIcon>
													<span>確認</span>
												</button>
											</div>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}

				<dialog
					ref={detailDialogRef}
					className="task-dialog task-dialog-docked"
					onClick={(event) => {
						if (event.target === detailDialogRef.current) closeDetailDialog();
					}}
				>
					<div className="task-dialog-panel task-dialog-panel-docked">
						<div className="task-dialog-head">
							<h2>ネタの確認</h2>
							<button type="button" className="ghost" onClick={closeDetailDialog}>
								閉じる
							</button>
						</div>
						{detailing ? (
							<div className="task-detail task-dialog-scroll">
								<div className="task-meta">
									{detailing.no ? <span>No. {detailing.no}</span> : null}
									<span>{BLOG_IDEAS_SHEET_LABEL[detailing.sheet]}</span>
									{detailing.category ? <span>{detailing.category}</span> : null}
									{detailing.badge ? <span>{detailing.badge}</span> : null}
									<span>更新 {formatWhen(detailing.updated_at)}</span>
								</div>
								<IdeaTagChips tags={detailing.tags} />
								<h3 className="task-detail-title">{detailing.title}</h3>
								{detailPlacement ? (
									<p className="notes">
										{SIDE_BUSINESS_QUADRANTS[detailPlacement.quadrant].label}
										（{SIDE_BUSINESS_QUADRANTS[detailPlacement.quadrant].hint}）· 参入難易度{" "}
										{detailPlacement.difficultyLabel} · 副業時の月収目安{" "}
										{formatAxisUsd(detailPlacement.monthlyUsd)}
										{detailPlacement.mainMonthlyUsd
											? ` · 本業化 ${formatAxisUsd(detailPlacement.mainMonthlyUsd)}`
											: ""}
									</p>
								) : null}
								{detailing.details.map((item) => (
									<p key={item.label} className="notes">
										{item.label}: <TextWithLinks text={item.value} />
									</p>
								))}
								<p className="notes">転用先</p>
								<p className="field-hint">
									使った媒体にチェックします。ブログと X の両方を付けられます。
								</p>
								{useError ? <p className="run-due-message">{useError}</p> : null}
								{(["blog", "x"] as const).map((medium) => (
									<div key={medium}>
										<p className="notes">{BLOG_IDEA_MEDIUM_LABEL[medium]}</p>
										{BLOG_IDEA_MEDIA_OPTIONS.filter((option) => option.medium === medium).map(
											(option) => (
												<label
													key={`${option.medium}:${option.destination}`}
													className="inline-check"
												>
													<input
														type="checkbox"
														checked={hasUse(
															detailing.uses,
															option.medium,
															option.destination,
														)}
														disabled={usePending}
														onChange={(event) =>
															toggleUse(
																option.medium,
																option.destination,
																event.target.checked,
															)
														}
													/>
													{option.label}
												</label>
											),
										)}
									</div>
								))}
								<fieldset className="tag-fieldset">
									<legend>タグ</legend>
									<p className="field-hint">
										ページ台帳と同じタグです。チェックで付け外しできます。
									</p>
									{tagError ? <p className="run-due-message">{tagError}</p> : null}
									{availableTags.length > 0 ? (
										<div className="tag-options">
											{availableTags.map((tag) => (
												<label
													key={tag.id}
													className="tag-option"
													style={masterTintStyle(tag.color, tag.text_color)}
												>
													<input
														type="checkbox"
														checked={detailing.tags.some((item) => item.id === tag.id)}
														disabled={tagPending}
														onChange={(event) => toggleTag(tag, event.target.checked)}
													/>
													<span>{tag.name}</span>
												</label>
											))}
										</div>
									) : (
										<p className="field-hint">まだタグがありません。下の欄から追加できます。</p>
									)}
									<form onSubmit={addTags}>
										<label className="new-tag-field">
											<span>新規タグ（カンマ区切りで追加）</span>
											<input
												value={newTagName}
												placeholder="例: 季節, 事例"
												onChange={(event) => setNewTagName(event.target.value)}
											/>
										</label>
										<button type="submit" disabled={tagPending || !newTagName.trim()}>
											{tagPending ? "保存中…" : "追加"}
										</button>
									</form>
								</fieldset>
							</div>
						) : null}
					</div>
				</dialog>
			</div>
		</section>
	);
}
