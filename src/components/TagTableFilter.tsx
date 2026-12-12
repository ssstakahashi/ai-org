"use client";

import { useState } from "react";

export function TagTableFilter({ targetId, total }: { targetId: string; total: number }) {
	const [query, setQuery] = useState("");
	const [visible, setVisible] = useState(total);

	function apply(value: string) {
		setQuery(value);
		const root = document.getElementById(targetId);
		if (!root) return;
		const q = value.trim().toLowerCase();
		let count = 0;
		root.querySelectorAll<HTMLTableRowElement>("tbody tr").forEach((row) => {
			const name = row.dataset.name ?? "";
			const show = q === "" || name.includes(q);
			row.hidden = !show;
			if (show) count += 1;
		});
		setVisible(count);
	}

	return (
		<div className="pages-tag-filter">
			<input
				type="search"
				value={query}
				onChange={(event) => apply(event.target.value)}
				placeholder="タグ名で絞り込み"
				aria-label="タグ名で絞り込み"
			/>
			<span className="field-hint">
				{query.trim() ? `${visible} / ${total} 件` : `${total} 件`}
			</span>
		</div>
	);
}
