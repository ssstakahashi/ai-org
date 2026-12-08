import {
	listAppNames,
	listAppRequirementComments,
	listAppRequirementImages,
	listAppRequirementStatusLog,
	listAppRequirements,
	listApps,
	listAppTestResults,
	listEmployees,
	listTags,
} from "@/app/actions";
import { AppRequirementsManager } from "@/components/AppRequirementsManager";
import { pickAppEntryForName } from "@/lib/app-entry-pick";
import type { AppEntry } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function AppRequirementsPage() {
	const [
		appNames,
		requirements,
		apps,
		testResults,
		tags,
		comments,
		employees,
		images,
		statusLog,
	] =
		await Promise.all([
			listAppNames(),
			listAppRequirements(),
			listApps(),
			listAppTestResults(),
			listTags(),
			listAppRequirementComments(),
			listEmployees(),
			listAppRequirementImages(),
			listAppRequirementStatusLog(),
		]);

	const appEntryByAppNameId: Record<string, AppEntry> = {};
	for (const appName of appNames) {
		const entry = pickAppEntryForName(apps, appName.id);
		if (entry) {
			appEntryByAppNameId[appName.id] = entry;
		}
	}

	return (
		<AppRequirementsManager
			appNames={appNames}
			requirements={requirements}
			comments={comments}
			images={images}
			statusLog={statusLog}
			employees={employees}
			testResults={testResults}
			tags={tags}
			appEntryByAppNameId={appEntryByAppNameId}
		/>
	);
}
