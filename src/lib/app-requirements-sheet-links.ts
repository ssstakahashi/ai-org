export type AppRequirementsSheetLink = {
	label: string;
	href: string;
	appGroups: readonly string[];
};

export const APP_REQUIREMENTS_SHEET_LINKS: readonly AppRequirementsSheetLink[] = [
	{
		label: "農業日誌アプリ 機能・ページリスト（2027-01-02）",
		href: "https://docs.google.com/spreadsheets/d/1NE_3bUTvc2Tn4S47UnlPauIlCzha6OItyI1AkBFhrwI/edit?gid=1827443635#gid=1827443635",
		appGroups: ["Agri"],
	},
	{
		label: "MIERUアプリ 機能・ページリスト（2027-01-02）",
		href: "https://docs.google.com/spreadsheets/d/19EeWWllEMXC5j4X_5HZqyeuaoCun2vfdOjbgm-DVt7k/edit?gid=256799029#gid=256799029",
		appGroups: ["MIERU"],
	},
];
