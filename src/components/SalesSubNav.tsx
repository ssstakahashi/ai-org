import Link from "next/link";
import { jstIsoWeek } from "@/lib/sales-market-types";

export function SalesSubNav({ current }: { current: "dashboard" | "research" | "opportunities" | "reports" | "listing" }) {
	const week = jstIsoWeek();
	const items = [
		{ id: "dashboard", href: "/sales", label: "ダッシュボード" },
		{ id: "research", href: `/sales/research?platform=booth&week=${week}`, label: "市場調査・順位" },
		{ id: "opportunities", href: "/sales/opportunities", label: "商品化候補" },
		{ id: "reports", href: `/sales/reports/${week}`, label: `週報（${week}）` },
	] as const;

	return (
		<nav
			aria-label="販売・市場調査ナビ"
			style={{
				display: "flex",
				flexWrap: "wrap",
				gap: "0.5rem",
				marginBottom: "1rem",
			}}
		>
			{items.map((item) => {
				const active = item.id === current;
				return (
					<Link
						key={item.id}
						href={item.href}
						className={active ? "button" : "button button-ghost"}
						style={{
							fontWeight: active ? 700 : 500,
						}}
					>
						{item.label}
					</Link>
				);
			})}
		</nav>
	);
}
