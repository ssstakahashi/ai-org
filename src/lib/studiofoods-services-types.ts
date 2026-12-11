/** スタジオフーズのサービス・規約の共有情報（全 AI 向け）の型。データは studiofoods-services-data.ts */

export type CompanyTable = {
	title: string;
	headers: string[];
	rows: string[][];
};

export type CompanyFaq = {
	q: string;
	a: string;
};

export type CompanySource = {
	id: string;
	title: string;
	url: string;
	/** 取得日（JST, YYYY-MM-DD） */
	fetched_at: string;
	/** ok = 取得して内容を反映 / not_found = 取得を試みたが無い（404） / not_fetched = 取得していない */
	status: "ok" | "not_found" | "not_fetched";
	note?: string;
};

export type ServiceComponent = {
	id: string;
	name: string;
	status: string;
	summary: string;
	targets: string[];
	features: string[];
	source_ids: string[];
};

export type StudiofoodsService = {
	id: string;
	name: string;
	category: string;
	tagline: string;
	summary: string;
	/** 提供状況（アルファ版など）。サイトに記載があるものだけ */
	status: string;
	targets: string[];
	contents: string[];
	components: ServiceComponent[];
	pricing: {
		overview: string;
		tables: CompanyTable[];
		notes: string[];
	};
	flow: string[];
	/** 契約期間・提供範囲・制限・責任境界など、サービスごとの条件 */
	conditions: string[];
	responsibility: CompanyTable | null;
	faq: CompanyFaq[];
	/** サイトに載っていない（または金額などが不明な）事項 */
	unpublished: string[];
	related_cases: string[];
	source_ids: string[];
};

export type PrivacyPolicySection = {
	title: string;
	text: string;
};

export type CompanyTerms = {
	/** 利用規約の掲載状況（結論） */
	terms_of_use_status: string;
	terms_of_use_checked: string[];
	/** サイト上の「規約にあたる」記載の所在 */
	where_conditions_are: string[];
	privacy_policy: {
		title: string;
		url: string;
		issuer: string;
		enacted: string;
		fetched_at: string;
		sections: PrivacyPolicySection[];
		issues: string[];
	};
	tokushoho_status: string;
};

export type StudiofoodsServicesDoc = {
	title: string;
	fetched_at: string;
	company: {
		name: string;
		representative: string;
		head_office: string;
		branch: string;
		email: string;
		sales_email: string;
		site: string;
		established: string;
		invoice_registration: string;
		business: string[];
		contact_flow: string;
	};
	overview: string[];
	guidance_for_ai: string[];
	services: StudiofoodsService[];
	free_tools: { title: string; url: string; items: string[] };
	cases: { title: string; url: string; summary: string }[];
	terms: CompanyTerms;
	site_issues: string[];
	sources: CompanySource[];
	/** 社内資料から取り込んだサービス詳細・利用規約。公開サイトの内容とは分けて持つ */
	detail_documents: ServiceDetailDocument[];
};

/** HAJIMERU の重要事項説明書・利用規約など、社内資料から取り込んだサービス詳細の型 */

export type ServiceDetailRow = {
	item: string;
	content: string;
	note?: string;
};

export type ServiceDetailSection = {
	heading: string;
	rows?: ServiceDetailRow[];
	items?: { title: string; body: string }[];
};

export type ServiceTermsFigure = {
	id: string;
	/** 元ファイル内の図のパス（SVG 本体は取り込まない） */
	src: string;
	alt: string;
	lead: string;
};

export type ServiceTermsArticle = {
	heading: string;
	paragraphs: string[];
	items?: string[];
	after_items?: string[];
	figures?: ServiceTermsFigure[];
};

export type ServiceDetailDocument = {
	service_id: string;
	/** 「案」など、文書の状態 */
	status: string;
	status_note: string;
	source: {
		repo: string;
		path: string;
		full_path: string;
		symbol: string;
		/** 取得日（JST） */
		fetched_at: string;
		/** 表示用の出典。あれば repo/path の代わりに使う（チャットで提供された文書など） */
		label?: string;
	};
	matters_title: string;
	matters_lead: string;
	matters_sections: ServiceDetailSection[];
	terms_title: string;
	terms_note: string;
	terms_preamble: string;
	articles: ServiceTermsArticle[];
	enacted: string;
	publisher: string;
	figure_note: string;
	/** 決まった項目（元ファイルの選択肢を置き換えたもの） */
	decided: { item: string; value: string; decided_at: string; note: string }[];
	/** まだ確定していない [ ] や 〇〇 の箇所 */
	unresolved: { item: string; placeholder: string; location: string }[];
	/** 公開サイトの記載との食い違い */
	discrepancies: string[];
	/** 制定者（publisher）の下に続く行（所在地など） */
	publisher_lines?: string[];
	/** 「公開前に確定が必要な重要項目（要確認リスト）」など、文書に付いていた確認リスト */
	review_checklist?: {
		title: string;
		lead: string;
		rows: { article: string; item: string; point: string }[];
	};
};
