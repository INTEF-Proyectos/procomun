import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import type { DrizzleDB } from "../repository/shared.ts";
import {
	createCatalogKeyword,
	createCollection,
	createResource,
	ensureUser,
	getCollectionById,
	listResources,
	setResourceCatalogKeywords,
	updateCollection,
} from "../repository.ts";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import {
	deleteTag,
	ensureTag,
	getTagById,
	listPopularTags,
	listResourceIdsByTagSlug,
	listResourceTags,
	listSimilarTagsFor,
	listTags,
	mergeTags,
	migrateKeywordsToTags,
	setResourceTagsByLabels,
	suggestTags,
	syncTagsFromKeywords,
	TagMergeError,
	TagNotFoundError,
	updateTag,
} from "./tags.ts";

describe("tags repository (issue #76)", () => {
	let client: PGlite;
	let db: DrizzleDB;
	let userId: string;
	let resourceId: string;
	let otherResourceId: string;

	beforeEach(async () => {
		client = new PGlite();
		await createTables(client);
		db = drizzle(client, { schema }) as unknown as DrizzleDB;
		userId = crypto.randomUUID();
		await ensureUser(db, {
			id: userId,
			email: `${userId}@tags.test`,
			name: "Tag Tester",
			role: "author",
		});
		const a = await createResource(db, {
			title: `Tags resource A ${crypto.randomUUID()}`,
			description: "desc",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			createdBy: userId,
			keywords: "mates, física",
		});
		const b = await createResource(db, {
			title: `Tags resource B ${crypto.randomUUID()}`,
			description: "desc",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			createdBy: userId,
		});
		resourceId = a.id;
		otherResourceId = b.id;
	});

	afterEach(async () => {
		await client.close();
	});

	test("ensureTag creates once and reuses by slug (accent-insensitive)", async () => {
		const first = await ensureTag(db, "Matemáticas");
		const second = await ensureTag(db, "Matematicas");
		expect(first.id).toBe(second.id);
		expect(first.slug).toBe("matematicas");
		expect(first.label.length).toBeGreaterThan(0);
	});

	test("setResourceTagsByLabels attaches free tags and keeps the keywords text", async () => {
		const attached = await setResourceTagsByLabels(db, resourceId, [
			"Domótica",
			"IA",
			"domótica",
		]);
		expect(attached.map((t) => t.slug).sort()).toEqual(["domotica", "ia"]);

		const listed = await listResourceTags(db, resourceId);
		expect(listed).toHaveLength(2);

		// ADR-0042: `keywords` is the original text; tag sync no longer rewrites it.
		const resource = await (
			await import("./resources.ts")
		).getResourceById(db, resourceId);
		expect(resource?.keywords).toBe("mates, física");

		const refreshed = await listResourceTags(db, resourceId);
		const r = refreshed.find((t) => t.slug === "domotica");
		expect(r?.usageCount).toBeGreaterThanOrEqual(1);
	});

	test("suggestTags matches by query substring", async () => {
		await ensureTag(db, "Ciberseguridad");
		const hits = await suggestTags(db, "ciber", 10);
		expect(hits.some((t) => t.slug === "ciberseguridad")).toBe(true);
		expect(hits[0]?.label.toLowerCase()).toContain("ciber");
	});

	test("listTags supports search and returns only canonical tags by default", async () => {
		await ensureTag(db, "Robótica educativa");
		const page = await listTags(db, { search: "robo", limit: 10, offset: 0 });
		expect(page.total).toBeGreaterThanOrEqual(1);
		expect(page.data.every((t) => t.canonicalTagId === null)).toBe(true);
		expect(page.data.some((t) => t.slug.includes("robotica"))).toBe(true);
	});

	test("mergeTags reassigns resources and marks source as synonym", async () => {
		const source = await ensureTag(db, "Mates");
		const target = await ensureTag(db, "Matemáticas ESO");
		await setResourceTagsByLabels(db, otherResourceId, ["Mates"]);

		const result = await mergeTags(db, source.id, target.id);
		expect(result.target.id).toBe(target.id);
		// Source may already be linked from dual-write on create (keywords) + this test
		expect(result.reassigned).toBeGreaterThanOrEqual(1);

		const tagsOnResource = await listResourceTags(db, otherResourceId);
		expect(tagsOnResource.some((t) => t.id === target.id)).toBe(true);
		expect(tagsOnResource.some((t) => t.id === source.id)).toBe(false);

		const sourceAfter = await getTagById(db, source.id);
		expect(sourceAfter?.canonicalTagId).toBe(target.id);
		expect(sourceAfter?.usageCount).toBe(0);
	});

	test("mergeTags rejects self-merge", async () => {
		const tag = await ensureTag(db, "Historia");
		await expect(mergeTags(db, tag.id, tag.id)).rejects.toBeInstanceOf(
			TagMergeError,
		);
	});

	test("listSimilarTagsFor finds near-duplicate labels", async () => {
		const a = await ensureTag(db, "Geometría");
		// Distinct slug so both exist
		const b = await ensureTag(db, "Geometria basica");
		const similar = await listSimilarTagsFor(db, a.id, {
			maxDistance: 10,
			limit: 10,
		});
		expect(similar.some((t) => t.id === b.id)).toBe(true);
		expect(similar.every((t) => t.id !== a.id)).toBe(true);
	});

	test("migrateKeywordsToTags processes resources with keywords", async () => {
		const created = await createResource(db, {
			title: `Migrate keywords ${crypto.randomUUID()}`,
			description: "desc",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			createdBy: userId,
			keywords: "educación, primaria, STEM",
		});

		const stats = await migrateKeywordsToTags(db);
		expect(stats.resourcesProcessed).toBeGreaterThanOrEqual(1);
		// Dual-write on createResource may already have created tags; migrate is idempotent
		expect(typeof stats.tagsCreated).toBe("number");
		expect(typeof stats.linksCreated).toBe("number");

		const resourceTags = await listResourceTags(db, created.id);
		expect(resourceTags.length).toBe(3);
		const slugs = resourceTags.map((t) => t.slug).sort();
		expect(slugs).toEqual(["educacion", "primaria", "stem"]);
	});

	test("syncTagsFromKeywords replaces previous tags", async () => {
		await setResourceTagsByLabels(db, resourceId, ["Alpha", "Beta"]);
		await syncTagsFromKeywords(db, resourceId, "Gamma");
		const tags = await listResourceTags(db, resourceId);
		expect(tags.map((t) => t.slug)).toEqual(["gamma"]);
		expect(tags).toHaveLength(1);
	});

	test("listPopularTags only returns tags with usage > 0", async () => {
		await setResourceTagsByLabels(db, resourceId, ["PopularTagX"]);
		const popular = await listPopularTags(db, 50);
		expect(popular.length).toBeGreaterThanOrEqual(1);
		expect(popular.every((t) => t.usageCount > 0)).toBe(true);
		expect(popular.some((t) => t.slug === "populartagx")).toBe(true);
	});

	test("deleteTag removes associations", async () => {
		const tag = await ensureTag(
			db,
			`DeleteMe-${crypto.randomUUID().slice(0, 8)}`,
		);
		await setResourceTagsByLabels(db, resourceId, [tag.label, "KeepMe"]);
		await deleteTag(db, tag.id);
		const remaining = await listResourceTags(db, resourceId);
		expect(remaining.some((t) => t.id === tag.id)).toBe(false);
		expect(remaining.some((t) => t.slug === "keepme")).toBe(true);
		expect(await getTagById(db, tag.id)).toBeNull();
	});

	test("fusionar o borrar con reasignación lleva la palabra clave a las colecciones (#623)", async () => {
		const keyword = async (label: string) => {
			const outcome = await createCatalogKeyword(db, {
				label,
				createdBy: userId,
			});
			if (outcome.status === "invalid") throw new Error("Sin palabra clave");
			return outcome.keyword;
		};
		const [source, target, other] = await Promise.all([
			keyword("Geometría 623"),
			keyword("Geometría plana 623"),
			keyword("Trigonometría 623"),
		]);
		const merged = await createCollection(db, {
			title: "Colección fusionada",
			description: "desc",
			curatorId: userId,
		});
		const both = await createCollection(db, {
			title: "Colección con las dos",
			description: "desc",
			curatorId: userId,
		});
		await updateCollection(db, merged.id, { keywordIds: [source.id] });
		await updateCollection(db, both.id, {
			keywordIds: [source.id, target.id],
		});
		const keywordIds = async (id: string) =>
			(await getCollectionById(db, id))?.catalogKeywords.map(({ id }) => id);

		await mergeTags(db, source.id, target.id);
		expect(await keywordIds(merged.id)).toEqual([target.id]);
		expect(await keywordIds(both.id)).toEqual([target.id]);

		await deleteTag(db, target.id, { reassignToId: other.id });
		expect(await keywordIds(merged.id)).toEqual([other.id]);
	});

	test.each([
		["fusionar", "BEFORE INSERT ON collection_keywords"],
		["borrar con reasignación", "BEFORE DELETE ON tags"],
	])(
		"revierte todos los cambios si falla al %s (#623)",
		async (operation, triggerOn) => {
			const source = await createCatalogKeyword(db, {
				label: "Origen de la reasignación",
				createdBy: userId,
			});
			const target = await createCatalogKeyword(db, {
				label: "Destino de la reasignación",
				createdBy: userId,
			});
			if (source.status === "invalid" || target.status === "invalid") {
				throw new Error("No se pudieron crear las palabras clave");
			}
			const sourceId = source.keyword.id;
			const targetId = target.keyword.id;
			const collection = await createCollection(db, {
				title: "Colección con reasignación fallida",
				description: "desc",
				curatorId: userId,
			});
			await setResourceCatalogKeywords(db, otherResourceId, [sourceId]);
			await updateCollection(db, collection.id, { keywordIds: [sourceId] });

			await client.exec(`
			CREATE FUNCTION fail_tag_reassignment() RETURNS trigger
			LANGUAGE plpgsql AS $$
			BEGIN
				RAISE EXCEPTION 'Fallo de reasignación simulado';
			END;
			$$;
			CREATE TRIGGER fail_tag_reassignment ${triggerOn}
			FOR EACH ROW EXECUTE FUNCTION fail_tag_reassignment();
		`);

			const result =
				operation === "fusionar"
					? mergeTags(db, sourceId, targetId)
					: deleteTag(db, sourceId, { reassignToId: targetId });
			await expect(result).rejects.toThrow();
			expect(
				(await listResourceTags(db, otherResourceId)).map(({ id }) => id),
			).toEqual([sourceId]);
			expect(
				(await getCollectionById(db, collection.id))?.catalogKeywords.map(
					({ id }) => id,
				),
			).toEqual([sourceId]);
			expect(await getTagById(db, sourceId)).toMatchObject({
				canonicalTagId: null,
				usageCount: 1,
			});
			expect(await getTagById(db, targetId)).toMatchObject({ usageCount: 0 });
		},
	);

	test("listTags cuenta las colecciones que usan cada palabra clave (#623)", async () => {
		const outcome = await createCatalogKeyword(db, {
			label: "Solo colecciones 623",
			createdBy: userId,
		});
		if (outcome.status === "invalid") throw new Error("Sin palabra clave");
		const collection = await createCollection(db, {
			title: "Colección con palabra clave propia",
			description: "desc",
			curatorId: userId,
		});
		await updateCollection(db, collection.id, {
			keywordIds: [outcome.keyword.id],
		});

		const { data } = await listTags(db, {
			search: "Solo colecciones 623",
			withCollectionCount: true,
		});
		expect(data).toHaveLength(1);
		expect(data[0]?.usageCount).toBe(0);
		expect(data[0]?.collectionCount).toBe(1);
	});

	test("mergeTags with missing source throws TagNotFoundError", async () => {
		const target = await ensureTag(db, "Existente");
		await expect(
			mergeTags(db, "00000000-0000-0000-0000-000000000000", target.id),
		).rejects.toBeInstanceOf(TagNotFoundError);
	});

	test("listResources filters by tagSlug (#310)", async () => {
		const tagged = await createResource(db, {
			title: `Tagged for filter ${crypto.randomUUID()}`,
			description: "desc",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			createdBy: userId,
		});
		const other = await createResource(db, {
			title: `Other for filter ${crypto.randomUUID()}`,
			description: "desc",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			createdBy: userId,
		});
		await setResourceTagsByLabels(db, tagged.id, ["FacetaTest"]);
		await setResourceTagsByLabels(db, other.id, ["OtroTag"]);

		const page = await listResources(db, {
			tagSlug: "facetatest",
			limit: 50,
			offset: 0,
		});
		const ids = page.data.map((r) => r.id);
		expect(ids).toContain(tagged.id);
		expect(ids).not.toContain(other.id);
		expect(page.total).toBeGreaterThanOrEqual(1);
	});

	const MISSING = "00000000-0000-0000-0000-000000000000";

	async function slugsOf(id: string) {
		return (await listResourceTags(db, id)).map((tag) => tag.slug).sort();
	}

	test("una etiqueta en blanco no se crea ni sirve para renombrar", async () => {
		await expect(ensureTag(db, "   ")).rejects.toThrow("required");
		const tag = await ensureTag(db, "Historia");
		// La API responde 400 si el mensaje dice «required».
		await expect(updateTag(db, tag.id, { label: "  " })).rejects.toThrow(
			"required",
		);
		expect((await getTagById(db, tag.id))?.label).toBe(tag.label);
	});

	test("listTags incluye los sinónimos solo si se piden", async () => {
		const canonical = await ensureTag(db, "Sinónimos canónica");
		const synonym = await ensureTag(db, "Sinónimos alternativa");
		await mergeTags(db, synonym.id, canonical.id);

		const ids = async (canonicalOnly?: boolean) =>
			(await listTags(db, { search: "sinonimos", canonicalOnly })).data
				.map(({ id }) => id)
				.sort();
		expect(await ids()).toEqual([canonical.id]);
		expect(await ids(true)).toEqual([canonical.id]);
		expect(await ids(false)).toEqual([canonical.id, synonym.id].sort());
	});

	test("suggestTags recorta espacios, respeta el límite y sin texto ofrece las más usadas", async () => {
		await setResourceTagsByLabels(db, resourceId, ["Trasgo uno", "Trasgo dos"]);
		await setResourceTagsByLabels(db, otherResourceId, ["Trasgo uno"]);
		await ensureTag(db, "Trasgo sin uso");

		expect(await suggestTags(db, "  trasgo  ")).toHaveLength(3);
		expect(await suggestTags(db, "trasgo", 1)).toHaveLength(1);
		expect((await suggestTags(db, "   ", 1)).map(({ slug }) => slug)).toEqual([
			"trasgo-uno",
		]);
	});

	test("suggestTags no propone sinónimos", async () => {
		const canonical = await ensureTag(db, "Trasgo asturiano");
		const synonym = await ensureTag(db, "Trasgo de Asturias");
		await mergeTags(db, synonym.id, canonical.id);
		expect((await suggestTags(db, "trasgo")).map(({ id }) => id)).toEqual([
			canonical.id,
		]);
	});

	test("quitar una etiqueta de un recurso baja su recuento de uso", async () => {
		await setResourceTagsByLabels(db, resourceId, ["Compartida"]);
		await setResourceTagsByLabels(db, otherResourceId, ["Compartida"]);
		const { id } = await ensureTag(db, "Compartida");
		expect((await getTagById(db, id))?.usageCount).toBe(2);
		await setResourceTagsByLabels(db, resourceId, []);
		expect((await getTagById(db, id))?.usageCount).toBe(1);
	});

	test("migrateKeywordsToTags cuenta lo creado y la segunda pasada no crea nada", async () => {
		// Al crear el recurso ya se etiqueta: se quita para partir de cero.
		await client.exec("DELETE FROM resource_tags; DELETE FROM tags;");
		await setResourceTagsByLabels(db, otherResourceId, ["Previa"]);

		// Solo el recurso A tiene palabras clave: «mates, física».
		expect(await migrateKeywordsToTags(db)).toEqual({
			resourcesProcessed: 1,
			tagsCreated: 2,
			linksCreated: 2,
		});
		expect(await slugsOf(resourceId)).toEqual(["fisica", "mates"]);
		expect(await slugsOf(otherResourceId)).toEqual(["previa"]);
		expect(await migrateKeywordsToTags(db)).toEqual({
			resourcesProcessed: 1,
			tagsCreated: 0,
			linksCreated: 0,
		});
	});

	describe("updateTag", () => {
		test("cambia la etiqueta y su slug, y no toca la descripción", async () => {
			const tag = await ensureTag(db, "Quimica");
			await updateTag(db, tag.id, { description: "Ciencia de la materia" });
			const renamed = await updateTag(db, tag.id, { label: "Física nuclear" });
			expect(renamed).toMatchObject({
				id: tag.id,
				slug: "fisica-nuclear",
				description: "Ciencia de la materia",
			});
			expect(renamed.updatedAt.getTime()).toBeGreaterThanOrEqual(
				tag.updatedAt.getTime(),
			);
		});

		test("cambiar solo la descripción conserva la etiqueta, y se puede vaciar", async () => {
			const tag = await ensureTag(db, "Quimica");
			const described = await updateTag(db, tag.id, { description: "Texto" });
			expect(described).toMatchObject({
				slug: tag.slug,
				label: tag.label,
				description: "Texto",
			});
			expect(
				(await updateTag(db, tag.id, { description: null })).description,
			).toBeNull();
		});

		test("corregir la tilde conserva el slug; uno ocupado recibe sufijo", async () => {
			const tag = await ensureTag(db, "Quimica");
			expect((await updateTag(db, tag.id, { label: "Química" })).slug).toBe(
				"quimica",
			);
			const other = await ensureTag(db, "Otra");
			expect((await updateTag(db, other.id, { label: "Química" })).slug).toBe(
				"quimica-1",
			);
		});
	});

	describe("mergeTags", () => {
		test("no cuenta como reasignado el recurso que ya tenía el destino", async () => {
			await setResourceTagsByLabels(db, resourceId, ["Origen", "Destino"]);
			await setResourceTagsByLabels(db, otherResourceId, ["Origen"]);
			const source = await ensureTag(db, "Origen");
			const target = await ensureTag(db, "Destino");

			const result = await mergeTags(db, source.id, target.id);
			expect(result.reassigned).toBe(1);
			expect(result.target.usageCount).toBe(2);
			expect(await slugsOf(resourceId)).toEqual(["destino"]);
			expect(await slugsOf(otherResourceId)).toEqual(["destino"]);
		});

		test("los sinónimos del origen pasan a apuntar al destino", async () => {
			const [old, source, target] = [
				await ensureTag(db, "Antigua"),
				await ensureTag(db, "Origen"),
				await ensureTag(db, "Destino"),
			];
			await mergeTags(db, old.id, source.id);
			await mergeTags(db, source.id, target.id);
			expect((await getTagById(db, old.id))?.canonicalTagId).toBe(target.id);
		});

		test("rechaza un sinónimo como destino sin mover nada", async () => {
			const canonical = await ensureTag(db, "Canónica");
			const synonym = await ensureTag(db, "Sinónimo");
			await mergeTags(db, synonym.id, canonical.id);
			await setResourceTagsByLabels(db, resourceId, ["Origen"]);
			const source = await ensureTag(db, "Origen");

			// La API enseña este mensaje tal cual con un 400.
			await expect(mergeTags(db, source.id, synonym.id)).rejects.toThrow(
				new TagMergeError(
					"Target tag is itself a synonym; merge into canonical",
				),
			);
			expect(await slugsOf(resourceId)).toEqual(["origen"]);
		});

		test("rechaza mezclar una etiqueta libre con una palabra clave del catálogo (ADR-0042)", async () => {
			const outcome = await createCatalogKeyword(db, {
				label: "Del catálogo",
				createdBy: userId,
			});
			if (outcome.status === "invalid") throw new Error("Sin palabra clave");
			const free = await ensureTag(db, "Libre");
			await expect(
				mergeTags(db, free.id, outcome.keyword.id),
			).rejects.toBeInstanceOf(TagMergeError);
			expect((await getTagById(db, free.id))?.canonicalTagId).toBeNull();
		});
	});

	test("las operaciones sobre una etiqueta que no existe lo dicen, con su identificador", async () => {
		const tag = await ensureTag(db, "Existente");
		for (const operation of [
			() => mergeTags(db, tag.id, MISSING),
			() => deleteTag(db, MISSING),
			() => updateTag(db, MISSING, { description: "x" }),
			() => listSimilarTagsFor(db, MISSING),
			() => listResourceIdsByTagSlug(db, MISSING),
		]) {
			const error = await operation().then(
				() => null,
				(reason: unknown) => reason,
			);
			expect(error).toBeInstanceOf(TagNotFoundError);
			expect((error as Error).message).toContain(MISSING);
		}
	});

	test("listResourceIdsByTagSlug reúne la canónica y sus sinónimos, sin repetir recursos", async () => {
		await setResourceTagsByLabels(db, resourceId, ["Canónica"]);
		const canonical = await ensureTag(db, "Canónica");
		const synonym = await ensureTag(db, "Sinónimo");
		await mergeTags(db, synonym.id, canonical.id);
		// Enlaces antiguos que se quedaron en el sinónimo.
		await db.insert(schema.resourceTags).values(
			[resourceId, otherResourceId].map((id) => ({
				resourceId: id,
				tagId: synonym.id,
				createdAt: new Date(),
			})),
		);
		await ensureTag(db, "Ajena");

		for (const slug of ["canonica", "sinonimo"]) {
			const found = await listResourceIdsByTagSlug(db, slug);
			expect(found.tag.id).toBe(canonical.id);
			expect(found.resourceIds.sort()).toEqual(
				[resourceId, otherResourceId].sort(),
			);
		}
		expect((await listResourceIdsByTagSlug(db, "ajena")).resourceIds).toEqual(
			[],
		);
	});
});
