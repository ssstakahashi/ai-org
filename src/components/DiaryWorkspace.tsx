"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type MouseEvent } from "react";
import { saveDiaryEntry } from "@/app/diary/actions";
import { MarkdownPreview } from "@/components/MarkdownPreview";
import { recoverFromStaleServerAction } from "@/lib/server-action-client";
import {
	shiftDiaryDate,
	shiftDiaryMonth,
	type DiaryEntry,
	type DiaryListItem,
} from "@/lib/diary";
import { formatInAppTz, parseAppDateTime } from "@/lib/timezone";

type Props = {
	date: string;
	today: string;
	month: string;
	keyword: string;
	entry: DiaryEntry | null;
	items: DiaryListItem[];
	total: number;
	searchLimit: number;
};

const LEAVE_MESSAGE = "未保存の変更があります。破棄して移動しますか？";

function formatLongDate(date: string): string {
	return formatInAppTz(parseAppDateTime(date), {
		year: "numeric",
		month: "long",
		day: "numeric",
		weekday: "short",
	});
}

function formatShortDate(date: string): string {
	return formatInAppTz(parseAppDateTime(date), {
		month: "numeric",
		day: "numeric",
		weekday: "short",
	});
}

function formatMonth(month: string): string {
	return formatInAppTz(parseAppDateTime(`${month}-01`), { year: "numeric", month: "long" });
}

function diaryHref(date: string, month?: string, keyword?: string): string {
	const query = new URLSearchParams({ date });
	if (month) query.set("month", month);
	if (keyword) query.set("q", keyword);
	return `/diary?${query.toString()}`;
}

export function DiaryWorkspace({
	date,
	today,
	month,
	keyword,
	entry,
	items,
	total,
	searchLimit,
}: Props) {
	const router = useRouter();
	const saved = entry?.body ?? "";
	const [body, setBody] = useState(saved);
	const [baseUpdatedAt, setBaseUpdatedAt] = useState(entry?.updated_at ?? "");
	const [savedBody, setSavedBody] = useState(saved);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");
	const [showPreview, setShowPreview] = useState(false);
	const [searchText, setSearchText] = useState(keyword);
	const dirty = body !== savedBody;

	useEffect(() => {
		if (!dirty) return;
		const onBeforeUnload = (event: BeforeUnloadEvent) => {
			event.preventDefault();
		};
		window.addEventListener("beforeunload", onBeforeUnload);
		return () => window.removeEventListener("beforeunload", onBeforeUnload);
	}, [dirty]);

	function confirmLeave(): boolean {
		return !dirty || window.confirm(LEAVE_MESSAGE);
	}

	function guardClick(event: MouseEvent<HTMLAnchorElement>) {
		if (!confirmLeave()) event.preventDefault();
	}

	function go(href: string) {
		if (confirmLeave()) router.push(href);
	}

	async function handleSave() {
		if (saving) return;
		setSaving(true);
		setError("");
		try {
			const formData = new FormData();
			formData.set("entry_date", date);
			formData.set("body", body);
			formData.set("base_updated_at", baseUpdatedAt);
			const result = await saveDiaryEntry(formData);
			if (!result.ok) {
				setError(result.error);
				return;
			}
			setBaseUpdatedAt(result.entry.updated_at);
			setSavedBody(result.entry.body);
			setBody(result.entry.body);
			router.refresh();
		} catch (caught) {
			if (recoverFromStaleServerAction(caught)) return;
			setError("保存に失敗しました。もう一度お試しください。");
		} finally {
			setSaving(false);
		}
	}

	function handleSearch(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const text = searchText.trim();
		go(diaryHref(date, month, text));
	}

	const prevDate = shiftDiaryDate(date, -1);
	const nextDate = shiftDiaryDate(date, 1);
	const searching = keyword.length > 0;

	return (
		<>
			<section className="panel task-form">
				<div className="panel-head">
					<div className="task-actions">
						<Link href={diaryHref(prevDate, undefined, keyword)} onClick={guardClick}>
							← 前日
						</Link>
						<Link href={diaryHref(today, undefined, keyword)} onClick={guardClick}>
							今日
						</Link>
						<Link href={diaryHref(nextDate, undefined, keyword)} onClick={guardClick}>
							翌日 →
						</Link>
					</div>
					<h2>{formatLongDate(date)}</h2>
					<input
						type="date"
						aria-label="日付を選ぶ"
						value={date}
						onChange={(event) => {
							if (event.target.value) go(diaryHref(event.target.value, undefined, keyword));
						}}
					/>
				</div>
				<textarea
					aria-label="日記の本文"
					className="employee-role-textarea"
					rows={16}
					value={body}
					onChange={(event) => setBody(event.target.value)}
					placeholder="今日のできごと、気づき、明日やることなど（Markdown）"
				/>
				{error ? (
					<p className="form-error" role="alert">
						{error}
					</p>
				) : null}
				<div className="task-actions">
					<button type="button" className="primary" onClick={handleSave} disabled={saving || !dirty}>
						{saving ? "保存中…" : "保存"}
					</button>
					<button type="button" className="ghost" onClick={() => setShowPreview((v) => !v)}>
						{showPreview ? "プレビューを閉じる" : "プレビュー"}
					</button>
					<span className="empty">
						{dirty
							? "未保存の変更があります"
							: entry || baseUpdatedAt
								? "保存済み"
								: "まだ記録がありません"}
					</span>
				</div>
				{showPreview ? <MarkdownPreview markdown={body} /> : null}
			</section>

			<section className="panel">
				<div className="panel-head">
					<h2>{searching ? `「${keyword}」の検索結果` : `${formatMonth(month)}の記録`}</h2>
					<p className="empty">
						{searching && total > searchLimit
							? `${total} 件中 新しい ${searchLimit} 件`
							: `${total} 件`}
					</p>
				</div>
				<form onSubmit={handleSearch} className="inline-add-form">
					<input
						type="search"
						value={searchText}
						onChange={(event) => setSearchText(event.target.value)}
						placeholder="本文を検索"
						aria-label="日記の本文を検索"
					/>
					<button type="submit" className="primary">
						検索
					</button>
					{searching ? (
						<Link href={diaryHref(date, month)} onClick={guardClick} className="ghost">
							検索をやめる
						</Link>
					) : null}
				</form>
				{!searching ? (
					<div className="task-actions">
						<Link href={diaryHref(date, shiftDiaryMonth(month, -1))} onClick={guardClick}>
							← 前の月
						</Link>
						<Link href={diaryHref(date, shiftDiaryMonth(month, 1))} onClick={guardClick}>
							次の月 →
						</Link>
					</div>
				) : null}
				{items.length === 0 ? (
					<p className="empty">
						{searching ? "見つかりませんでした。" : "この月の記録はまだありません。"}
					</p>
				) : (
					<ul className="master-list">
						{items.map((item) => (
							<li key={item.entry_date} className="master-item">
								<Link
									href={diaryHref(item.entry_date, searching ? undefined : month, keyword)}
									onClick={guardClick}
								>
									<strong>{searching ? formatLongDate(item.entry_date) : formatShortDate(item.entry_date)}</strong>
								</Link>
								<span>{item.summary || "（本文なし）"}</span>
							</li>
						))}
					</ul>
				)}
			</section>
		</>
	);
}
