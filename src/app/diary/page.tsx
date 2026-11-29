import { AppHeader } from "@/components/AppHeader";
import { DiaryWorkspace } from "@/components/DiaryWorkspace";
import { getDb } from "@/lib/db";
import {
	diaryMonthOf,
	diaryMonthRange,
	diarySummary,
	getDiaryEntry,
	listDiaryEntries,
	parseDiaryDate,
	parseDiaryMonth,
	todayDiaryDate,
	type DiaryListItem,
} from "@/lib/diary";

export const dynamic = "force-dynamic";

const SEARCH_LIMIT = 100;

type SearchParams = Promise<{ date?: string; month?: string; q?: string }>;

export default async function DiaryPage({ searchParams }: { searchParams: SearchParams }) {
	const params = await searchParams;
	const today = todayDiaryDate();
	const date = parseDiaryDate(params.date ?? "") ?? today;
	const month = parseDiaryMonth(params.month ?? "") ?? diaryMonthOf(date);
	const keyword = (params.q ?? "").trim();

	const db = await getDb();
	const entry = await getDiaryEntry(db, date);
	const listing = keyword
		? await listDiaryEntries(db, { q: keyword, limit: SEARCH_LIMIT })
		: await listDiaryEntries(db, { ...diaryMonthRange(month), limit: 62 });
	const items: DiaryListItem[] = listing.entries.map((row) => ({
		entry_date: row.entry_date,
		summary: diarySummary(row.body),
		updated_at: row.updated_at,
	}));

	return (
		<main className="page">
			<AppHeader
				title="日記"
				lede="日付ごとに 1 件。Markdown で書いて、保存ボタンで残します。"
			/>
			<DiaryWorkspace
				key={`${date}:${entry?.updated_at ?? "new"}`}
				date={date}
				today={today}
				month={month}
				keyword={keyword}
				entry={entry}
				items={items}
				total={listing.total}
				searchLimit={SEARCH_LIMIT}
			/>
		</main>
	);
}
