/**
 * 合同会社スタジオフーズのサービス・規約の共有情報（全 AI 向けの正本）。
 * 出典は公開サイト（www.studiofoods.net / mieru.work）。取得日 2026-12-11（JST）。
 * サイトに無い事項は書かず「未掲載」とする。内容を更新するときは、公式サイトを再取得して取得日も更新する。
 */
import { SERVICE_ACCOUNTING } from "@/lib/studiofoods-services-data-backoffice";
import {
	SERVICE_DX,
	SERVICE_HAJIMERU,
	SERVICE_MIERU,
	SERVICE_SODATE,
} from "@/lib/studiofoods-services-data-it";
import { HAJIMERU_DETAIL_DOCUMENT } from "@/lib/studiofoods-services-hajimeru-detail";
import { SODATE_DETAIL_DOCUMENT } from "@/lib/studiofoods-services-sodate-detail";
import type {
	CompanySource,
	StudiofoodsServicesDoc,
} from "@/lib/studiofoods-services-types";

const FETCHED = "2026-12-11";
const SITE = "https://www.studiofoods.net";

function src(
	id: string,
	title: string,
	url: string,
	status: CompanySource["status"] = "ok",
	note?: string,
): CompanySource {
	return { id, title, url, fetched_at: FETCHED, status, ...(note ? { note } : {}) };
}

const SOURCES: CompanySource[] = [
	src("svc-index", "サービス一覧", `${SITE}/services`),
	src("svc-mieru", "MIERU シリーズ概要", `${SITE}/services/mieru`),
	src("svc-mieru-accounting", "MIERU 会計", `${SITE}/services/mieru/accounting`),
	src("svc-mieru-receivables", "MIERU 債権管理", `${SITE}/services/mieru/receivables`),
	src("svc-mieru-business-card", "MIERU 名刺管理", `${SITE}/services/mieru/business-card`),
	src("mieru-work", "MIERU 会計（料金・FAQ。MIERU シリーズ料金の正規情報）", "https://mieru.work/"),
	src("svc-sodate", "SODATE", `${SITE}/services/sodate`),
	src("svc-hajimeru", "HAJIMERU", `${SITE}/services/hajimeru`),
	src("svc-dx", "システム開発・DX支援", `${SITE}/services/dx`),
	src("svc-accounting", "経理・バックオフィス業務受託", `${SITE}/services/accounting`),
	src("about", "会社概要", `${SITE}/about`),
	src("contact", "お問い合わせ", `${SITE}/contact`),
	src("cases", "導入事例（一覧と個別ページ4件）", `${SITE}/cases`, "ok", "個別: /cases/dx, /cases/agri-dx, /cases/pos-accounting, /cases/accounting。/cases/mieru-accounting は取得していない"),
	src("tools", "簡易ツール", `${SITE}/tools`),
	src("privacy-policy", "プライバシーポリシー", `${SITE}/privacy-policy`),
	src("terms-check", "利用規約ページの探索（/terms /terms-of-service /terms-of-use /tos /rules /agreement /service-terms /services/terms）", `${SITE}/terms`, "not_found", "いずれも 404。サイトのナビ・フッター・各ページのリンクにも利用規約への導線なし"),
	src("tokushoho-check", "特定商取引法に基づく表記の探索（/tokushoho /legal /law /commercial-law /tokutei /commerce /tokushoho-law /specified-commercial-transactions）", `${SITE}/tokushoho`, "not_found", "いずれも 404。導線もなし"),
	src("mieru-work-terms-check", "mieru.work 側の規約ページの探索（/terms /privacy /tokushoho /legal）", "https://mieru.work/terms", "not_found", "どのパスも同一のトップページ（HTML 完全一致）を返すだけで、規約ページは存在しない"),
];

export const STUDIOFOODS_SERVICES_DOC: StudiofoodsServicesDoc = {
	title: "合同会社スタジオフーズ サービス・規約 共有ページ",
	fetched_at: FETCHED,
	company: {
		name: "合同会社スタジオフーズ",
		representative: "高橋 昌兵",
		head_office: "〒107-0062 東京都港区南青山4-5-20",
		branch: "鳥取県倉吉市（営業所）",
		email: "info@st-go.work",
		sales_email: "sales@st-go.work（SODATE のお問い合わせ先として記載）",
		site: `${SITE}（会社概要の「ホームページ」欄には https://studiofoods.work/ と記載）`,
		established: "2025年12月26日",
		invoice_registration: "T1010403031023（経理受託の見積書プレビューに「適格請求書発行事業者登録済み」と記載）",
		business: [
			"IT・DX：MIERU（業務管理プラットフォーム）、SODATE（定額制システム開発）、HAJIMERU（月額定額のHP・予約サイト構築）、システム開発・DX支援",
			"バックオフィス支援：経理・バックオフィス業務受託",
		],
		contact_flow:
			"サイトのお問い合わせフォーム（会社名・お名前・メール必須、電話は任意、件名は各サービス・簡易ツールから選択、プライバシーポリシーへの同意が必要）。送信後、AI社員より一次回答メールを送り、必要に応じて担当者がフォローする。",
	},
	overview: [
		"スタジオフーズは「現場に寄り添うIT・DX」と「日々のバックオフィス支援」で、スモールビジネスに必要な実務を支える会社。",
		"IT・DX支援（カテゴリ01）：MIERU（業務プラットフォーム）、SODATE（定額制システム開発）、HAJIMERU（HP・予約サイト構築）、システム開発・DX支援（現場IT・DX伴走）。",
		"バックオフィス支援（カテゴリ02）：経理・バックオフィス業務受託（経理アウトソーシング）。",
		"料金の早見：MIERU はフリー¥0／ミニマム¥550／ベーシック¥1,100／ビジネス¥11,000（月額・税込）、6社以上は個別見積もり。SODATE は初年度 月額110,000円（税込）。HAJIMERU は初年度 月額5,000円（税別）、2年目以降 月額1,000円（税抜）。経理受託は記帳 月5,000円〜（税抜・枚数変動制）。システム開発・DX支援は料金未掲載。",
		"利用規約：HAJIMERU には確定版の「「HAJIMERU」利用規約」（第1条〜第11条、制定日：2026年10月1日、2026-12-11 に高橋昌兵が決定）と「サービス詳細・ご契約前の重要事項説明書（顧客向け）」がある（社内資料 studiofoods-account-hub の service-details.ts がもと。決まった項目は ai-org 上で反映）。公開サイト studiofoods.net にはまだ掲載されていない。SODATE には「SODATE（ソダテ）利用規約」（第1条〜第20条、制定日：2025年3月1日）の修正版がある（高橋昌兵がチャットで提供、2026-12-11 15:33 JST、修正版）。確定待ち（末尾の所在地のみ未記入）で、公開サイトにも掲載されていない。ほかのサービス（MIERU・システム開発・DX支援・経理受託）の利用規約は無い（未掲載）。",
	],
	guidance_for_ai: [
		"回答・提案では、必ず出典 URL と取得日（2026-12-11）を示す。サイトの内容は変わるため、金額・契約条件を顧客に確約する前に公式サイトで再確認する。",
		"サイトに無いこと（MIERU・システム開発・DX支援・経理受託の利用規約、2年目以降の SODATE の金額、DX 支援の料金など）は推測で補わず「未掲載」と答え、問い合わせ（info@st-go.work）につなぐ。HAJIMERU の利用規約は確定版だが、公開サイトにはまだ掲載されていない。SODATE の利用規約は修正版で、確定待ち（末尾の所在地のみ未記入）。",
		"税抜・税込の表記が混在する。MIERU は税込、HAJIMERU の初年度と経理受託は税抜、SODATE は税込。金額を伝えるときは税区分を必ず添える。",
		"経理受託は「暗証番号を預からない」「送金の最終承認・税務申告書の作成・行政への電子申請代行は行わない」責任境界を必ず守って説明する。",
		"MIERU 債権管理・名刺管理は「アルファ版」。MIERU 会計の公開時期は mieru.work に「12月1日公開予定」の表記が残っており、提供開始済みかは確認が必要。",
		"公開サイトに利用規約は無いため、各サービスページの記載を「利用規約」として断定的に案内しない。HAJIMERU の利用規約は確定版（制定日 2026-10-01）。SODATE の利用規約は確定待ち（末尾の所在地のみ未記入）なので、確定した規約として案内しない。契約条件の確定が必要な場合は問い合わせ（info@st-go.work）を案内する。",
	],
	services: [SERVICE_MIERU, SERVICE_SODATE, SERVICE_HAJIMERU, SERVICE_DX, SERVICE_ACCOUNTING],
	free_tools: {
		title: "簡易ツール（無料シミュレーター・ジェネレーター）",
		url: `${SITE}/tools`,
		items: [
			"社宅の家賃シミュレーター（役員・従業員対応）",
			"設備投資・減価償却シミュレーター",
			"出張旅費規程ジェネレーター",
			"修繕費 vs 資本的支出（固定資産）判定ナビ",
			"農業・施設園芸向け 暖房燃料費＆省エネ設備ROIシミュレーター",
			"外注費・支払判定＆源泉徴収・インボイス逆算チェッカー",
			"役員報酬・法人成り「トータル手取り最大化」シミュレーター",
			"額面年収・会社負担・手取り・公的徴収シミュレーター",
			"会社設立チェックリスト",
			"バックオフィス受託 概算見積シミュレーター",
		],
	},
	cases: [
		{ title: "株式会社WATOWA様（宿泊業DX）", url: `${SITE}/cases/dx`, summary: "島根県大田市温泉津町／宿泊業・まちづくり。予約システム導入から日々の業務フロー改善、経営数値の可視化まで伴走支援。" },
		{ title: "合同会社（イベント企画・Webデザイン）（経理業務受託）", url: `${SITE}/cases/accounting`, summary: "案件ごとの外注費や立替精算に追われる月末月初の負担を解消。暗証番号を預けない安全な責任境界で、制作に専念できる体制を実現。" },
		{ title: "シフトプロセスコミュニケーションズ合同会社様（経理受託 × MIERU）", url: `${SITE}/cases/mieru-accounting`, summary: "顧問先の数だけ増えていく会計ソフト代に悩まない、定額かつ複数人で同時に進められる経理の土台として導入（一覧ページの記載。個別ページは未取得）。" },
		{ title: "社名と業種は非公開（スマレジ導入）", url: `${SITE}/cases/pos-accounting`, summary: "タブレット型 POS／自動釣銭機。申し込み受付と入金をスマレジに集約し、顧客管理と会計へ渡す導入。" },
		{ title: "倉吉市内の農園（農業DX × 共創開発）", url: `${SITE}/cases/agri-dx`, summary: "鳥取県倉吉市／農業（名称非公開）。ハウスに置く温度センサーと、スマホで付ける農業日誌を、畑で使いながら作っている。" },
	],
	terms: {
		terms_of_use_status:
			"公開サイトの利用規約は未掲載。www.studiofoods.net にも mieru.work にも利用規約のページは存在しない（2026-12-11 時点）。HAJIMERU については、確定版の「「HAJIMERU」利用規約」（第1条〜第11条、制定日：2026年10月1日、2026-12-11 に高橋昌兵が決定）と重要事項説明書を下に載せている。公開サイト studiofoods.net にはまだ掲載されていない。SODATE については、「SODATE（ソダテ）利用規約」（第1条〜第20条、制定日：2025年3月1日、高橋昌兵がチャットで提供、2026-12-11 15:33 JST、修正版）を下に載せている。確定待ち（末尾の所在地のみ未記入）で、公開サイトにはまだ掲載されていない。ほかのサービス（MIERU・システム開発・DX支援・経理受託）の利用規約は無い。公開サイト上の契約条件は、各サービスのページに記載された「提供範囲・制限・契約期間・料金の注意事項・責任境界」が確認できるすべて。",
		terms_of_use_checked: [
			"/terms, /terms-of-service, /terms-of-use, /tos, /rules, /agreement, /service-terms, /services/terms：いずれも 404",
			"サービス一覧・各サービス詳細・会社概要・お問い合わせ・導入事例・簡易ツールのナビ／フッター／本文リンクに、利用規約へのリンクなし",
			"mieru.work の /terms, /privacy, /tokushoho, /legal：トップページと同一内容が返るだけで規約ページなし",
		],
		where_conditions_are: [
			"SODATE：「サービス提供範囲と制限事項」「ご注意事項 & よくあるご質問」（社内利用限定、100名まで、1年自動更新・途中解約不可、Chrome／Edge のみ、スコープ変更は別見積 など）",
			"HAJIMERU：「料金に関する注意事項」「よくあるご質問」（最低契約期間6ヶ月、ドメイン実費は客負担、予約・問い合わせの範囲 など）",
			"経理・バックオフィス業務受託：「役割分担（責任境界）」「業務受託範囲に関する重要なお知らせ」「料金および業務受託に関する留意事項」",
			"MIERU：mieru.work の料金プラン比較表・ストレージ追加オプション・FAQ（アップグレード／ダウングレード、解約後のデータ閲覧、AI回答の扱い など）",
			"システム開発・DX支援：契約条件の記載なし（未掲載）",
		],
		privacy_policy: {
			title: "プライバシーポリシー",
			url: `${SITE}/privacy-policy`,
			issuer: "ページ上の名義は「株式会社スタジオフーズ」（サイトのフッター・会社概要は「合同会社スタジオフーズ」）",
			enacted: "2025年3月16日（制定日の記載）",
			fetched_at: FETCHED,
			sections: [
				{ title: "1. 個人情報の定義", text: "「個人情報」とは、生存する個人に関する情報であって、氏名・生年月日・連絡先その他の記述等により特定の個人を識別できるもの、または個人識別符号が含まれるもの。" },
				{ title: "2. 取得する個人情報", text: "本サイトのお問い合わせ時に、氏名、メールアドレス、電話番号、会社名・団体名、お問い合わせ内容、その他お問い合わせフォームに入力された情報を取得する場合がある。" },
				{ title: "3. 個人情報の利用目的", text: "お問い合わせへの対応・回答／お問い合わせ内容に関する確認・連絡／ご要望に応じた資料の送付／当社サービスに関する情報提供（希望者のみ）／本サイトの改善・品質向上／不正行為の防止。" },
				{ title: "4. 個人情報の管理", text: "漏えい、滅失、毀損、不正アクセス、不正利用等がないよう、必要かつ適切な安全管理措置を講じる。" },
				{ title: "5. 個人情報の第三者提供", text: "法令に基づく場合、人の生命・身体・財産の保護に必要で同意取得が困難な場合、公衆衛生の向上・児童の健全育成に特に必要な場合、国の機関・地方公共団体等への協力が必要な場合、利用目的の達成に必要な範囲で取扱いを委託する場合（委託先を適切に監督）、事業承継に伴う場合を除き、同意なく第三者に提供しない。" },
				{ title: "6. 個人情報の開示、訂正、削除等", text: "本人は、保有する自己の個人情報について、開示、訂正、追加、削除、利用停止、消去、第三者提供の停止を請求できる。本人確認書類の提示のうえ、法令に基づき対応する。請求方法は「お問い合わせ窓口」まで。" },
				{ title: "7. Cookie（クッキー）について", text: "利便性向上やアクセス状況の分析のため Cookie を使用する場合がある。ブラウザ設定で受け取りを拒否できるが、一部機能が使えなくなる可能性がある。" },
				{ title: "8. アクセスログについて", text: "アクセス状況の把握のためアクセスログを記録する。利用状況分析・改善・不正アクセスの監視等に利用し、個人を特定できる情報と関連付けて利用しない。" },
				{ title: "9. プライバシーポリシーの変更", text: "法令の改正、社会情勢の変化、事業内容の変更等に対応するため、予告なく変更することがある。変更後は本サイトに掲載した時点から効力を生じる。" },
				{ title: "10. お問い合わせ窓口", text: "株式会社スタジオフーズ／担当部署：〇〇部／電話番号：〇〇-〇〇〇〇-〇〇〇〇／メールアドレス：〇〇〇@〇〇〇.co.jp／受付時間：〇〇時～〇〇時（土日祝日、年末年始を除く）（サイト上は未記入のひな形のまま）" },
			],
			issues: [
				"名義が「株式会社スタジオフーズ」になっている（実際の会社名は合同会社スタジオフーズ）",
				"制定日が 2025年3月16日で、会社設立日（2025年12月26日）より前になっている",
				"「10. お問い合わせ窓口」が「〇〇」のひな形のまま未記入（担当部署・電話・メール・受付時間）",
			],
		},
		tokushoho_status: "特定商取引法に基づく表記のページは未掲載（探索したパスはすべて 404、導線もなし）。",
	},
	site_issues: [
		"利用規約のページが存在しない（www.studiofoods.net／mieru.work とも）。HAJIMERU の利用規約（確定版）は社内資料がもとで、SODATE の利用規約（確定待ち・末尾の所在地のみ未記入）はチャットで提供された修正版で、このページに載せている",
		"HAJIMERU の最低利用期間：公開サイトの FAQ は半年（6ヶ月）、重要事項説明書と利用規約は 12ヶ月間（満了前の解約は残月分を一括精算）で、食い違っている",
		"特定商取引法に基づく表記のページが存在しない",
		"プライバシーポリシーが「株式会社スタジオフーズ」名義・制定日 2025-03-16（設立日より前）・問い合わせ窓口が「〇〇」のひな形のまま",
		"SODATE：2年目以降は「コストが50%に」とあるだけで具体的な月額が無い",
		"mieru.work 全体に「12月1日公開予定」の表記が残っている（2026-12-11 時点。MIERU 会計の提供開始状況が不明）",
		"会社概要のホームページ欄が https://studiofoods.work/ になっている（実サイトは www.studiofoods.net）",
		"経理受託の見積書プレビューに、ダミーと思われる振込先口座（みずほ銀行 青山支店 1234567）と No.EST-19700101-001 が表示されている",
		"システム開発・DX支援は料金・契約条件ともに未掲載",
		"同一サイトの税表記が混在（MIERU 税込／HAJIMERU 初年度 税別／経理受託 税抜／SODATE 税込）",
	],
	sources: SOURCES,
	detail_documents: [HAJIMERU_DETAIL_DOCUMENT, SODATE_DETAIL_DOCUMENT],
};
