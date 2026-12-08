import type { AppEntry } from "@/lib/types";

/** App 名に紐づく App 行のうち、開発フォルダがある行（無ければ先頭）を代表にする */
export function pickAppEntryForName(
	apps: AppEntry[],
	appNameId: string,
): AppEntry | undefined {
	const rows = apps.filter((app) => app.app_name_id === appNameId);
	if (rows.length === 0) return undefined;
	const sorted = [...rows].sort((a, b) => a.sort_order - b.sort_order);
	const withFolder = sorted.find((row) => row.dev_folder.trim());
	return withFolder ?? sorted[0];
}
