"use client";

import { useRouter } from "next/navigation";
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	type CSSProperties,
	type DragEvent,
	type ReactNode,
} from "react";
import {
	createApp,
	deleteApp,
	reorderApps,
	updateApp,
} from "@/app/actions";
import { masterTintStyle, valueChipStyle } from "@/lib/colors";
import { devPolicyFrameStyle } from "@/components/DevPolicyLegend";
import {
	DEV_POLICY_OPTIONS,
	DEV_POLICY_OTHER_META,
	DEV_POLICY_UNSET_META,
	formatMasterLabel,
	getDevPolicyMeta,
	type AppEntry,
	type AppGroup,
	type AppName,
	type AppType,
} from "@/lib/types";

type Props = {
	apps: AppEntry[];
	appGroups: AppGroup[];
	appNames: AppName[];
	appTypes: AppType[];
};

const APP_HEADERS = [
	"並び",
	"AppGroup",
	"App",
	"AppType",
	"開発方針",
	"開発フォルダ",
	"フロント",
	"css",
	"バックエンド",
	"DB",
	"Storage",
	"PORT",
	"認証",
	"ステージングURL",
	"Hosting",
	"本番URL",
	"担当",
	"最終デプロイ日",
	"備考",
] as const;

const ALL = "__all__";
const EMPTY = "__empty__";

const APP_STACK_FIELDS = [
	"frontend",
	"css",
	"backend",
	"db",
	"storage",
	"port",
	"auth",
	"hosting",
] as const;

type AppStackField = (typeof APP_STACK_FIELDS)[number];

function collectAppStackSuggestions(
	apps: AppEntry[],
	field: AppStackField,
): string[] {
	const seen = new Set<string>();
	const values: string[] = [];
	for (const app of apps) {
		const raw = app[field].trim();
		if (!raw || seen.has(raw)) continue;
		seen.add(raw);
		values.push(raw);
	}
	return values.sort((a, b) => a.localeCompare(b, "ja"));
}

type AutocompleteInputProps = {
	formId?: string;
	name: string;
	defaultValue?: string;
	suggestions: string[];
	"aria-label": string;
	className?: string;
	listId: string;
};

function AutocompleteInput({
	formId,
	name,
	defaultValue = "",
	suggestions,
	"aria-label": ariaLabel,
	className,
	listId,
}: AutocompleteInputProps) {
	return (
		<>
			<input
				form={formId}
				name={name}
				defaultValue={defaultValue}
				aria-label={ariaLabel}
				className={className}
				list={listId}
				autoComplete="off"
			/>
			<datalist id={listId}>
				{suggestions.map((value) => (
					<option key={value} value={value} />
				))}
			</datalist>
		</>
	);
}

function withSortOrders<T extends { id: string; sort_order: number }>(items: T[]): T[] {
	return items.map((item, index) => ({
		...item,
		sort_order: (index + 1) * 10,
	}));
}

type FilterRowProps = {
	label: string;
	options: { value: string; label: string }[];
	value: string;
	onChange: (value: string) => void;
	renderOption?: (option: { value: string; label: string }) => ReactNode;
	optionStyle?: (option: { value: string; label: string }) => CSSProperties | undefined;
};

function FilterRow({
	label,
	options,
	value,
	onChange,
	renderOption,
	optionStyle,
}: FilterRowProps) {
	if (options.length === 0) return null;

	return (
		<div className="apps-filter-row">
			<p className="apps-filter-label">{label}</p>
			<div className="view-tabs" role="group" aria-label={label}>
				<button
					type="button"
					className={value === ALL ? "view-tab active" : "view-tab"}
					aria-pressed={value === ALL}
					onClick={() => onChange(ALL)}
				>
					すべて
				</button>
				{options.map((option) => {
					const active = value === option.value;
					return (
						<button
							key={option.value}
							type="button"
							className={active ? "view-tab active" : "view-tab"}
							aria-pressed={active}
							style={optionStyle?.(option)}
							onClick={() => onChange(option.value)}
						>
							{renderOption ? renderOption(option) : option.label}
						</button>
					);
				})}
			</div>
		</div>
	);
}

type DevPolicyFieldProps = {
	formId?: string;
	name?: string;
	defaultValue?: string;
	className?: string;
};

/** 開発方針をボタンで選ぶ。定番以外の値は「その他」の自由入力で扱い、既存の値は変えない。 */
function DevPolicyField({
	formId,
	name = "dev_policy",
	defaultValue = "",
	className,
}: DevPolicyFieldProps) {
	const [value, setValue] = useState(defaultValue);
	const isPreset = (DEV_POLICY_OPTIONS as readonly string[]).includes(value);
	const [otherOpen, setOtherOpen] = useState(
		defaultValue.trim() !== "" &&
			!(DEV_POLICY_OPTIONS as readonly string[]).includes(defaultValue),
	);

	function choose(next: string) {
		setValue(next);
		setOtherOpen(false);
	}

	function openOther() {
		if (isPreset) setValue("");
		setOtherOpen(true);
	}

	const unset = value === "" && !otherOpen;

	return (
		<div
			className={["dev-policy-buttons", className].filter(Boolean).join(" ")}
			role="group"
			aria-label="開発方針"
		>
			<input type="hidden" form={formId} name={name} value={value} />
			<button
				type="button"
				className={`dev-policy-button dev-policy-button-unset${unset ? " is-current" : ""}`}
				style={devPolicyFrameStyle(DEV_POLICY_UNSET_META)}
				aria-pressed={unset}
				onClick={() => choose("")}
			>
				未設定
			</button>
			{DEV_POLICY_OPTIONS.map((option) => {
				const meta = getDevPolicyMeta(option);
				const active = !otherOpen && value === option;
				return (
					<button
						key={option}
						type="button"
						className={`dev-policy-button${active ? " is-current" : ""}`}
						style={devPolicyFrameStyle(meta)}
						aria-pressed={active}
						onClick={() => choose(option)}
					>
						<span className="dev-policy-icon" aria-hidden="true">
							{meta.icon}
						</span>
						{option}
					</button>
				);
			})}
			<button
				type="button"
				className={`dev-policy-button dev-policy-button-other${otherOpen ? " is-current" : ""}`}
				style={devPolicyFrameStyle(DEV_POLICY_OTHER_META)}
				aria-pressed={otherOpen}
				onClick={openOther}
			>
				その他
			</button>
			{otherOpen ? (
				<input
					type="text"
					className="dev-policy-other-input"
					value={value}
					placeholder="自由入力"
					aria-label="開発方針（自由入力）"
					onChange={(event) => setValue(event.target.value)}
				/>
			) : null}
		</div>
	);
}

type AppNameSelectProps = {
	formId?: string;
	appNames: AppName[];
	defaultValue?: string;
	fallbackLabel?: string;
	required?: boolean;
	placeholder?: string;
};

function AppNameSelect({
	formId,
	appNames,
	defaultValue = "",
	fallbackLabel,
	required = false,
	placeholder = "App（必須）",
}: AppNameSelectProps) {
	const [value, setValue] = useState(defaultValue);
	const selected = appNames.find((item) => item.id === value);
	const icon = selected?.icon || "";

	return (
		<select
			form={formId}
			name="app_name_id"
			required={required}
			value={value}
			aria-label="App"
			style={masterTintStyle(selected?.color, selected?.text_color)}
			onChange={(event) => setValue(event.target.value)}
		>
			{!value ? (
				<option value="" disabled={required}>
					{placeholder}
				</option>
			) : null}
			{appNames.map((appName) => (
				<option key={appName.id} value={appName.id}>
					{formatMasterLabel(appName.name, appName.icon)}
				</option>
			))}
			{value && !appNames.some((item) => item.id === value) ? (
				<option value={value}>
					{formatMasterLabel(fallbackLabel || "(不明)", icon)}
				</option>
			) : null}
		</select>
	);
}

function SheetCell({ children }: { children: ReactNode }) {
	return <div className="apps-sheet-cell">{children}</div>;
}

function MasterChip({
	name,
	icon,
	color,
	textColor,
	fallback = "（未設定）",
}: {
	name: string;
	icon?: string;
	color?: string;
	textColor?: string;
	fallback?: string;
}) {
	if (!name) {
		return <span className="apps-sheet-text-preview muted">{fallback}</span>;
	}
	return (
		<span className="tag-chip" style={masterTintStyle(color, textColor)}>
			{formatMasterLabel(name, icon)}
		</span>
	);
}

function ValueChip({
	value,
	fallback = "—",
}: {
	value: string;
	fallback?: string;
}) {
	const trimmed = value.trim();
	if (!trimmed) {
		return <span className="apps-sheet-text-preview muted">{fallback}</span>;
	}
	return (
		<span className="tag-chip" style={valueChipStyle(trimmed)}>
			{trimmed}
		</span>
	);
}

function DevPolicyChip({ value }: { value: string }) {
	const trimmed = value.trim();
	if (!trimmed) {
		return <span className="apps-sheet-text-preview muted">（未設定）</span>;
	}
	const meta = getDevPolicyMeta(trimmed);
	return (
		<span
			className="tag-chip dev-policy-chip"
			style={{
				color: meta.color,
				background: meta.background,
				borderColor: `color-mix(in srgb, ${meta.color} 30%, var(--line))`,
			}}
		>
			<span aria-hidden="true">{meta.icon}</span>
			{trimmed}
		</span>
	);
}

function TextPreview({
	value,
	fallback = "—",
	className,
}: {
	value: string;
	fallback?: string;
	className?: string;
}) {
	const trimmed = value.trim();
	if (!trimmed) {
		return (
			<span className={["apps-sheet-text-preview muted", className].filter(Boolean).join(" ")}>
				{fallback}
			</span>
		);
	}
	return (
		<span
			className={["apps-sheet-text-preview", className].filter(Boolean).join(" ")}
			title={trimmed}
		>
			{trimmed}
		</span>
	);
}

function UrlPreview({
	url,
	onActivate,
}: {
	url: string;
	onActivate?: (event: { stopPropagation: () => void }) => void;
}) {
	const trimmed = url.trim();
	if (!trimmed) {
		return <span className="apps-sheet-text-preview muted">—</span>;
	}
	const href = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
	return (
		<a
			href={href}
			target="_blank"
			rel="noreferrer"
			className="apps-sheet-link"
			title={trimmed}
			onClick={(event) => {
				event.stopPropagation();
				onActivate?.(event);
			}}
		>
			{trimmed}
		</a>
	);
}

type AppEditFormFieldsProps = {
	app: AppEntry;
	formId: string;
	appNames: AppName[];
	stackSuggestions: Record<AppStackField, string[]>;
};

function AppEditFormFields({
	app,
	formId,
	appNames,
	stackSuggestions,
}: AppEditFormFieldsProps) {
	return (
		<>
			<label>
				<span>App</span>
				<AppNameSelect
					formId={formId}
					appNames={appNames}
					defaultValue={app.app_name_id ?? ""}
					fallbackLabel={app.name || "(不明)"}
					required
				/>
			</label>
			<label>
				<span>AppGroup</span>
				<MasterChip
					name={app.app_group}
					icon={app.app_group_icon}
					color={app.app_group_color}
					textColor={app.app_group_text_color}
				/>
			</label>
			<label>
				<span>AppType</span>
				<MasterChip
					name={app.app_type}
					icon={app.app_type_icon}
					color={app.app_type_color}
					textColor={app.app_type_text_color}
				/>
			</label>
			<div className="dev-policy-row">
				<span>開発方針</span>
				<DevPolicyField formId={formId} defaultValue={app.dev_policy} />
			</div>
			<label>
				<span>開発フォルダ</span>
				<input
					form={formId}
					name="dev_folder"
					defaultValue={app.dev_folder}
					aria-label="開発フォルダ"
				/>
			</label>
			<label>
				<span>フロント</span>
				<AutocompleteInput
					formId={formId}
					name="frontend"
					defaultValue={app.frontend}
					suggestions={stackSuggestions.frontend}
					listId={`${formId}-frontend`}
					aria-label="フロント"
				/>
			</label>
			<label>
				<span>css</span>
				<AutocompleteInput
					formId={formId}
					name="css"
					defaultValue={app.css}
					suggestions={stackSuggestions.css}
					listId={`${formId}-css`}
					aria-label="css"
				/>
			</label>
			<label>
				<span>バックエンド</span>
				<AutocompleteInput
					formId={formId}
					name="backend"
					defaultValue={app.backend}
					suggestions={stackSuggestions.backend}
					listId={`${formId}-backend`}
					aria-label="バックエンド"
				/>
			</label>
			<label>
				<span>DB</span>
				<AutocompleteInput
					formId={formId}
					name="db"
					defaultValue={app.db}
					suggestions={stackSuggestions.db}
					listId={`${formId}-db`}
					aria-label="DB"
				/>
			</label>
			<label>
				<span>Storage</span>
				<AutocompleteInput
					formId={formId}
					name="storage"
					defaultValue={app.storage}
					suggestions={stackSuggestions.storage}
					listId={`${formId}-storage`}
					aria-label="Storage"
				/>
			</label>
			<label>
				<span>PORT</span>
				<AutocompleteInput
					formId={formId}
					name="port"
					className="apps-sheet-narrow"
					defaultValue={app.port}
					suggestions={stackSuggestions.port}
					listId={`${formId}-port`}
					aria-label="PORT"
				/>
			</label>
			<label>
				<span>認証</span>
				<AutocompleteInput
					formId={formId}
					name="auth"
					defaultValue={app.auth}
					suggestions={stackSuggestions.auth}
					listId={`${formId}-auth`}
					aria-label="認証"
				/>
			</label>
			<label>
				<span>ステージングURL</span>
				<input
					form={formId}
					name="staging_url"
					defaultValue={app.staging_url}
					aria-label="ステージングURL"
				/>
			</label>
			<label>
				<span>Hosting</span>
				<AutocompleteInput
					formId={formId}
					name="hosting"
					defaultValue={app.hosting}
					suggestions={stackSuggestions.hosting}
					listId={`${formId}-hosting`}
					aria-label="Hosting"
				/>
			</label>
			<label>
				<span>本番URL</span>
				<input
					form={formId}
					name="production_url"
					defaultValue={app.production_url}
					aria-label="本番URL"
				/>
			</label>
			<label>
				<span>担当</span>
				<input
					form={formId}
					name="owner"
					defaultValue={app.owner}
					aria-label="担当"
				/>
			</label>
			<label>
				<span>最終デプロイ日</span>
				<input
					form={formId}
					name="last_deployed_at"
					defaultValue={app.last_deployed_at}
					aria-label="最終デプロイ日"
				/>
			</label>
			<label>
				<span>備考</span>
				<input
					form={formId}
					name="notes"
					defaultValue={app.notes}
					aria-label="備考"
				/>
			</label>
			<p className="field-hint">
				AppGroup と AppType は「App」タブで設定します。
			</p>
		</>
	);
}

function DeleteIcon() {
	return (
		<svg
			className="x-schedule-action-svg"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			aria-hidden="true"
		>
			<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" />
		</svg>
	);
}

export function AppsSheet({
	apps: initialApps,
	appGroups,
	appNames,
	appTypes,
}: Props) {
	const router = useRouter();
	const createDialogRef = useRef<HTMLDialogElement>(null);
	const editDialogRef = useRef<HTMLDialogElement>(null);
	const [apps, setApps] = useState(initialApps);
	const [draggingAppId, setDraggingAppId] = useState<string | null>(null);
	const [dropTargetAppId, setDropTargetAppId] = useState<string | null>(null);
	const [reorderingApps, setReorderingApps] = useState(false);
	const [groupFilter, setGroupFilter] = useState(ALL);
	const [appTypeFilter, setAppTypeFilter] = useState(ALL);
	const [devPolicyFilter, setDevPolicyFilter] = useState(ALL);
	const [createFormKey, setCreateFormKey] = useState(0);
	const [editingApp, setEditingApp] = useState<AppEntry | null>(null);
	const [editFormKey, setEditFormKey] = useState(0);

	useEffect(() => {
		setApps(initialApps);
	}, [initialApps]);

	const groupOptions = useMemo(
		() => [
			...appGroups.map((group) => ({
				value: group.id,
				label: formatMasterLabel(group.name, group.icon),
			})),
			...(apps.some((app) => !app.app_group_id)
				? [{ value: EMPTY, label: "(未設定)" }]
				: []),
		],
		[appGroups, apps],
	);

	const appTypeOptions = useMemo(
		() => [
			...appTypes.map((type) => ({
				value: type.id,
				label: formatMasterLabel(type.name, type.icon),
			})),
			...(apps.some((app) => !app.app_type_id)
				? [{ value: EMPTY, label: "(未設定)" }]
				: []),
		],
		[appTypes, apps],
	);

	const stackSuggestions = useMemo(() => {
		const suggestions = {} as Record<AppStackField, string[]>;
		for (const field of APP_STACK_FIELDS) {
			suggestions[field] = collectAppStackSuggestions(apps, field);
		}
		return suggestions;
	}, [apps]);

	const devPolicyOptions = useMemo(() => {
		const seen = new Set<string>();
		const values: string[] = [];
		for (const option of DEV_POLICY_OPTIONS) {
			seen.add(option);
			values.push(option);
		}
		for (const app of apps) {
			const raw = app.dev_policy.trim();
			if (!raw || seen.has(raw)) continue;
			seen.add(raw);
			values.push(raw);
		}
		if (apps.some((app) => !app.dev_policy.trim())) {
			values.push("");
		}
		return values.map((value) => ({
			value: value === "" ? EMPTY : value,
			label: value === "" ? "(未設定)" : value,
		}));
	}, [apps]);

	const visibleApps = useMemo(() => {
		return apps.filter((app) => {
			if (groupFilter !== ALL) {
				if (groupFilter === EMPTY) {
					if (app.app_group_id) return false;
				} else if (app.app_group_id !== groupFilter) {
					return false;
				}
			}
			if (appTypeFilter !== ALL) {
				if (appTypeFilter === EMPTY) {
					if (app.app_type_id) return false;
				} else if (app.app_type_id !== appTypeFilter) {
					return false;
				}
			}
			if (devPolicyFilter !== ALL) {
				if (devPolicyFilter === EMPTY) {
					if (app.dev_policy.trim()) return false;
				} else if (app.dev_policy.trim() !== devPolicyFilter) {
					return false;
				}
			}
			return true;
		});
	}, [apps, groupFilter, appTypeFilter, devPolicyFilter]);

	const isFiltered =
		groupFilter !== ALL || appTypeFilter !== ALL || devPolicyFilter !== ALL;

	async function moveApp(sourceId: string, targetId: string) {
		if (sourceId === targetId || reorderingApps) return;

		const fromIndex = apps.findIndex((app) => app.id === sourceId);
		const toIndex = apps.findIndex((app) => app.id === targetId);
		if (fromIndex < 0 || toIndex < 0) return;

		const next = [...apps];
		const [moved] = next.splice(fromIndex, 1);
		next.splice(toIndex, 0, moved);
		const ordered = withSortOrders(next);
		setApps(ordered);
		setReorderingApps(true);
		try {
			await reorderApps(ordered.map((app) => app.id));
		} catch (error) {
			setApps(initialApps);
			throw error;
		} finally {
			setReorderingApps(false);
		}
	}

	function onAppDragStart(event: DragEvent<HTMLButtonElement>, id: string) {
		event.dataTransfer.effectAllowed = "move";
		event.dataTransfer.setData("text/plain", id);
		setDraggingAppId(id);
	}

	function onAppDragOver(event: DragEvent<HTMLTableRowElement>, id: string) {
		event.preventDefault();
		event.dataTransfer.dropEffect = "move";
		if (dropTargetAppId !== id) setDropTargetAppId(id);
	}

	async function onAppDrop(event: DragEvent<HTMLTableRowElement>, targetId: string) {
		event.preventDefault();
		const sourceId = event.dataTransfer.getData("text/plain") || draggingAppId;
		setDraggingAppId(null);
		setDropTargetAppId(null);
		if (!sourceId) return;
		await moveApp(sourceId, targetId);
	}

	function onAppDragEnd() {
		setDraggingAppId(null);
		setDropTargetAppId(null);
	}

	function stopRowActivate(event: { stopPropagation: () => void }) {
		event.stopPropagation();
	}

	function openCreateDialog() {
		setCreateFormKey((value) => value + 1);
		createDialogRef.current?.showModal();
	}

	function closeCreateDialog() {
		createDialogRef.current?.close();
	}

	function openEditDialog(app: AppEntry) {
		setEditingApp(app);
		setEditFormKey((value) => value + 1);
		editDialogRef.current?.showModal();
	}

	const closeEditDialog = useCallback(() => {
		editDialogRef.current?.close();
		setEditingApp(null);
	}, []);

	const handleCreate = useCallback(
		async (formData: FormData) => {
			await createApp(formData);
			closeCreateDialog();
			router.refresh();
		},
		[router],
	);

	const handleUpdate = useCallback(
		async (formData: FormData) => {
			await updateApp(formData);
			closeEditDialog();
			router.refresh();
		},
		[closeEditDialog, router],
	);

	const handleDelete = useCallback(
		async (formData: FormData) => {
			await deleteApp(formData);
			closeEditDialog();
			router.refresh();
		},
		[closeEditDialog, router],
	);

	const editingFormId = editingApp ? `app-edit-${editingApp.id}` : "";

	return (
		<>
			<div className="master-grid">
			<section className="panel">
				<div className="panel-head">
					<h2>
						リスト（
						{isFiltered
							? `${visibleApps.length} / ${apps.length}`
							: apps.length}
						）
					</h2>
					<button
						type="button"
						className="primary"
						onClick={openCreateDialog}
						disabled={appNames.length === 0}
					>
						新規
					</button>
				</div>

				<div className="apps-filters">
					<FilterRow
						label="AppGroup"
						options={groupOptions}
						value={groupFilter}
						onChange={setGroupFilter}
						optionStyle={(option) => {
							if (option.value === EMPTY) return undefined;
							const group = appGroups.find((item) => item.id === option.value);
							return masterTintStyle(group?.color, group?.text_color);
						}}
					/>
					<FilterRow
						label="AppType"
						options={appTypeOptions}
						value={appTypeFilter}
						onChange={setAppTypeFilter}
						optionStyle={(option) => {
							if (option.value === EMPTY) return undefined;
							const type = appTypes.find((item) => item.id === option.value);
							return masterTintStyle(type?.color, type?.text_color);
						}}
					/>
					<FilterRow
						label="開発方針"
						options={devPolicyOptions}
						value={devPolicyFilter}
						onChange={setDevPolicyFilter}
						optionStyle={(option) => {
							if (option.value === EMPTY) return undefined;
							const meta = getDevPolicyMeta(option.value);
							return {
								color: meta.color,
								background: meta.background,
								borderColor: `color-mix(in srgb, ${meta.color} 30%, var(--line))`,
							};
						}}
						renderOption={(option) => {
							if (option.value === EMPTY) return option.label;
							const meta = getDevPolicyMeta(option.value);
							return (
								<span className="dev-policy-filter-label">
									<span aria-hidden="true">{meta.icon}</span>
									{option.label}
								</span>
							);
						}}
					/>
				</div>

				{appNames.length === 0 ? (
					<p className="empty">
						先に「App」タブでマスタを追加してください。
					</p>
				) : apps.length === 0 ? (
					<p className="empty">
						まだアプリがありません。「新規」から追加してください。
					</p>
				) : visibleApps.length === 0 ? (
					<p className="empty">条件に一致するアプリがありません。</p>
				) : (
					<div className="x-schedule-scroll">
						<p className="field-hint apps-sheet-hint">
							行をクリックして編集できます。左のハンドルをドラッグして表示順を変更できます。
						</p>
						<table className="x-schedule-table apps-sheet-table">
							<thead>
								<tr>
									{APP_HEADERS.map((header) => (
										<th key={header}>{header}</th>
									))}
								</tr>
							</thead>
							<tbody>
								{visibleApps.map((app) => {
									const isDragging = draggingAppId === app.id;
									const isDropTarget =
										dropTargetAppId === app.id && draggingAppId !== app.id;
									const label = app.name || "アプリ";
									return (
										<tr
											key={app.id}
											className={[
												"apps-sheet-row",
												isDragging ? "is-dragging" : "",
												isDropTarget ? "is-drop-target" : "",
											]
												.filter(Boolean)
												.join(" ")}
											onClick={() => openEditDialog(app)}
											onKeyDown={(event) => {
												if (event.key === "Enter" || event.key === " ") {
													event.preventDefault();
													openEditDialog(app);
												}
											}}
											tabIndex={0}
											aria-label={`${label} を編集`}
											onDragOver={(event) => onAppDragOver(event, app.id)}
											onDrop={(event) => void onAppDrop(event, app.id)}
											onDragLeave={() => {
												if (dropTargetAppId === app.id) setDropTargetAppId(null);
											}}
										>
											<td onClick={stopRowActivate}>
												<SheetCell>
													<button
														type="button"
														className="apps-sheet-drag-handle"
														draggable={!reorderingApps}
														aria-label={`${label} を並び替え`}
														title="ドラッグして並び替え"
														onDragStart={(event) => onAppDragStart(event, app.id)}
														onDragEnd={onAppDragEnd}
													>
														<span aria-hidden="true">⋮⋮</span>
													</button>
												</SheetCell>
											</td>
											<td>
												<SheetCell>
													<MasterChip
														name={app.app_group}
														icon={app.app_group_icon}
														color={app.app_group_color}
														textColor={app.app_group_text_color}
													/>
												</SheetCell>
											</td>
											<td>
												<SheetCell>
													<MasterChip
														name={app.name}
														icon={app.name_icon}
														color={app.name_color}
														textColor={app.name_text_color}
														fallback="（未選択）"
													/>
												</SheetCell>
											</td>
											<td>
												<SheetCell>
													<MasterChip
														name={app.app_type}
														icon={app.app_type_icon}
														color={app.app_type_color}
														textColor={app.app_type_text_color}
													/>
												</SheetCell>
											</td>
											<td>
												<SheetCell>
													<DevPolicyChip value={app.dev_policy} />
												</SheetCell>
											</td>
											<td>
												<SheetCell>
													<TextPreview value={app.dev_folder} />
												</SheetCell>
											</td>
											<td>
												<SheetCell>
													<ValueChip value={app.frontend} />
												</SheetCell>
											</td>
											<td>
												<SheetCell>
													<ValueChip value={app.css} />
												</SheetCell>
											</td>
											<td>
												<SheetCell>
													<ValueChip value={app.backend} />
												</SheetCell>
											</td>
											<td>
												<SheetCell>
													<ValueChip value={app.db} />
												</SheetCell>
											</td>
											<td>
												<SheetCell>
													<ValueChip value={app.storage} />
												</SheetCell>
											</td>
											<td>
												<SheetCell>
													<ValueChip value={app.port} />
												</SheetCell>
											</td>
											<td>
												<SheetCell>
													<ValueChip value={app.auth} />
												</SheetCell>
											</td>
											<td>
												<SheetCell>
													<UrlPreview url={app.staging_url} />
												</SheetCell>
											</td>
											<td>
												<SheetCell>
													<ValueChip value={app.hosting} />
												</SheetCell>
											</td>
											<td>
												<SheetCell>
													<UrlPreview url={app.production_url} />
												</SheetCell>
											</td>
											<td>
												<SheetCell>
													<ValueChip value={app.owner} />
												</SheetCell>
											</td>
											<td>
												<SheetCell>
													<TextPreview value={app.last_deployed_at} />
												</SheetCell>
											</td>
											<td>
												<SheetCell>
													<TextPreview value={app.notes} className="apps-sheet-notes" />
												</SheetCell>
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				)}
			</section>
			</div>

			<dialog
				ref={createDialogRef}
				className="task-dialog"
				onClick={(event) => {
					if (event.target === createDialogRef.current) closeCreateDialog();
				}}
			>
				<div className="task-dialog-panel">
					<div className="task-dialog-head">
						<h2>リストに追加</h2>
						<button type="button" className="ghost" onClick={closeCreateDialog}>
							閉じる
						</button>
					</div>
					<form
						key={createFormKey}
						action={handleCreate}
						className="employee-edit-form employee-dialog-form"
					>
						<label>
							<span>App</span>
							<AppNameSelect appNames={appNames} required />
						</label>
						<div className="dev-policy-row">
							<span>開発方針</span>
							<DevPolicyField />
						</div>
						<p className="field-hint">
							AppGroup と AppType は「App」タブで設定します。
						</p>
						<button type="submit" className="primary">
							追加
						</button>
					</form>
				</div>
			</dialog>

			<dialog
				ref={editDialogRef}
				className="task-dialog task-dialog-docked"
				onClick={(event) => {
					if (event.target === editDialogRef.current) closeEditDialog();
				}}
			>
				<div className="task-dialog-panel task-dialog-panel-docked requirement-edit-dialog-panel">
					<div className="task-dialog-head">
						<h2>
							{editingApp
								? `${formatMasterLabel(editingApp.name, editingApp.name_icon)} を編集`
								: "アプリを編集"}
						</h2>
						<button type="button" className="ghost" onClick={closeEditDialog}>
							閉じる
						</button>
					</div>
					{editingApp ? (
						<>
							<form
								id={editingFormId}
								key={editFormKey}
								action={handleUpdate}
								className="employee-edit-form employee-dialog-form task-dialog-form-docked"
							>
								<input type="hidden" name="id" value={editingApp.id} />
								<div className="task-dialog-scroll requirement-edit-dialog-body">
									<AppEditFormFields
										app={editingApp}
										formId={editingFormId}
										appNames={appNames}
										stackSuggestions={stackSuggestions}
									/>
								</div>
							</form>
							<div className="task-actions task-dialog-footer requirement-edit-dialog-footer">
								<form
									className="requirement-edit-delete-form"
									onSubmit={(event) => {
										event.preventDefault();
										void handleDelete(new FormData(event.currentTarget));
									}}
								>
									<input type="hidden" name="id" value={editingApp.id} />
									<button
										type="submit"
										className="x-schedule-action-btn x-action-delete requirement-edit-footer-btn"
									>
										<span className="x-schedule-action-icon">
											<DeleteIcon />
										</span>
										<span>削除</span>
									</button>
								</form>
								<button
									type="submit"
									form={editingFormId}
									className="x-schedule-action-btn x-action-complete requirement-edit-footer-btn"
								>
									<span>保存</span>
								</button>
							</div>
						</>
					) : null}
				</div>
			</dialog>
		</>
	);
}
