import {
	DEV_POLICY_KINDS,
	DEV_POLICY_KIND_LABEL,
	getDevPolicyKindMeta,
} from "@/lib/types";
import type { CSSProperties } from "react";
import type { DevPolicyMeta } from "@/lib/types";

/** App 一覧の各行の枠色（開発方針ごと）を CSS 変数で渡す */
export function devPolicyFrameStyle(meta: DevPolicyMeta): CSSProperties {
	return {
		"--dev-policy-color": meta.color,
		"--dev-policy-bg": meta.background,
	} as CSSProperties;
}

/** App 一覧の枠の色（開発方針）の凡例 */
export function DevPolicyLegend() {
	return (
		<ul className="dev-policy-legend" aria-label="枠の色（開発方針）">
			{DEV_POLICY_KINDS.map((kind) => {
				const meta = getDevPolicyKindMeta(kind);
				return (
					<li
						key={kind}
						className={`dev-policy-legend-item${kind === "unset" ? " is-policy-unset" : ""}`}
						style={{ "--dev-policy-color": meta.color } as CSSProperties}
					>
						<span className="dev-policy-legend-swatch" aria-hidden="true" />
						{DEV_POLICY_KIND_LABEL[kind]}
					</li>
				);
			})}
		</ul>
	);
}
