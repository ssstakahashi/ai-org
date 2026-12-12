import { listPages, listTags } from "@/app/actions";
import { TagManager } from "@/components/TagManager";

export const dynamic = "force-dynamic";

export default async function PageTagsPage() {
	const [tags, pages] = await Promise.all([listTags(), listPages()]);

	return <TagManager tags={tags} pages={pages} />;
}
