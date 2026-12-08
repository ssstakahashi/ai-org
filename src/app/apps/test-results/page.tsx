import {
	listAppNames,
	listApps,
	listAppTestPlans,
	listAppTestResults,
} from "@/app/actions";
import { AppTestResultsManager } from "@/components/AppTestResultsManager";
import { pickAppEntryForName } from "@/lib/app-entry-pick";

export const dynamic = "force-dynamic";

export default async function AppTestResultsPage() {
	const [appNames, testPlans, testResults, apps] = await Promise.all([
		listAppNames(),
		listAppTestPlans(),
		listAppTestResults(),
		listApps(),
	]);

	const devPolicyByAppNameId: Record<string, string> = {};
	for (const appName of appNames) {
		devPolicyByAppNameId[appName.id] =
			pickAppEntryForName(apps, appName.id)?.dev_policy.trim() ?? "";
	}

	return (
		<AppTestResultsManager
			appNames={appNames}
			testPlans={testPlans}
			testResults={testResults}
			devPolicyByAppNameId={devPolicyByAppNameId}
		/>
	);
}
