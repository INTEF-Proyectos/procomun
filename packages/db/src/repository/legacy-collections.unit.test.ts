import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import {
	type MappedLegacyItinerary,
	mapLegacyItinerary,
} from "../legacy-import/itinerary.ts";
import {
	ensureLegacyImportSystemUser,
	LEGACY_IMPORT_SYSTEM_USER_ID,
} from "../legacy-import/system-user.ts";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import { getCollectionById, updateCollection } from "./collections.ts";
import { listKnowledgeAreas } from "./knowledge-areas.ts";
import { importLegacyCollection } from "./legacy-collections.ts";
import type { DrizzleDB } from "./shared.ts";

describe("importación de itinerarios como colecciones (#432)", () => {
	let pglite: PGlite;
	let db: DrizzleDB;

	// Una sola base para el fichero (createTables tarda varios segundos) que se
	// vacía antes de cada test.
	beforeAll(async () => {
		pglite = new PGlite();
		await createTables(pglite);
		db = drizzle(pglite, { schema });
	}, 60_000);

	afterAll(async () => {
		await pglite.close();
	});

	beforeEach(async () => {
		await pglite.exec(`
			DELETE FROM collection_resources;
			DELETE FROM collections;
			DELETE FROM resources;
			DELETE FROM "user";
		`);
		await ensureLegacyImportSystemUser(db);
	});

	async function addUser(
		id: string,
		email: string,
		extra: Partial<typeof schema.user.$inferInsert> = {},
	) {
		await db.insert(schema.user).values({
			id,
			email,
			name: id,
			role: "editor",
			emailVerified: true,
			...extra,
		});
	}

	async function addResource(externalId: string, deleted = false) {
		const id = `res-${externalId}`;
		await db.insert(schema.resources).values({
			id,
			slug: id,
			title: externalId,
			description: "d",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			editorialStatus: "published",
			importSource: "legacy-procomun",
			externalId,
			deletedAt: deleted ? new Date() : null,
		});
		return id;
	}

	function itinerary(
		overrides: Record<string, unknown> = {},
	): MappedLegacyItinerary {
		const mapped = mapLegacyItinerary({
			id: "it-1",
			titleStr: "Itinerario de prueba",
			descriptionStr: "Descripción",
			published: 1,
			publicationDate: "2025-04-13T12:02:58.000Z",
			publicatorEmailStr: "autora@ejemplo.test",
			itineraryContent: { es_a: "A", es_b: "B" },
			interestContent: { art_c: "C" },
			...overrides,
		}).mapped;
		if (!mapped) throw new Error("mapeo bloqueado");
		return mapped;
	}

	async function collectionRows() {
		return db.select().from(schema.collections);
	}

	async function linkedResources(collectionId: string) {
		return db
			.select({
				resourceId: schema.collectionResources.resourceId,
				position: schema.collectionResources.position,
			})
			.from(schema.collectionResources)
			.where(eq(schema.collectionResources.collectionId, collectionId))
			.orderBy(asc(schema.collectionResources.position));
	}

	test("crea la colección del autor con los recursos importados, en orden, y omite los que faltan", async () => {
		await addUser("u-1", "autora@ejemplo.test");
		const a = await addResource("es_a");
		const c = await addResource("art_c");

		const result = await importLegacyCollection(
			db,
			{ itinerary: itinerary(), ownerId: "u-1" },
			{ dryRun: false },
		);

		expect(result.outcome).toBe("created");
		expect(result.owner).toBe("owner");
		expect(result.missingResources).toEqual([
			{ externalId: "es_b", kind: "ode", reason: "not_imported" },
		]);
		const [row] = await collectionRows();
		expect(row).toMatchObject({
			id: result.collectionId,
			title: "Itinerario de prueba",
			description: "Descripción",
			editorialStatus: "published",
			// #613: los itinerarios del Procomún antiguo eran públicos.
			visibility: "public",
			curatorId: "u-1",
			isOrdered: true,
			importSource: "legacy-procomun",
			externalId: "it-1",
		});
		expect(row?.publishedAt?.toISOString()).toBe("2025-04-13T12:02:58.000Z");
		expect(row?.slug).toMatch(/^itinerario-de-prueba-[0-9a-f]{8}$/);
		expect(await linkedResources(row?.id ?? "")).toEqual([
			{ resourceId: a, position: 0 },
			{ resourceId: c, position: 1 },
		]);
	});

	test("sin cuenta queda en borrador a nombre del usuario de sistema", async () => {
		const result = await importLegacyCollection(
			db,
			{ itinerary: itinerary(), ownerId: null },
			{ dryRun: false },
		);

		expect(result.owner).toBe("system");
		const [row] = await collectionRows();
		expect(row?.curatorId).toBe(LEGACY_IMPORT_SYSTEM_USER_ID);
		expect(row?.editorialStatus).toBe("draft");
		expect(row?.visibility).toBe("public");
	});

	test("un recurso dado de baja se omite como borrado", async () => {
		await addResource("es_a", true);
		const result = await importLegacyCollection(
			db,
			{ itinerary: itinerary({ interestContent: {} }), ownerId: null },
			{ dryRun: false },
		);
		expect(result.missingResources).toEqual([
			{ externalId: "es_a", kind: "ode", reason: "deleted" },
			{ externalId: "es_b", kind: "ode", reason: "not_imported" },
		]);
	});

	test("en seco no escribe nada", async () => {
		await addUser("u-1", "autora@ejemplo.test");
		const result = await importLegacyCollection(
			db,
			{ itinerary: itinerary(), ownerId: "u-1" },
			{ dryRun: true },
		);
		expect(result.outcome).toBe("would_create");
		expect(result.collectionId).toBeNull();
		expect(await collectionRows()).toHaveLength(0);
	});

	test("reimportar no duplica, actualiza el contenido y los recursos y conserva el slug", async () => {
		await addUser("u-1", "autora@ejemplo.test");
		await addResource("es_a");
		const first = await importLegacyCollection(
			db,
			{ itinerary: itinerary(), ownerId: "u-1" },
			{ dryRun: false },
		);
		const [before] = await collectionRows();

		const again = await importLegacyCollection(
			db,
			{ itinerary: itinerary(), ownerId: "u-1" },
			{ dryRun: false },
		);
		expect(again.outcome).toBe("unchanged");
		expect(again.collectionId).toBe(first.collectionId);

		// Más tarde llega el ODE que faltaba y cambia el título en origen.
		const b = await addResource("es_b");
		const updated = await importLegacyCollection(
			db,
			{
				itinerary: itinerary({ titleStr: "Título nuevo" }),
				ownerId: "u-1",
			},
			{ dryRun: false },
		);
		expect(updated.outcome).toBe("updated");
		const rows = await collectionRows();
		expect(rows).toHaveLength(1);
		expect(rows[0]?.title).toBe("Título nuevo");
		expect(rows[0]?.slug).toBe(before?.slug ?? "");
		expect(
			(await linkedResources(rows[0]?.id ?? "")).map((r) => r.resourceId),
		).toEqual(["res-es_a", b]);
	});

	test("no cambia un propietario reasignado a mano ni el estado editorial", async () => {
		await addUser("u-1", "autora@ejemplo.test");
		await addUser("u-otra", "otra@ejemplo.test", { role: "curator" });
		const first = await importLegacyCollection(
			db,
			{ itinerary: itinerary(), ownerId: "u-1" },
			{ dryRun: false },
		);
		await db
			.update(schema.collections)
			.set({ curatorId: "u-otra", editorialStatus: "archived" })
			.where(eq(schema.collections.id, first.collectionId ?? ""));

		const again = await importLegacyCollection(
			db,
			{ itinerary: itinerary(), ownerId: "u-1" },
			{ dryRun: false },
		);
		expect(again.owner).toBe("kept_owner");
		const [row] = await collectionRows();
		expect(row?.curatorId).toBe("u-otra");
		expect(row?.editorialStatus).toBe("archived");
	});

	test("si la cuenta aparece después, pasa a su nombre con el estado de origen", async () => {
		await importLegacyCollection(
			db,
			{ itinerary: itinerary(), ownerId: null },
			{ dryRun: false },
		);
		await addUser("u-1", "autora@ejemplo.test");

		const dry = await importLegacyCollection(
			db,
			{ itinerary: itinerary(), ownerId: "u-1" },
			{ dryRun: true },
		);
		expect(dry.outcome).toBe("would_update");
		expect(dry.owner).toBe("linked");
		expect((await collectionRows())[0]?.curatorId).toBe(
			LEGACY_IMPORT_SYSTEM_USER_ID,
		);

		const linked = await importLegacyCollection(
			db,
			{ itinerary: itinerary(), ownerId: "u-1" },
			{ dryRun: false },
		);
		expect(linked.outcome).toBe("updated");
		expect(linked.owner).toBe("linked");
		const [row] = await collectionRows();
		expect(row?.curatorId).toBe("u-1");
		expect(row?.editorialStatus).toBe("published");
	});

	test.each([
		["la descripción", { descriptionStr: "Descripción corregida" }],
		["la fecha", { publicationDate: "2025-05-01T00:00:00.000Z" }],
		["la fecha, que desaparece,", { publicationDate: null }],
	])(
		"si en origen solo cambia %s, también se actualiza",
		async (_field, change) => {
			const run = (overrides = {}) =>
				importLegacyCollection(
					db,
					{ itinerary: itinerary(overrides), ownerId: null },
					{ dryRun: false },
				);
			await run();
			expect((await run(change)).outcome).toBe("updated");
			const expected = itinerary(change);
			expect((await collectionRows())[0]).toMatchObject({
				title: expected.title,
				description: expected.description,
				publishedAt: expected.publishedAt,
			});
			expect((await run(change)).outcome).toBe("unchanged");
		},
	);

	test("si en origen solo cambia el orden de los recursos, se reordenan", async () => {
		const a = await addResource("es_a");
		const b = await addResource("es_b");
		const run = (itineraryContent: Record<string, string>) =>
			importLegacyCollection(
				db,
				{
					itinerary: itinerary({ itineraryContent, interestContent: {} }),
					ownerId: null,
				},
				{ dryRun: false },
			);
		const first = await run({ es_a: "A", es_b: "B" });
		expect((await run({ es_b: "B", es_a: "A" })).outcome).toBe("updated");
		expect(await linkedResources(first.collectionId ?? "")).toEqual([
			{ resourceId: b, position: 0 },
			{ resourceId: a, position: 1 },
		]);
	});

	test("al reimportar dice de quién es la colección", async () => {
		await addUser("u-1", "autora@ejemplo.test");
		const run = (id: string, ownerId: string | null) =>
			importLegacyCollection(
				db,
				{ itinerary: itinerary({ id }), ownerId },
				{ dryRun: false },
			);
		await run("it-sin-cuenta", null);
		expect((await run("it-sin-cuenta", null)).owner).toBe("system");
		await run("it-con-cuenta", "u-1");
		expect((await run("it-con-cuenta", "u-1")).owner).toBe("owner");
	});

	test("al aparecer la cuenta no se republica lo que un editor archivó", async () => {
		const first = await importLegacyCollection(
			db,
			{ itinerary: itinerary(), ownerId: null },
			{ dryRun: false },
		);
		await db
			.update(schema.collections)
			.set({ editorialStatus: "archived" })
			.where(eq(schema.collections.id, first.collectionId ?? ""));
		await addUser("u-1", "autora@ejemplo.test");

		const linked = await importLegacyCollection(
			db,
			{ itinerary: itinerary(), ownerId: "u-1" },
			{ dryRun: false },
		);
		expect(linked.owner).toBe("linked");
		expect((await collectionRows())[0]).toMatchObject({
			curatorId: "u-1",
			editorialStatus: "archived",
		});
	});

	describe("metadatos que no se pueden importar tal cual", () => {
		// Catálogo propio: tres áreas y cinco palabras clave es el máximo.
		const ids = (prefix: string, n: number) =>
			Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);
		const metadataCatalog = {
			areas: new Map(ids("area", 4).map((id) => [id, id])),
			keywords: new Map([
				...ids("clave", 6).map((id): [string, string[]] => [id, [id]]),
				["repetida", ["clave1", "clave2"]],
			]),
		};
		const issuesOf = async (metadata: Record<string, string[]>) =>
			(
				await importLegacyCollection(
					db,
					{ itinerary: itinerary(metadata), ownerId: null },
					{ dryRun: true, metadataCatalog },
				)
			).metadataIssues;

		test("hasta el máximo de áreas y palabras clave no hay aviso; con una más, sí", async () => {
			expect(
				await issuesOf({
					knowledgeArea: ids("area", 3),
					labelsStr: ids("clave", 5),
				}),
			).toBeUndefined();
			expect(
				await issuesOf({
					knowledgeArea: ids("area", 4),
					labelsStr: ids("clave", 6),
				}),
			).toEqual({
				knowledgeArea: { overLimit: true },
				labelsStr: { overLimit: true },
			});
		});

		test("avisa de las etiquetas ambiguas y de las etapas que no reconoce", async () => {
			expect(
				await issuesOf({
					labelsStr: ["repetida", "clave3"],
					learningContext: ["Etapa inventada"],
				}),
			).toEqual({
				labelsStr: { ambiguous: 1 },
				learningContext: { unmatched: 1 },
			});
		});

		test("si no caben con las que ya tiene, no añade ninguna y lo reintenta al hacer sitio (#628)", async () => {
			const areas = await listKnowledgeAreas(db);
			const [a, b, c, d] = areas;
			if (!a || !b || !c || !d) throw new Error("Faltan áreas en el catálogo");
			const first = await importLegacyCollection(
				db,
				{ itinerary: itinerary(), ownerId: null },
				{ dryRun: false },
			);
			const id = first.collectionId ?? "";
			const areaIds = async () =>
				(await getCollectionById(db, id))?.knowledgeAreas
					.map((area) => area.id)
					.sort();
			const reimport = () =>
				importLegacyCollection(
					db,
					{
						itinerary: itinerary({ knowledgeArea: [c.label, d.label] }),
						ownerId: null,
					},
					{ dryRun: false },
				);

			await updateCollection(db, id, { knowledgeAreaIds: [a.id, b.id] });
			expect((await reimport()).metadataIssues).toEqual({
				knowledgeArea: { overLimit: true },
			});
			expect(await areaIds()).toEqual([a.id, b.id].sort());

			await updateCollection(db, id, { knowledgeAreaIds: [a.id] });
			const retried = await reimport();
			expect(retried.outcome).toBe("updated");
			expect(retried.metadataIssues).toBeUndefined();
			expect(await areaIds()).toEqual([a.id, c.id, d.id].sort());
		});
	});

	describe("visitas del Procomún antiguo (#574)", () => {
		async function views() {
			const [row] = await collectionRows();
			return {
				viewCount: row?.viewCount,
				legacyViewCount: row?.legacyViewCount,
			};
		}

		test("la colección nueva guarda las visitas de origen aparte de las contadas", async () => {
			await importLegacyCollection(
				db,
				{ itinerary: itinerary({ visits: 2186 }), ownerId: null },
				{ dryRun: false },
			);
			expect(await views()).toEqual({ viewCount: 0, legacyViewCount: 2186 });
		});

		test("reimportar no duplica ni pisa las visitas contadas después", async () => {
			const first = await importLegacyCollection(
				db,
				{ itinerary: itinerary({ visits: 2186 }), ownerId: null },
				{ dryRun: false },
			);
			await pglite.exec("UPDATE collections SET view_count = 5");
			const [before] = await collectionRows();

			const again = await importLegacyCollection(
				db,
				{ itinerary: itinerary({ visits: 2186 }), ownerId: null },
				{ dryRun: false },
			);
			expect(again.outcome).toBe("unchanged");
			expect(await views()).toEqual({ viewCount: 5, legacyViewCount: 2186 });

			// El origen se exporta de nuevo con más visitas: se actualiza el valor
			// de origen y las contadas aquí siguen igual.
			const updated = await importLegacyCollection(
				db,
				{ itinerary: itinerary({ visits: 2200 }), ownerId: null },
				{ dryRun: false },
			);
			expect(updated).toMatchObject({
				outcome: "updated",
				collectionId: first.collectionId,
			});
			expect(await views()).toEqual({ viewCount: 5, legacyViewCount: 2200 });
			const [after] = await collectionRows();
			// Las visitas no son una edición del contenido.
			expect(after?.updatedAt).toEqual(before?.updatedAt ?? new Date(0));
		});

		test("en seco un cambio de visitas sale como actualización sin escribirlo", async () => {
			await importLegacyCollection(
				db,
				{ itinerary: itinerary({ visits: 10 }), ownerId: null },
				{ dryRun: false },
			);
			const result = await importLegacyCollection(
				db,
				{ itinerary: itinerary({ visits: 20 }), ownerId: null },
				{ dryRun: true },
			);
			expect(result.outcome).toBe("would_update");
			expect(await views()).toEqual({ viewCount: 0, legacyViewCount: 10 });
		});

		test("un JSON sin visitas no borra las que ya se importaron", async () => {
			await importLegacyCollection(
				db,
				{ itinerary: itinerary({ visits: 2186 }), ownerId: null },
				{ dryRun: false },
			);
			const again = await importLegacyCollection(
				db,
				{ itinerary: itinerary(), ownerId: null },
				{ dryRun: false },
			);
			expect(again.outcome).toBe("unchanged");
			expect(await views()).toEqual({ viewCount: 0, legacyViewCount: 2186 });
		});
	});
});
