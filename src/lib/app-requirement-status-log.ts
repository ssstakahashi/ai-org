import { newId } from "@/lib/ids";
import type {
	AppRequirementStatus,
	AppRequirementStatusLogActorKind,
	AppRequirementStatusLogEntry,
	AppRequirementStatusLogEvent,
} from "@/lib/types";

/** 画面（ログイン済みのブラウザ）から変更したときの実行者名 */
export const REQUIREMENT_LOG_SCREEN_ACTOR = "画面";

const MAX_ACTOR_LENGTH = 100;

export function normalizeRequirementActor(raw: unknown): string {
	return String(raw ?? "")
		.trim()
		.replace(/\s+/g, " ")
		.slice(0, MAX_ACTOR_LENGTH);
}

export async function recordRequirementStatusEvent(
	db: D1Database,
	input: {
		requirementId: string;
		event: AppRequirementStatusLogEvent;
		fromStatus: AppRequirementStatus | "";
		toStatus: AppRequirementStatus;
		actor: string;
		actorKind: AppRequirementStatusLogActorKind;
	},
): Promise<void> {
	await db
		.prepare(
			`INSERT INTO app_requirement_status_log
				(id, requirement_id, event, from_status, to_status, actor, actor_kind)
			 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		)
		.bind(
			newId("rlog"),
			input.requirementId,
			input.event,
			input.fromStatus,
			input.toStatus,
			input.actor,
			input.actorKind,
		)
		.run();
}

export async function getRequirementStatus(
	db: D1Database,
	id: string,
): Promise<AppRequirementStatus | null> {
	const row = await db
		.prepare("SELECT status FROM app_requirements WHERE id = ?")
		.bind(id)
		.first<{ status: AppRequirementStatus }>();
	return row?.status ?? null;
}

const LOG_SELECT = `SELECT id, requirement_id, event, from_status, to_status, actor, actor_kind, created_at
	FROM app_requirement_status_log`;

/** 全要件の履歴（古い順） */
export async function listRequirementStatusLog(
	db: D1Database,
): Promise<AppRequirementStatusLogEntry[]> {
	const { results } = await db
		.prepare(`${LOG_SELECT} ORDER BY created_at ASC, seq ASC`)
		.all<AppRequirementStatusLogEntry>();
	return results ?? [];
}

/** 1 要件の履歴（古い順） */
export async function listRequirementStatusLogFor(
	db: D1Database,
	requirementId: string,
): Promise<AppRequirementStatusLogEntry[]> {
	const { results } = await db
		.prepare(`${LOG_SELECT} WHERE requirement_id = ? ORDER BY created_at ASC, seq ASC`)
		.bind(requirementId)
		.all<AppRequirementStatusLogEntry>();
	return results ?? [];
}
