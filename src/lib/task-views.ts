import type { TaskWithEmployee } from "@/lib/types";
import {
	addAppCalendarDays,
	formatInAppTz,
	fromZonedParts,
	getZonedParts,
	startOfAppDay,
	startOfAppMonth,
	toAppDateKey,
} from "@/lib/timezone";

/** 表示用の日付キー（日本時間 YYYY-MM-DD） */
export function toDateKey(value: string | Date): string {
	return toAppDateKey(value);
}

export function parseDateKey(key: string): Date {
	const [y, m, d] = key.split("-").map(Number);
	return fromZonedParts({
		year: y,
		month: m,
		day: d,
		hour: 0,
		minute: 0,
		second: 0,
		millisecond: 0,
	});
}

export function startOfMonth(date: Date): Date {
	return startOfAppMonth(date);
}

export function addMonths(date: Date, delta: number): Date {
	const p = getZonedParts(date);
	const utc = new Date(Date.UTC(p.year, p.month - 1 + delta, 1));
	return fromZonedParts({
		year: utc.getUTCFullYear(),
		month: utc.getUTCMonth() + 1,
		day: 1,
		hour: 0,
		minute: 0,
		second: 0,
		millisecond: 0,
	});
}

export function addDays(date: Date, delta: number): Date {
	return addAppCalendarDays(date, delta);
}

export function daysInMonth(date: Date): number {
	const p = getZonedParts(date);
	return new Date(Date.UTC(p.year, p.month, 0)).getUTCDate();
}

/** 日曜始まりの月カレンダー格子 */
export function buildMonthCells(month: Date): (Date | null)[] {
	const first = startOfMonth(month);
	const total = daysInMonth(month);
	const lead = getZonedParts(first).weekday;
	const cells: (Date | null)[] = [];
	for (let i = 0; i < lead; i++) cells.push(null);
	const firstParts = getZonedParts(first);
	for (let day = 1; day <= total; day++) {
		cells.push(
			fromZonedParts({
				year: firstParts.year,
				month: firstParts.month,
				day,
				hour: 0,
				minute: 0,
				second: 0,
				millisecond: 0,
			}),
		);
	}
	while (cells.length % 7 !== 0) cells.push(null);
	return cells;
}

export type TaskPeriod = {
	start: string;
	end: string;
};

/** start_at/end_at があれば期間として扱う */
export function taskPeriod(task: TaskWithEmployee): TaskPeriod | null {
	if (task.start_at || task.end_at) {
		const start = toDateKey(task.start_at ?? task.end_at ?? "");
		const end = toDateKey(task.end_at ?? task.start_at ?? "");
		if (!start || !end) return null;
		return start <= end ? { start, end } : { start: end, end: start };
	}
	return null;
}

/** 下書きはカレンダー・ガントに載せず、日付未定リスト側に表示する */
export function isDraftTask(task: TaskWithEmployee): boolean {
	return task.status === "draft";
}

export function showsOnScheduleBoard(task: TaskWithEmployee): boolean {
	return !isDraftTask(task) && taskPeriod(task) !== null;
}

export function showsInUnscheduledList(task: TaskWithEmployee): boolean {
	return isDraftTask(task) || !taskPeriod(task);
}

export function taskCoversDate(task: TaskWithEmployee, dateKey: string): boolean {
	const period = taskPeriod(task);
	if (!period) return false;
	return period.start <= dateKey && dateKey <= period.end;
}

export type TodayTaskSelection = {
	/** 日本時間の昨日 YYYY-MM-DD */
	yesterdayKey: string;
	/** 日本時間の今日 YYYY-MM-DD */
	todayKey: string;
	/** 日本時間の明日 YYYY-MM-DD */
	tomorrowKey: string;
	/** 一昨日以前の未了の区切り。一昨日 YYYY-MM-DD */
	beforeYesterdayKey: string;
	/** 期間が昨日を含むタスク（下書き以外。完了も含む） */
	yesterday: TaskWithEmployee[];
	/** 期間が今日を含むタスク（下書き以外。完了も含む） */
	today: TaskWithEmployee[];
	/** 期間が明日を含むタスク（下書き以外。完了も含む） */
	tomorrow: TaskWithEmployee[];
	/** 期間の終わりが一昨日以前で、完了以外（下書きは除く） */
	unfinishedBeforeYesterday: TaskWithEmployee[];
};

function compareTasksByStart(a: TaskWithEmployee, b: TaskWithEmployee): number {
	const startCmp = (taskPeriod(a)?.start ?? "").localeCompare(taskPeriod(b)?.start ?? "");
	if (startCmp !== 0) return startCmp;
	const titleCmp = a.title.localeCompare(b.title, "ja");
	if (titleCmp !== 0) return titleCmp;
	return a.id.localeCompare(b.id);
}

function compareTasksByEnd(a: TaskWithEmployee, b: TaskWithEmployee): number {
	const endCmp = (taskPeriod(a)?.end ?? "").localeCompare(taskPeriod(b)?.end ?? "");
	if (endCmp !== 0) return endCmp;
	return compareTasksByStart(a, b);
}

/**
 * 今日のタスク画面向け。
 * 昨日・今日・明日: カレンダーと同じく下書き以外で、期間がその日（日本時間）を含むもの。
 * 一昨日以前の未了: 期間の終わりが一昨日以前で、ステータスが完了以外（下書きは除く）。
 * 複数日にまたがるタスクは、該当する列すべてに出す。
 */
export function selectTodayTasks(
	tasks: TaskWithEmployee[],
	now = new Date(),
): TodayTaskSelection {
	const todayKey = toDateKey(now);
	const yesterdayKey = toDateKey(addDays(now, -1));
	const tomorrowKey = toDateKey(addDays(now, 1));
	const beforeYesterdayKey = toDateKey(addDays(now, -2));
	const yesterday: TaskWithEmployee[] = [];
	const today: TaskWithEmployee[] = [];
	const tomorrow: TaskWithEmployee[] = [];
	const unfinishedBeforeYesterday: TaskWithEmployee[] = [];

	for (const task of tasks) {
		if (!showsOnScheduleBoard(task)) continue;
		const period = taskPeriod(task);
		if (!period) continue;
		if (period.start <= yesterdayKey && yesterdayKey <= period.end) {
			yesterday.push(task);
		}
		if (period.start <= todayKey && todayKey <= period.end) {
			today.push(task);
		}
		if (period.start <= tomorrowKey && tomorrowKey <= period.end) {
			tomorrow.push(task);
		}
		if (task.status !== "done" && period.end <= beforeYesterdayKey) {
			unfinishedBeforeYesterday.push(task);
		}
	}

	yesterday.sort(compareTasksByStart);
	today.sort(compareTasksByStart);
	tomorrow.sort(compareTasksByStart);
	unfinishedBeforeYesterday.sort(compareTasksByEnd);
	return {
		yesterdayKey,
		todayKey,
		tomorrowKey,
		beforeYesterdayKey,
		yesterday,
		today,
		tomorrow,
		unfinishedBeforeYesterday,
	};
}

export function taskOverlapsMonth(task: TaskWithEmployee, month: Date): boolean {
	const period = taskPeriod(task);
	if (!period) return false;
	const monthStart = toDateKey(startOfMonth(month));
	const monthParts = getZonedParts(month);
	const lastDay = daysInMonth(month);
	const monthEnd = `${monthParts.year}-${String(monthParts.month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
	return period.start <= monthEnd && period.end >= monthStart;
}

export function formatMonthLabel(date: Date): string {
	return formatInAppTz(date, {
		year: "numeric",
		month: "long",
	});
}

export function formatShortTime(value: string | null): string {
	if (!value) return "";
	return formatInAppTz(value, {
		hour: "2-digit",
		minute: "2-digit",
	});
}

export function formatPeriodLabel(task: TaskWithEmployee): string {
	const period = taskPeriod(task);
	if (!period) return "";
	if (period.start === period.end) {
		const time = formatShortTime(task.start_at);
		return time ? `${period.start} ${time}` : period.start;
	}
	return `${period.start} 〜 ${period.end}`;
}

export function eachDayInclusive(start: Date, end: Date): Date[] {
	const days: Date[] = [];
	let cursor = startOfAppDay(start);
	const last = startOfAppDay(end);
	while (cursor.getTime() <= last.getTime()) {
		days.push(new Date(cursor));
		cursor = addDays(cursor, 1);
	}
	return days;
}

export function ganttRangeForMonth(month: Date): { start: Date; end: Date; days: Date[] } {
	const start = startOfMonth(month);
	const monthParts = getZonedParts(month);
	const end = fromZonedParts({
		year: monthParts.year,
		month: monthParts.month,
		day: daysInMonth(month),
		hour: 0,
		minute: 0,
		second: 0,
		millisecond: 0,
	});
	return { start, end, days: eachDayInclusive(start, end) };
}

/** ガント表示用: 月内にクランプした開始・終了インデックス */
export function ganttSpanInDays(
	task: TaskWithEmployee,
	days: Date[],
): { startIndex: number; endIndex: number } | null {
	const period = taskPeriod(task);
	if (!period || days.length === 0) return null;

	const firstKey = toDateKey(days[0]);
	const lastKey = toDateKey(days[days.length - 1]);
	if (period.end < firstKey || period.start > lastKey) return null;

	const clampedStart = period.start < firstKey ? firstKey : period.start;
	const clampedEnd = period.end > lastKey ? lastKey : period.end;

	let startIndex = -1;
	let endIndex = -1;
	for (let i = 0; i < days.length; i++) {
		const key = toDateKey(days[i]);
		if (key === clampedStart) startIndex = i;
		if (key === clampedEnd) endIndex = i;
	}
	if (startIndex < 0 || endIndex < 0) return null;
	return { startIndex, endIndex };
}

/**
 * タスクフォームの担当従業員ボタン用。担当しているタスクが多い順に従業員 ID を返す。
 * 同数のときは従業員一覧の並び（sort_order、名前）を保つ。tasks には業務台帳の一覧（X投稿を含む）を渡す。
 */
export function rankEmployeeIdsByTaskCount(
	employees: { id: string }[],
	tasks: { employee_id: string }[],
): string[] {
	const counts = new Map<string, number>();
	for (const task of tasks) {
		counts.set(task.employee_id, (counts.get(task.employee_id) ?? 0) + 1);
	}
	return employees
		.map((employee, index) => ({ id: employee.id, index, count: counts.get(employee.id) ?? 0 }))
		.sort((a, b) => b.count - a.count || a.index - b.index)
		.map((entry) => entry.id);
}
