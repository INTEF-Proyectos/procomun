import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import {
	KNOWLEDGE_AREA_MESSAGES,
	KNOWLEDGE_AREA_SEED,
} from "../knowledge-areas.ts";
import * as repo from "../repository.ts";
import {
	createResource,
	ensureUser,
	getResourceById,
	listResources,
	updateResource,
} from "../repository.ts";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import {
	createCatalogKeyword,
	listResourceCatalogKeywords,
	searchCatalogKeywords,
	setResourceCatalogKeywords,
} from "./keyword-catalog.ts";
import {
	createKnowledgeArea,
	crossKeywordCatalogWithAreas,
	listKnowledgeAreas,
	listResourceKnowledgeAreas,
	listResourceProfessionalFamilies,
	retireCatalogKeywords,
	setResourceKnowledgeAreas,
	setResourceProfessionalFamilies,
	updateKnowledgeArea,
} from "./knowledge-areas.ts";
import type { DrizzleDB } from "./shared.ts";

describe("repositorio de áreas de conocimiento (#448)", () => {
	let client: PGlite;
	let db: DrizzleDB;
	let userId: string;

	async function newResource(extra: Record<string, unknown> = {}) {
		const { id } = await createResource(db, {
			title: `Recurso ${crypto.randomUUID()}`,
			description: "desc",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			createdBy: userId,
			...extra,
		});
		return id;
	}

	beforeEach(async () => {
		client = new PGlite();
		await createTables(client);
		db = drizzle(client, { schema }) as unknown as DrizzleDB;
		userId = crypto.randomUUID();
		await ensureUser(db, {
			id: userId,
			email: `${userId}@areas.test`,
			name: "Curator",
			role: "curator",
		});
	});

	test("curación legacy conserva el origen, separa vacíos y respeta las revisiones", async () => {
		const id = await newResource({
			subjects: ["Ciencias Biológicas", "Lengua", "Quimica"],
		});
		const empty = await newResource();
		await db.update(schema.resources).set({ importSource: "legacy-procomun" });
		expect(await repo.migrateLegacyAreas(db, false)).toMatchObject({
			processed: 2,
			missing: 1,
			pending: 2,
			mapped: 2,
		});
		expect(await listResourceKnowledgeAreas(db, id)).toEqual([]);
		await repo.migrateLegacyAreas(db, true);
		const rows = await repo.pendingLegacyAreas(db, "", 0);
		expect(rows.find((r) => r.resourceId === empty)?.reason).toBe(
			"Sin dato de origen",
		);
		expect(rows.find((r) => r.resourceId === id)?.source).toContain("Lengua");
		expect((await listResourceKnowledgeAreas(db, id)).map((a) => a.id)).toEqual(
			["biologia", "quimica"],
		);
		await repo.reviewLegacyAreas(db, id, {
			reviewer: userId,
			areas: ["ingles"],
			expectedAreas: ["biologia", "quimica"],
			expectedReviewedAt: null,
			reason: null,
		});
		await repo.reviewLegacyAreas(db, empty, {
			reviewer: userId,
			areas: [],
			expectedAreas: [],
			expectedReviewedAt: null,
			reason: "Falta contexto",
		});
		await repo.migrateLegacyAreas(db, true);
		expect((await listResourceKnowledgeAreas(db, id)).map((a) => a.id)).toEqual(
			["ingles"],
		);
		expect(await repo.pendingLegacyAreas(db, "Falta", 0)).toHaveLength(1);
		const [review] = await db
			.select()
			.from(schema.legacyAreaReviews)
			.where(eq(schema.legacyAreaReviews.resourceId, id));
		expect(review).toMatchObject({
			reviewer: userId,
			areaIds: ["ingles"],
			reason: null,
		});
		expect(review?.reviewedAt).toBeInstanceOf(Date);
		expect(
			await db
				.select()
				.from(schema.resourceSubjects)
				.where(eq(schema.resourceSubjects.resourceId, id)),
		).toHaveLength(3);
	});

	test("dos sesiones de curator: un guardado desactualizado da conflicto y no pisa la revisión (#755)", async () => {
		const id = await newResource({
			subjects: ["Química", "Materia sin equivalencia"],
		});
		await db
			.update(schema.resources)
			.set({ importSource: "legacy-procomun" })
			.where(eq(schema.resources.id, id));
		await repo.migrateLegacyAreas(db, true);

		// La migración asigna Química y deja pendiente la materia sin equivalencia.
		expect((await listResourceKnowledgeAreas(db, id)).map((a) => a.id)).toEqual(
			["quimica"],
		);
		const opened = (await repo.pendingLegacyAreas(db, "", 0)).find(
			(row) => row.resourceId === id,
		);
		expect(opened?.source).toContain("Materia sin equivalencia");
		expect(opened?.areaIds).toEqual(["quimica"]);
		expect(opened?.reviewedAt).toBeNull();

		// La segunda sesión guarda Inglés y deja el recurso pendiente.
		await repo.reviewLegacyAreas(db, id, {
			reviewer: userId,
			areas: ["ingles"],
			expectedAreas: ["quimica"],
			expectedReviewedAt: null,
			reason: "Pendiente",
		});
		const stored = async () =>
			(
				await db
					.select()
					.from(schema.legacyAreaReviews)
					.where(eq(schema.legacyAreaReviews.resourceId, id))
			)[0];
		const afterSecond = await stored();
		expect(afterSecond).toMatchObject({
			areaIds: ["ingles"],
			reason: "Pendiente",
		});

		// La primera, con la base que abrió, no puede cerrar ni dejar otro motivo.
		for (const input of [
			{ reason: null },
			{ reason: "Solo motivo" },
			{ areas: ["quimica"], reason: "Pendiente" },
		]) {
			await expect(
				repo.reviewLegacyAreas(db, id, {
					reviewer: userId,
					expectedAreas: ["quimica"],
					expectedReviewedAt: null,
					...input,
				}),
			).rejects.toMatchObject({
				status: 409,
				areas: ["ingles"],
				reason: "Pendiente",
			});
		}
		expect(await stored()).toEqual(afterSecond);
		expect((await listResourceKnowledgeAreas(db, id)).map((a) => a.id)).toEqual(
			["ingles"],
		);

		// Sin base tampoco se guarda: el servidor no puede saber si es vigente.
		await expect(
			repo.reviewLegacyAreas(db, id, {
				reviewer: userId,
				areas: ["quimica"],
				reason: "Pendiente",
			}),
		).rejects.toMatchObject({ status: 400 });

		// Con la base recargada el cambio se aplica.
		const reloaded = (await repo.pendingLegacyAreas(db, "", 0)).find(
			(row) => row.resourceId === id,
		);
		await repo.reviewLegacyAreas(db, id, {
			reviewer: userId,
			areas: ["matematicas"],
			expectedAreas: reloaded?.areaIds,
			expectedReviewedAt: reloaded?.reviewedAt?.toISOString() ?? null,
			reason: "Pendiente",
		});
		expect((await listResourceKnowledgeAreas(db, id)).map((a) => a.id)).toEqual(
			["matematicas"],
		);
	});

	test("la cola no deja sin áreas un recurso publicado o en revisión (#755)", async () => {
		const id = await newResource();
		await db
			.update(schema.resources)
			.set({ importSource: "legacy-procomun", editorialStatus: "published" })
			.where(eq(schema.resources.id, id));
		await setResourceKnowledgeAreas(db, id, ["quimica"]);
		await db.insert(schema.legacyAreaReviews).values({
			resourceId: id,
			source: ["Química"],
			areaIds: ["quimica"],
			reason: "Revisar: Química",
		});
		const [before] = await db
			.select()
			.from(schema.legacyAreaReviews)
			.where(eq(schema.legacyAreaReviews.resourceId, id));
		await expect(
			repo.reviewLegacyAreas(db, id, {
				reviewer: userId,
				areas: [],
				expectedAreas: ["quimica"],
				expectedReviewedAt: null,
				reason: "Sin área equivalente",
			}),
		).rejects.toMatchObject({
			status: 400,
			message: KNOWLEDGE_AREA_MESSAGES.requiredWhilePublished,
		});
		const [after] = await db
			.select()
			.from(schema.legacyAreaReviews)
			.where(eq(schema.legacyAreaReviews.resourceId, id));
		expect(after).toEqual(before);
		expect((await listResourceKnowledgeAreas(db, id)).map((a) => a.id)).toEqual(
			["quimica"],
		);
	});

	test("una materia sin equivalencia sigue en la cola de curación", async () => {
		const id = await newResource({ subjects: ["Materia histórica"] });
		await db
			.update(schema.resources)
			.set({ importSource: "legacy-procomun" })
			.where(eq(schema.resources.id, id));
		await repo.migrateLegacyAreas(db, true);

		// No se inventa un área nueva, pero el origen se conserva para revisarlo.
		expect(await listResourceKnowledgeAreas(db, id)).toEqual([]);
		const pending = (
			await repo.pendingLegacyAreas(db, "Materia histórica", 0)
		).find((row) => row.resourceId === id);
		expect(pending?.source).toEqual(["Materia histórica"]);
		expect(pending?.reason).toContain("Materia histórica");
	});
	test("siembra el catálogo inicial en el orden de los bloques", async () => {
		const areas = await listKnowledgeAreas(db);
		expect(areas).toHaveLength(KNOWLEDGE_AREA_SEED.length);
		expect(areas[0]).toMatchObject({
			id: "artes-escenicas",
			blockId: "artes",
			active: true,
			usageCount: 0,
		});
		expect(areas.at(-1)?.blockId).toBe("inclusion");
	});

	test("repetir la creación de tablas no duplica ni pisa áreas editadas", async () => {
		await updateKnowledgeArea(db, "musica", { label: "Música y danza" });
		await createTables(client);
		const areas = await listKnowledgeAreas(db);
		expect(areas).toHaveLength(KNOWLEDGE_AREA_SEED.length);
		expect(areas.find((area) => area.id === "musica")?.label).toBe(
			"Música y danza",
		);
	});

	test("el alta rechaza una denominación repetida sin mirar mayúsculas ni tildes", async () => {
		const result = await createKnowledgeArea(db, {
			label: "  QUIMICA ",
			blockId: "ciencias",
			createdBy: userId,
		});
		expect(result).toMatchObject({
			status: "duplicate",
			area: { id: "quimica" },
		});
	});

	test("el alta crea un id estable a partir de la denominación", async () => {
		const result = await createKnowledgeArea(db, {
			label: "Cine y Series",
			description: "Lenguaje cinematográfico",
			blockId: "artes",
			createdBy: userId,
		});
		expect(result).toMatchObject({
			status: "created",
			area: {
				id: "cine-y-series",
				label: "Cine y Series",
				description: "Lenguaje cinematográfico",
				blockId: "artes",
				active: true,
			},
		});
		expect(
			await createKnowledgeArea(db, {
				label: "Cine",
				blockId: "no-existe",
				createdBy: userId,
			}),
		).toEqual({
			status: "invalid",
			message: KNOWLEDGE_AREA_MESSAGES.unknownBlock,
		});
	});

	test("renombrar o mover de bloque conserva el id y las asociaciones", async () => {
		const resourceId = await newResource();
		await setResourceKnowledgeAreas(db, resourceId, ["fisica"]);
		const result = await updateKnowledgeArea(db, "fisica", {
			label: "Física y Química",
			blockId: "humanidades",
		});
		expect(result).toMatchObject({
			status: "updated",
			area: { id: "fisica", label: "Física y Química", usageCount: 1 },
		});
		expect(await listResourceKnowledgeAreas(db, resourceId)).toEqual([
			{
				id: "fisica",
				label: "Física y Química",
				blockId: "humanidades",
				active: true,
			},
		]);
		expect(
			await updateKnowledgeArea(db, "fisica", { label: "Historia" }),
		).toMatchObject({ status: "duplicate", area: { id: "historia" } });
		expect(
			await updateKnowledgeArea(db, "no-existe", { active: false }),
		).toEqual({ status: "not_found" });
	});

	test("desactivar conserva la asociación y deja de ofrecer el área", async () => {
		const withArea = await newResource();
		await setResourceKnowledgeAreas(db, withArea, ["ajedrez"]);
		await updateKnowledgeArea(db, "ajedrez", { active: false });

		expect((await listKnowledgeAreas(db)).map((area) => area.id)).not.toContain(
			"ajedrez",
		);
		expect(
			(await listKnowledgeAreas(db, { includeInactive: true })).find(
				(area) => area.id === "ajedrez",
			),
		).toMatchObject({ active: false, usageCount: 1 });
		// El recurso que ya la tenía puede volver a guardarla.
		await setResourceKnowledgeAreas(db, withArea, ["ajedrez", "matematicas"]);
		expect(
			(await listResourceKnowledgeAreas(db, withArea)).map((area) => area.id),
		).toEqual(["ajedrez", "matematicas"]);
		// Un recurso nuevo no.
		const other = await newResource();
		await expect(
			setResourceKnowledgeAreas(db, other, ["ajedrez"]),
		).rejects.toThrow(KNOWLEDGE_AREA_MESSAGES.inactiveArea);
	});

	test("como máximo 3 áreas por recurso y solo del catálogo", async () => {
		const resourceId = await newResource();
		await expect(
			setResourceKnowledgeAreas(db, resourceId, [
				"fisica",
				"quimica",
				"biologia",
				"geologia",
			]),
		).rejects.toThrow(KNOWLEDGE_AREA_MESSAGES.max);
		await expect(
			setResourceKnowledgeAreas(db, resourceId, ["inventada"]),
		).rejects.toThrow(KNOWLEDGE_AREA_MESSAGES.unknownArea);
		await setResourceKnowledgeAreas(db, resourceId, ["fisica", "quimica"]);
		await setResourceKnowledgeAreas(db, resourceId, ["quimica"]);
		expect(
			(await listResourceKnowledgeAreas(db, resourceId)).map((area) => area.id),
		).toEqual(["quimica"]);
	});

	test("las familias profesionales solo se guardan en recursos de FP", async () => {
		const primaria = await newResource({
			educationalAreas: [{ categoryId: "educacion-primaria", optionId: null }],
		});
		await expect(
			setResourceProfessionalFamilies(db, primaria, ["sanidad"]),
		).rejects.toThrow(KNOWLEDGE_AREA_MESSAGES.familyRequiresFp);

		const fp = await newResource({
			educationalAreas: [
				{ categoryId: "formacion-profesional", optionId: null },
			],
		});
		await setResourceProfessionalFamilies(db, fp, [
			"sanidad",
			"hosteleria-y-turismo",
		]);
		expect(await listResourceProfessionalFamilies(db, fp)).toEqual([
			"hosteleria-y-turismo",
			"sanidad",
		]);
		await setResourceProfessionalFamilies(db, fp, []);
		expect(await listResourceProfessionalFamilies(db, fp)).toEqual([]);
	});
});

describe("cruce del catálogo de palabras clave con las áreas (#384, #448)", () => {
	let db: DrizzleDB;
	let userId: string;

	beforeEach(async () => {
		const client = new PGlite();
		await createTables(client);
		db = drizzle(client, { schema }) as unknown as DrizzleDB;
		userId = crypto.randomUUID();
		await ensureUser(db, {
			id: userId,
			email: `${userId}@cruce.test`,
			name: "Curator",
			role: "curator",
		});
	});

	test("separa idénticas, a revisar y sin área equivalente", async () => {
		await createCatalogKeyword(db, { label: "Flamenco", createdBy: userId });
		const crossing = await crossKeywordCatalogWithAreas(db);

		const identical = crossing.identical.map((item) => item.keyword.label);
		expect(identical).toEqual(
			expect.arrayContaining([
				"Biología",
				"Física",
				"Química",
				"Matemáticas",
				"Historia",
				"Robótica",
				"Inteligencia artificial",
			]),
		);
		expect(
			crossing.identical.find(
				(item) => item.keyword.label === "Inteligencia artificial",
			)?.area,
		).toEqual({
			id: "inteligencia-artificial",
			label: "Inteligencia Artificial",
		});

		expect(
			crossing.review.find((item) => item.keyword.id === "informatica")?.areas,
		).toEqual([
			{
				id: "informatica-y-pensamiento-computacional",
				label: "Informática y Pensamiento Computacional",
			},
		]);
		expect(crossing.keep.map((keyword) => keyword.label)).toEqual(
			expect.arrayContaining(["Flamenco", "Geometría"]),
		);
		expect(identical).not.toContain("Flamenco");
	});

	test("una palabra clave retirada no se ofrece ni se puede añadir, pero se conserva", async () => {
		const { id: resourceId } = await createResource(db, {
			title: "Recurso con Biología",
			description: "desc",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			createdBy: userId,
			keywordIds: ["biologia"],
		});
		expect(await retireCatalogKeywords(db, ["biologia"])).toEqual(["biologia"]);
		expect(await retireCatalogKeywords(db, ["biologia"])).toEqual([]);

		expect(
			(await searchCatalogKeywords(db, "biolog")).map((item) => item.id),
		).not.toContain("biologia");
		// El recurso que ya la tenía la conserva al volver a guardar.
		await setResourceCatalogKeywords(db, resourceId, ["biologia", "geometria"]);
		expect(
			(await listResourceCatalogKeywords(db, resourceId)).map(
				(item) => item.id,
			),
		).toEqual(["biologia", "geometria"]);
		// Otro recurso no puede añadirla.
		await expect(
			createResource(db, {
				title: "Otro",
				description: "desc",
				language: "es",
				license: "cc-by",
				resourceType: "documento",
				createdBy: userId,
				keywordIds: ["biologia"],
			}),
		).rejects.toThrow("se ha retirado del catálogo");
		// Y no se puede volver a dar de alta con la misma denominación.
		expect(
			await createCatalogKeyword(db, { label: "biología", createdBy: userId }),
		).toMatchObject({ status: "duplicate", keyword: { id: "biologia" } });
		expect(
			(await crossKeywordCatalogWithAreas(db)).identical.find(
				(item) => item.keyword.id === "biologia",
			)?.keyword,
		).toMatchObject({ retired: true, resources: 1 });
	});
});

describe("áreas y familias en el alta, la edición y el buscador (PR 2 de #448)", () => {
	let db: DrizzleDB;
	let userId: string;
	const fp = [{ categoryId: "formacion-profesional", optionId: null }];

	function resourceInput(extra: Record<string, unknown> = {}) {
		return {
			title: `Recurso ${crypto.randomUUID()}`,
			description: "desc",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			createdBy: userId,
			...extra,
		};
	}

	async function areaIdsOf(resourceId: string) {
		return (await listResourceKnowledgeAreas(db, resourceId)).map(
			(area) => area.id,
		);
	}

	// Una sola base para el bloque: cada test usa recursos y marcadores propios,
	// y el área que se desactiva se vuelve a activar al terminar.
	beforeAll(async () => {
		const client = new PGlite();
		await createTables(client);
		db = drizzle(client, { schema }) as unknown as DrizzleDB;
		userId = crypto.randomUUID();
		await ensureUser(db, {
			id: userId,
			email: `${userId}@areas.test`,
			name: "Autora",
			role: "author",
		});
	});

	afterEach(async () => {
		await updateKnowledgeArea(db, "ajedrez", { active: true });
	});

	test("el alta guarda las áreas y las familias de un recurso de FP", async () => {
		const { id } = await createResource(
			db,
			resourceInput({
				educationalAreas: fp,
				knowledgeAreaIds: ["ingles", "quimica"],
				professionalFamilyIds: ["hosteleria-y-turismo"],
			}),
		);
		const resource = await getResourceById(db, id);
		expect(resource?.knowledgeAreas).toEqual([
			{
				id: "ingles",
				label: "Inglés",
				blockId: "lenguas-extranjeras",
				active: true,
			},
			{ id: "quimica", label: "Química", blockId: "ciencias", active: true },
		]);
		expect(resource?.professionalFamilies).toEqual([
			{ id: "hosteleria-y-turismo", label: "Hostelería y Turismo" },
		]);
	});

	test("una selección no válida no deja el recurso creado", async () => {
		await updateKnowledgeArea(db, "ajedrez", { active: false });
		const title = `Sin crear ${crypto.randomUUID()}`;
		for (const extra of [
			{ knowledgeAreaIds: ["inventada"] },
			{ knowledgeAreaIds: ["ajedrez"] },
			{ professionalFamilyIds: ["sanidad"] },
		]) {
			await expect(
				createResource(db, resourceInput({ title, ...extra })),
			).rejects.toMatchObject({ status: 400 });
		}
		expect((await listResources(db, { search: title })).total).toBe(0);
	});

	test("la edición sustituye las áreas y conserva las inactivas que ya tenía", async () => {
		const { id } = await createResource(
			db,
			resourceInput({ knowledgeAreaIds: ["ajedrez"] }),
		);
		await updateKnowledgeArea(db, "ajedrez", { active: false });
		await updateResource(db, id, { knowledgeAreaIds: ["ajedrez", "fisica"] });
		expect(await areaIdsOf(id)).toEqual(["ajedrez", "fisica"]);
		expect(
			(await getResourceById(db, id))?.knowledgeAreas?.find(
				(area) => area.id === "ajedrez",
			)?.active,
		).toBe(false);

		const other = await createResource(db, resourceInput());
		await expect(
			updateResource(db, other.id, { knowledgeAreaIds: ["ajedrez"] }),
		).rejects.toThrow(KNOWLEDGE_AREA_MESSAGES.inactiveArea);
	});

	test("un error en las áreas no guarda el resto de la edición", async () => {
		const { id } = await createResource(db, resourceInput());
		const before = await getResourceById(db, id);
		await expect(
			updateResource(db, id, {
				title: "No debe guardarse",
				keywordIds: ["astronomia"],
				knowledgeAreaIds: ["fisica", "quimica", "biologia", "geologia"],
			}),
		).rejects.toMatchObject({ status: 400, field: "knowledgeAreaIds" });
		const after = await getResourceById(db, id);
		expect(after?.title).toBe(before?.title ?? "");
		expect(after?.catalogKeywords).toEqual([]);
	});

	test("las familias se validan con la categorización guardada o con la nueva", async () => {
		const { id } = await createResource(
			db,
			resourceInput({ educationalAreas: fp }),
		);
		await updateResource(db, id, { professionalFamilyIds: ["sanidad"] });
		expect(await listResourceProfessionalFamilies(db, id)).toEqual(["sanidad"]);

		// En la misma petición: se pasa a FP y se eligen familias.
		const primaria = await createResource(
			db,
			resourceInput({
				educationalAreas: [
					{ categoryId: "educacion-primaria", optionId: null },
				],
			}),
		);
		await expect(
			updateResource(db, primaria.id, { professionalFamilyIds: ["sanidad"] }),
		).rejects.toMatchObject({ status: 400, field: "professionalFamilyIds" });
		await updateResource(db, primaria.id, {
			educationalAreas: fp,
			professionalFamilyIds: ["agraria"],
		});
		expect(await listResourceProfessionalFamilies(db, primaria.id)).toEqual([
			"agraria",
		]);
	});

	test("quitar FP borra las familias del recurso", async () => {
		const { id } = await createResource(
			db,
			resourceInput({
				educationalAreas: fp,
				professionalFamilyIds: ["sanidad", "agraria"],
			}),
		);
		await updateResource(db, id, {
			educationalAreas: [{ categoryId: "bachillerato", optionId: null }],
		});
		expect(await listResourceProfessionalFamilies(db, id)).toEqual([]);
		expect((await getResourceById(db, id))?.professionalFamilies).toEqual([]);
	});

	test("el buscador filtra por cualquiera de las áreas y de las familias", async () => {
		const marker = crypto.randomUUID().slice(0, 8);
		const make = (extra: Record<string, unknown>) =>
			createResource(
				db,
				resourceInput({
					title: `${marker} ${crypto.randomUUID()}`,
					editorialStatus: "published",
					...extra,
				}),
			);
		const ingles = await make({
			educationalAreas: fp,
			knowledgeAreaIds: ["ingles"],
			professionalFamilyIds: ["hosteleria-y-turismo"],
		});
		const inglesSanidad = await make({
			educationalAreas: fp,
			knowledgeAreaIds: ["ingles"],
			professionalFamilyIds: ["sanidad"],
		});
		const quimica = await make({ knowledgeAreaIds: ["quimica"] });
		await make({ knowledgeAreaIds: ["musica"] });

		const ids = async (opts: Record<string, unknown>) =>
			(await listResources(db, { search: marker, ...opts })).data
				.map((row) => row.id)
				.sort();

		expect(await ids({ knowledgeAreaIds: ["ingles", "quimica"] })).toEqual(
			[ingles.id, inglesSanidad.id, quimica.id].sort(),
		);
		expect(
			await ids({
				educationalCategory: "formacion-profesional",
				knowledgeAreaIds: ["ingles"],
				professionalFamilyIds: ["hosteleria-y-turismo"],
			}),
		).toEqual([ingles.id]);
		expect(
			await ids({
				professionalFamilyIds: ["hosteleria-y-turismo", "sanidad"],
			}),
		).toEqual([ingles.id, inglesSanidad.id].sort());
		expect(
			(
				await listResources(db, {
					search: marker,
					knowledgeAreaIds: ["quimica"],
				})
			).total,
		).toBe(1);
	});

	test("un área desactivada sigue sirviendo para filtrar", async () => {
		const marker = crypto.randomUUID().slice(0, 8);
		const { id } = await createResource(
			db,
			resourceInput({ title: marker, knowledgeAreaIds: ["ajedrez"] }),
		);
		await updateKnowledgeArea(db, "ajedrez", { active: false });
		const listed = await listResources(db, {
			search: marker,
			knowledgeAreaIds: ["ajedrez"],
		});
		expect(listed.data.map((row) => row.id)).toEqual([id]);
	});
});
