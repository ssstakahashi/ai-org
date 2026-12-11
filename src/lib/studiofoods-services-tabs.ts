/**
 * /studiofoods-services のタブ表示用の補助（画面だけで使う。API とデータは変えない）。
 * 既存の Markdown を見出しの位置で切り分けて、タブごとに表示する。
 */
import type { ServiceDetailDocument } from "@/lib/studiofoods-services-types";

export type ServiceView = {
	id: string;
	label: string;
	markdown: string;
};

/** 規約の本文のあとに続く、確認用の見出し */
const CHECK_HEADINGS = [
	"#### 決まった項目（ai-org 上で反映）",
	"#### まだ決まっていない箇所",
	"#### 公開サイトの記載との違い・注意",
];

/** 行頭にある見出しの位置。見つからなければ -1 */
function headingIndex(markdown: string, heading: string, from = 0): number {
	if (from === 0 && markdown.startsWith(`${heading}\n`)) return 0;
	const index = markdown.indexOf(`\n${heading}\n`, from);
	return index === -1 ? -1 : index + 1;
}

function trimBlock(markdown: string): string {
	return markdown.replace(/^\n+/, "").replace(/\n+$/, "");
}

/**
 * サービスの Markdown を「概要」「重要事項説明」「利用規約」「確認点」に切り分ける。
 * 詳細資料（重要事項説明書・利用規約）が無いサービスは、切り分けずにそのまま返す。
 */
export function splitServiceMarkdown(markdown: string, details: ServiceDetailDocument[]): ServiceView[] {
	const whole: ServiceView[] = [{ id: "overview", label: "概要", markdown }];
	if (details.length === 0) return whole;

	const starts = details
		.flatMap((detail) => [
			detail.matters_title ? { kind: "matters", index: headingIndex(markdown, `### ${detail.matters_title}`) } : null,
			{ kind: "terms", index: headingIndex(markdown, `### ${detail.terms_title}`) },
		])
		.filter((start): start is { kind: string; index: number } => start !== null && start.index !== -1)
		.sort((a, b) => a.index - b.index);
	if (starts.length === 0) return whole;

	const views: ServiceView[] = [
		{ id: "overview", label: "概要", markdown: trimBlock(markdown.slice(0, starts[0]!.index)) },
	];
	const checks: string[] = [];
	starts.forEach((start, i) => {
		const end = i + 1 < starts.length ? starts[i + 1]!.index : markdown.length;
		const block = markdown.slice(start.index, end);
		if (start.kind === "matters") {
			views.push({ id: "matters", label: "重要事項説明", markdown: trimBlock(block) });
			return;
		}
		const checkStart = CHECK_HEADINGS.map((heading) => headingIndex(block, heading))
			.filter((index) => index !== -1)
			.sort((a, b) => a - b)[0];
		if (checkStart === undefined) {
			views.push({ id: "terms", label: "利用規約", markdown: trimBlock(block) });
			return;
		}
		views.push({ id: "terms", label: "利用規約", markdown: trimBlock(block.slice(0, checkStart)) });
		checks.push(trimBlock(block.slice(checkStart)));
	});
	if (checks.length > 0) {
		views.push({ id: "checks", label: "確認点", markdown: checks.join("\n\n") });
	}
	return views;
}
