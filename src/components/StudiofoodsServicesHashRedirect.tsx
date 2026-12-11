"use client";

import { useEffect } from "react";

/**
 * 以前の目次リンク（#overview、#svc-sodate など）で開いたとき、対応するタブへ移す。
 * タブの切り替え自体はリンク（?tab=…）で行う。
 */
export function StudiofoodsServicesHashRedirect({ hashToQuery }: { hashToQuery: Record<string, string> }) {
	useEffect(() => {
		const move = () => {
			const hash = window.location.hash.replace(/^#/, "");
			const query = hashToQuery[hash];
			if (query) window.location.replace(`${window.location.pathname}?${query}`);
		};
		move();
		window.addEventListener("hashchange", move);
		return () => window.removeEventListener("hashchange", move);
	}, [hashToQuery]);
	return null;
}
