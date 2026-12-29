import { checkSalesWeeklyRunDelay } from "@/lib/market-research-service";
import { LOCAL_SOURCE, recordAutomationRun } from "@/lib/automation-ingest";
import { getBoundEnv } from "@/lib/db";
import {
	isGoogleTasksSyncConfigured,
	syncGoogleTasks,
} from "@/lib/google-tasks-sync";
import { runWebAnalyticsIngest } from "@/lib/web-analytics-ingest";

/**
 * @automation
 * id: x-due-cron
 * name: X 予約投稿（API・停止中）
 * runner: program
 * status: none
 * trigger: systemd timer（毎分）※API投稿は無効
 * summary: 有料X APIを使わない方針のため、CronからのAPI投稿は停止。予約分はスタジオフーズ広報（Grok Bot）がブラウザ経由で投稿する。
 * location: scripts/run-cron.ts → runXDueCron（no-op） / Grok Bot ルーチン「Xブラウザ投稿」
 * href: /x-schedule
 */
export async function runXDueCron() {
	const env = await getBoundEnv();
	const startedAt = new Date().toISOString();
	console.log("x-due-cron skipped: browser posting via Grok Bot (no X API)");
	await recordAutomationRun(env.DB, {
		source: LOCAL_SOURCE,
		automationId: "x-due-cron",
		ok: true,
		startedAt,
		finishedAt: new Date().toISOString(),
		error: null,
		meta: { skipped: true, reason: "browser_posting" },
	});
}

/**
 * @automation
 * id: google-tasks-sync-cron
 * name: Google Tasks と業務台帳を同期
 * runner: program
 * status: active
 * trigger: systemd timer（10分ごと）
 * summary: Google Tasks（全リストを取得、新規の台帳タスクはリスト ai-org へ）と業務台帳を双方向同期する。認証未設定なら何もしない。
 * location: scripts/run-cron.ts → runGoogleTasksCron → syncGoogleTasks
 * href: /
 */
export async function runGoogleTasksCron() {
	const env = await getBoundEnv();
	const startedAt = new Date().toISOString();
	if (!(await isGoogleTasksSyncConfigured(env))) {
		console.log("google-tasks-sync-cron skipped: auth not configured");
		await recordAutomationRun(env.DB, {
			source: LOCAL_SOURCE,
			automationId: "google-tasks-sync-cron",
			ok: true,
			startedAt,
			finishedAt: new Date().toISOString(),
			error: null,
			meta: { skipped: true, reason: "not_configured" },
		});
		return;
	}

	try {
		const result = await syncGoogleTasks(env);
		const errorText = result.errors.join("; ").slice(0, 2000);
		await recordAutomationRun(env.DB, {
			source: LOCAL_SOURCE,
			automationId: "google-tasks-sync-cron",
			ok: result.errors.length === 0,
			startedAt,
			finishedAt: new Date().toISOString(),
			error: errorText || null,
			meta: {
				skipped: result.skipped,
				pulled: result.pulled,
				createdLocal: result.createdLocal,
				updatedLocal: result.updatedLocal,
				deletedLocal: result.deletedLocal,
				createdGoogle: result.createdGoogle,
				updatedGoogle: result.updatedGoogle,
				deletedGoogle: result.deletedGoogle,
				deferredGoogle: result.deferredGoogle,
			},
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error("google-tasks-sync-cron failed", error);
		await recordAutomationRun(env.DB, {
			source: LOCAL_SOURCE,
			automationId: "google-tasks-sync-cron",
			ok: false,
			startedAt,
			finishedAt: new Date().toISOString(),
			error: message,
		});
	}
}

/**
 * @automation
 * id: web-analytics-daily-cron
 * name: Web分析の日次蓄積
 * runner: program
 * status: active
 * trigger: systemd timer（毎日 09:30 JST、Persistent）
 * summary: Cloudflare の日次集計（合計・ステータス・国・ブラウザ）と、約 31 日で消えるページ別・エラー・ホスト・端末を UTC 日ごとに PostgreSQL へ upsert する。ゾーンに無い Pages ホスト（既定は kurayoshi-climb.pages.dev）はアカウントの HTTP リクエスト（人のアクセス）から同じテーブルへ入れる。直近 3 日は毎回取り直し、抜けた日は自動で埋める。
 * location: scripts/run-cron.ts web-analytics → runWebAnalyticsCron → runWebAnalyticsIngest
 * href: /web-analytics
 */
export async function runWebAnalyticsCron(options: { backfill?: boolean } = {}): Promise<boolean> {
	const env = await getBoundEnv();
	const startedAt = new Date().toISOString();
	try {
		const result = await runWebAnalyticsIngest(env, { backfill: options.backfill });
		const errors = result.zones.flatMap((zone) => zone.errors.map((error) => `${zone.zone}: ${error}`));
		for (const zone of result.zones) {
			console.log(
				`web-analytics ${zone.zone}: daily ${zone.dailyRows} rows ${
					zone.dailyRange ? `${zone.dailyRange.since}..${zone.dailyRange.until}` : "(none)"
				}, detail ${zone.detailDays} days${
					zone.truncatedDays.length ? `, truncated ${zone.truncatedDays.join(",")}` : ""
				}${zone.errors.length ? `, errors ${zone.errors.length}` : ""}`,
			);
		}
		await recordAutomationRun(env.DB, {
			source: LOCAL_SOURCE,
			automationId: "web-analytics-daily-cron",
			ok: result.ok,
			startedAt,
			finishedAt: new Date().toISOString(),
			error: errors.join("; ").slice(0, 2000) || null,
			meta: {
				backfill: options.backfill ?? false,
				today: result.today,
				zones: result.zones.map((zone) => ({
					zone: zone.zone,
					dailyRows: zone.dailyRows,
					dailyRange: zone.dailyRange,
					detailDays: zone.detailDays,
					truncatedDays: zone.truncatedDays,
					errors: zone.errors.length,
				})),
			},
		});
		return result.ok;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error("web-analytics-daily-cron failed", error);
		await recordAutomationRun(env.DB, {
			source: LOCAL_SOURCE,
			automationId: "web-analytics-daily-cron",
			ok: false,
			startedAt,
			finishedAt: new Date().toISOString(),
			error: message,
		});
		return false;
	}
}

export async function runSalesDelayCheckCron(): Promise<boolean> {
	try {
		const result = await checkSalesWeeklyRunDelay();
		console.log("sales-delay-check:", JSON.stringify(result));
		return true;
	} catch (error) {
		console.error("sales-delay-check failed", error);
		return false;
	}
}
