import { expect, test } from "bun:test";
import * as schema from "@procomun/db/schema";
import { getDb } from "../db.ts";
import { buildCollectionFeed } from "./service.ts";

// #613: el feed de una colección solo existe si es pública y está publicada.
test("no hay feed de una colección privada aunque esté publicada (#613)", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const rows = (["private", "public"] as const).map((visibility) => ({
		id: `feed-${visibility}-613-${suffix}`,
		slug: `feed-${visibility}-613-${suffix}`,
		title: `Feed ${visibility} 613`,
		description: "Prueba",
		editorialStatus: "published",
		visibility,
		curatorId: "1",
	}));
	await getDb().db.insert(schema.collections).values(rows);
	const feed = (slug: string) =>
		buildCollectionFeed({
			baseUrl: "https://procomun.test",
			collectionSlug: slug,
		});
	expect(await feed(`feed-private-613-${suffix}`)).toBeNull();
	expect(await feed(`feed-public-613-${suffix}`)).not.toBeNull();
});
