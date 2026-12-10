import { expect, spyOn, test } from "bun:test";
import * as repo from "@procomun/db/repository";
import * as schema from "@procomun/db/schema";
import { eq } from "drizzle-orm";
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

// #686: el feed lee la colección y sus recursos de una misma instantánea.
// PGlite no tiene dos conexiones, así que el cambio a privada se lanza entre
// las dos lecturas (espiando la de recursos) y se le deja terminar si puede.
// Sin transacción, se confirma antes de leer los recursos y el feed mezcla
// los dos estados; dentro de una, espera a que acabe la lectura, como haría
// PostgreSQL con REPEATABLE READ. La ficha se prueba igual en
// routes/social.unit.test.ts.
test("el feed de una colección responde a un único estado aunque pase a privada a mitad (#686)", async () => {
	const { db } = getDb();
	const suffix = `feed-686-${crypto.randomUUID().slice(0, 8)}`;
	const base = {
		description: "Prueba",
		license: "cc-by",
		resourceType: "documento",
		editorialStatus: "published",
	};
	await db.insert(schema.resources).values([
		{ ...base, id: `antes-${suffix}`, slug: `antes-${suffix}`, title: "Antes" },
		{
			...base,
			id: `despues-${suffix}`,
			slug: `despues-${suffix}`,
			title: "Después",
		},
	]);
	await db.insert(schema.collections).values({
		id: suffix,
		slug: suffix,
		title: `Colección ${suffix}`,
		description: "Prueba",
		editorialStatus: "published",
		visibility: "public",
		curatorId: "1",
	});
	await db
		.insert(schema.collectionResources)
		.values({ collectionId: suffix, resourceId: `antes-${suffix}` });
	const turnPrivate = async () => {
		await db
			.update(schema.collections)
			.set({ visibility: "private" })
			.where(eq(schema.collections.id, suffix));
		await db.insert(schema.collectionResources).values({
			collectionId: suffix,
			resourceId: `despues-${suffix}`,
			position: 1,
		});
	};
	const feed = () =>
		buildCollectionFeed({
			baseUrl: "https://procomun.test",
			collectionSlug: suffix,
		});
	const original = repo.listCollectionResources;
	let change: Promise<void> | undefined;
	const spy = spyOn(repo, "listCollectionResources").mockImplementationOnce(
		async (...args: Parameters<typeof original>) => {
			change = turnPrivate();
			await Promise.race([change, Bun.sleep(300)]);
			return original(...args);
		},
	);
	try {
		const atom = (await feed())?.atom1() ?? "";
		expect(atom).toContain(`antes-${suffix}`);
		expect(atom).not.toContain(`despues-${suffix}`);
	} finally {
		await change;
		spy.mockRestore();
	}
	expect(await feed()).toBeNull();
});
