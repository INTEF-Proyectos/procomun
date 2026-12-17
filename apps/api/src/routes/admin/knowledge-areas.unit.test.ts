import { describe, expect, test } from "bun:test";
import { KNOWLEDGE_AREA_MESSAGES } from "@procomun/db/knowledge-areas";
import { Hono } from "hono";
import type { AuthEnv } from "../../auth/middleware.ts";
import { adminRoutes } from "./index.ts";

function appAs(mockUser: Record<string, unknown>) {
	const app = new Hono<AuthEnv>();
	app.use("*", async (c, next) => {
		c.set("user", mockUser as AuthEnv["Variables"]["user"]);
		c.set("session", { id: "s" } as AuthEnv["Variables"]["session"]);
		await next();
	});
	app.route("/api/admin", adminRoutes);
	return app;
}

function send(
	app: ReturnType<typeof appAs>,
	method: string,
	path: string,
	body?: unknown,
) {
	return app.request(path, {
		method,
		headers: { "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
}

const author = appAs({ id: "author-areas", role: "author" });
const curator = appAs({
	id: "curator-areas",
	role: "curator",
	email: "curator-areas@test.com",
});
const secondCurator = appAs({
	id: "curator-areas-2",
	role: "curator",
	email: "curator-areas-2@test.com",
});

describe("Gestión de áreas de conocimiento (#448)", () => {
	test("un author no puede consultar ni gestionar el catálogo", async () => {
		expect(
			(await send(author, "GET", "/api/admin/knowledge-areas")).status,
		).toBe(403);
		expect(
			(
				await send(author, "POST", "/api/admin/knowledge-areas", {
					label: "Bloqueada",
					blockId: "artes",
				})
			).status,
		).toBe(403);
		expect(
			(
				await send(author, "PATCH", "/api/admin/knowledge-areas/musica", {
					active: false,
				})
			).status,
		).toBe(403);
	});

	test("el curator ve bloques, áreas (también inactivas) y familias", async () => {
		const res = await send(curator, "GET", "/api/admin/knowledge-areas");
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			blocks: Array<{ id: string }>;
			areas: Array<{ id: string; blockId: string }>;
			professionalFamilies: Array<{ id: string }>;
		};
		expect(body.blocks).toHaveLength(9);
		expect(body.professionalFamilies).toHaveLength(28);
		expect(body.areas.find((area) => area.id === "quimica")?.blockId).toBe(
			"ciencias",
		);
	});

	test("el curator crea un área y no la duplica", async () => {
		const label = `Cine ${crypto.randomUUID().slice(0, 8)}`;
		const created = await send(curator, "POST", "/api/admin/knowledge-areas", {
			label,
			description: "Lenguaje cinematográfico",
			blockId: "artes",
		});
		expect(created.status).toBe(201);
		const area = (await created.json()) as { id: string; label: string };
		expect(area.label).toBe(label);

		const duplicate = await send(
			curator,
			"POST",
			"/api/admin/knowledge-areas",
			{
				label: label.toUpperCase(),
				blockId: "humanidades",
			},
		);
		expect(duplicate.status).toBe(409);
		expect(await duplicate.json()).toMatchObject({
			error: KNOWLEDGE_AREA_MESSAGES.duplicate,
			area: { id: area.id },
		});

		const badBlock = await send(curator, "POST", "/api/admin/knowledge-areas", {
			label: `${label} 2`,
			blockId: "inventado",
		});
		expect(badBlock.status).toBe(400);
	});

	test("el curator edita, mueve de bloque y desactiva sin borrar", async () => {
		const label = `Oratoria ${crypto.randomUUID().slice(0, 8)}`;
		const created = await send(curator, "POST", "/api/admin/knowledge-areas", {
			label,
			blockId: "lenguas",
		});
		const { id } = (await created.json()) as { id: string };

		const moved = await send(
			curator,
			"PATCH",
			`/api/admin/knowledge-areas/${id}`,
			{
				label: `${label} y debate`,
				blockId: "humanidades",
				active: false,
			},
		);
		expect(moved.status).toBe(200);
		expect(await moved.json()).toMatchObject({
			id,
			label: `${label} y debate`,
			blockId: "humanidades",
			active: false,
		});

		const list = (await (
			await send(curator, "GET", "/api/admin/knowledge-areas")
		).json()) as { areas: Array<{ id: string; active: boolean }> };
		expect(list.areas.find((area) => area.id === id)?.active).toBe(false);

		expect(
			(
				await send(curator, "PATCH", "/api/admin/knowledge-areas/no-existe", {
					active: true,
				})
			).status,
		).toBe(404);
		expect(
			(
				await send(curator, "PATCH", `/api/admin/knowledge-areas/${id}`, {
					active: "no",
				})
			).status,
		).toBe(400);
		expect(
			(await send(curator, "DELETE", `/api/admin/knowledge-areas/${id}`))
				.status,
		).toBe(404);
	});
});
test("curación reservada a curator y administración", async () => {
	const url = "/api/admin/knowledge-areas/curation";
	expect((await send(author, "GET", url)).status).toBe(403);
	expect((await send(author, "POST", url + "/r", {})).status).toBe(403);
	expect((await send(curator, "GET", url)).status).toBe(200);
	expect((await send(curator, "POST", url + "/r", { areas: [] })).status).toBe(
		400,
	);
});
test("resolver una revisión registra el cambio y no permite repetirlo", async () => {
	const { getDb } = await import("../../db.ts");
	const { resources, legacyAreaReviews } = await import("@procomun/db/schema");
	const { eq } = await import("drizzle-orm");
	const db = getDb().db;
	const id = crypto.randomUUID();
	await db.insert(resources).values({
		id,
		title: "Ejemplo",
		description: "Descripción",
		slug: id,
		language: "es",
		license: "cc-by",
		resourceType: "documento",
		importSource: "legacy-procomun",
	});
	await db.insert(legacyAreaReviews).values({
		resourceId: id,
		source: [],
		areaIds: [],
		reason: "Sin dato de origen",
	});
	const url = "/api/admin/knowledge-areas/curation/" + id;
	expect(
		(
			await send(curator, "POST", url, {
				areas: ["inventada"],
				expectedAreas: [],
				expectedReviewedAt: null,
			})
		).status,
	).toBe(400);
	expect(
		(
			await send(curator, "POST", url, {
				areas: ["quimica"],
				expectedAreas: [],
				expectedReviewedAt: null,
			})
		).status,
	).toBe(200);
	expect((await send(curator, "POST", url, { areas: ["ingles"] })).status).toBe(
		404,
	);
	const [row] = await db.select().from(resources).where(eq(resources.id, id));
	expect(row?.contentChangedAt).toBeInstanceOf(Date);
});

test("dos sesiones de curator: un motivo o un cambio desactualizados dan 409", async () => {
	const { getDb } = await import("../../db.ts");
	const { resources, legacyAreaReviews, resourceKnowledgeAreas } = await import(
		"@procomun/db/schema"
	);
	const { eq } = await import("drizzle-orm");
	const db = getDb().db;
	const id = crypto.randomUUID();
	const marker = crypto.randomUUID().slice(0, 8);
	await db.insert(resources).values({
		id,
		title: `Curación ${marker}`,
		description: "Descripción",
		slug: id,
		language: "es",
		license: "cc-by",
		resourceType: "documento",
		importSource: "legacy-procomun",
	});
	await db.insert(legacyAreaReviews).values({
		resourceId: id,
		source: ["Química histórica"],
		areaIds: [],
		reason: "Sin dato de origen",
	});
	const url = "/api/admin/knowledge-areas/curation/" + id;
	const assigned = async () =>
		(
			await db
				.select()
				.from(resourceKnowledgeAreas)
				.where(eq(resourceKnowledgeAreas.resourceId, id))
		)
			.map((item) => item.areaId)
			.sort();

	// La segunda sesión asigna Inglés y deja el recurso pendiente.
	expect(
		(
			await send(secondCurator, "POST", url, {
				areas: ["ingles"],
				expectedAreas: [],
				expectedReviewedAt: null,
				reason: "Pendiente",
			})
		).status,
	).toBe(200);

	// La primera guarda solo un motivo desde la ficha que abrió antes: como la
	// revisión ya no es la que vio, 409 y no pisa nada (#755).
	expect(
		(
			await send(curator, "POST", url, {
				expectedAreas: [],
				expectedReviewedAt: null,
				reason: "Solo motivo",
			})
		).status,
	).toBe(409);
	expect(await assigned()).toEqual(["ingles"]);

	// Si intenta cambiar las áreas con la base desactualizada, 409 y no escribe.
	const conflict = await send(curator, "POST", url, {
		areas: ["quimica"],
		expectedAreas: [],
		expectedReviewedAt: null,
		reason: "Pendiente",
	});
	expect(conflict.status).toBe(409);
	expect(await conflict.json()).toMatchObject({
		areas: ["ingles"],
		reason: "Pendiente",
	});
	expect(await assigned()).toEqual(["ingles"]);

	// La recarga de la revisión devuelve las áreas vigentes al formulario.
	const listed = await send(
		curator,
		"GET",
		"/api/admin/knowledge-areas/curation?q=" + marker,
	);
	const pending = (await listed.json()) as {
		data: Array<{ resourceId: string; areaIds: string[] }>;
	};
	expect(pending.data.find((item) => item.resourceId === id)?.areaIds).toEqual([
		"ingles",
	]);
});

/** Recurso importado con una revisión pendiente y, si se piden, áreas ya asignadas (#755). */
async function pendingReview(
	options: { status?: string; areas?: string[]; reason?: string } = {},
) {
	const { getDb } = await import("../../db.ts");
	const { resources, legacyAreaReviews, resourceKnowledgeAreas } = await import(
		"@procomun/db/schema"
	);
	const { eq } = await import("drizzle-orm");
	const db = getDb().db;
	const id = crypto.randomUUID();
	const marker = crypto.randomUUID().slice(0, 8);
	const areas = options.areas ?? [];
	await db.insert(resources).values({
		id,
		title: `Revisión ${marker}`,
		description: "Descripción sintética",
		slug: id,
		language: "es",
		license: "cc-by",
		resourceType: "documento",
		importSource: "legacy-procomun",
		editorialStatus: options.status ?? "published",
	});
	if (areas.length)
		await db
			.insert(resourceKnowledgeAreas)
			.values(areas.map((areaId) => ({ resourceId: id, areaId })));
	await db.insert(legacyAreaReviews).values({
		resourceId: id,
		source: ["Química histórica"],
		areaIds: areas,
		reason: options.reason ?? "Revisar: Química histórica",
	});
	const url = `/api/admin/knowledge-areas/curation/${id}`;
	return {
		id,
		url,
		/** Lo que una sesión ve al abrir la revisión desde la cola. */
		async open(app: ReturnType<typeof appAs>) {
			const res = await send(
				app,
				"GET",
				`/api/admin/knowledge-areas/curation?q=${marker}`,
			);
			const body = (await res.json()) as {
				data: Array<{
					resourceId: string;
					areaIds: string[];
					reason: string;
					reviewedAt: string | null;
				}>;
			};
			return body.data.find((row) => row.resourceId === id);
		},
		async state() {
			const [review] = await db
				.select()
				.from(legacyAreaReviews)
				.where(eq(legacyAreaReviews.resourceId, id));
			const [resource] = await db
				.select()
				.from(resources)
				.where(eq(resources.id, id));
			const assigned = (
				await db
					.select()
					.from(resourceKnowledgeAreas)
					.where(eq(resourceKnowledgeAreas.resourceId, id))
			)
				.map((item) => item.areaId)
				.sort();
			return { review, resource, assigned };
		},
	};
}

describe("revisión de curación concurrente y áreas obligatorias (#755)", () => {
	test("una sesión desactualizada no cierra la revisión que otra dejó pendiente", async () => {
		const review = await pendingReview({ areas: ["quimica"] });
		// Las dos sesiones abren la revisión con Química.
		const openedByA = await review.open(curator);
		const openedByB = await review.open(secondCurator);
		expect(openedByA?.areaIds).toEqual(["quimica"]);
		expect(openedByA?.reviewedAt).toBeNull();

		// B cambia a Inglés y la deja pendiente con su motivo.
		expect(
			(
				await send(secondCurator, "POST", review.url, {
					areas: ["ingles"],
					expectedAreas: openedByB?.areaIds,
					expectedReviewedAt: openedByB?.reviewedAt,
					reason: "Pendiente de B",
				})
			).status,
		).toBe(200);
		const afterB = await review.state();

		// A guarda desde su ficha original con el motivo en blanco: 409.
		const stale = await send(curator, "POST", review.url, {
			expectedAreas: openedByA?.areaIds,
			expectedReviewedAt: openedByA?.reviewedAt,
			reason: null,
		});
		expect(stale.status).toBe(409);
		expect(await stale.json()).toMatchObject({ areas: ["ingles"] });

		// La revisión sigue pendiente y conserva áreas, motivo y curador de B.
		const afterStale = await review.state();
		expect(afterStale.assigned).toEqual(["ingles"]);
		expect(afterStale.review).toMatchObject({
			areaIds: ["ingles"],
			reason: "Pendiente de B",
			reviewer: "curator-areas-2",
		});
		expect(afterStale.review?.reviewedAt).toEqual(
			afterB.review?.reviewedAt ?? null,
		);
		expect(afterStale.resource?.contentChangedAt).toEqual(
			afterB.resource?.contentChangedAt ?? null,
		);

		// Al recargar, A ve el estado de B y ya puede cerrarla.
		const reloaded = await review.open(curator);
		expect(reloaded).toMatchObject({
			areaIds: ["ingles"],
			reason: "Pendiente de B",
		});
		expect(
			(
				await send(curator, "POST", review.url, {
					expectedAreas: reloaded?.areaIds,
					expectedReviewedAt: reloaded?.reviewedAt,
					reason: null,
				})
			).status,
		).toBe(200);
		expect((await review.state()).review).toMatchObject({
			reason: null,
			reviewer: "curator-areas",
		});
		expect(await review.open(curator)).toBeUndefined();
	});

	test("guardar sin la base de la revisión abierta pide recargarla y no escribe", async () => {
		const review = await pendingReview({ areas: ["quimica"] });
		const before = await review.state();
		const res = await send(curator, "POST", review.url, { reason: null });
		expect(res.status).toBe(400);
		expect(await res.json()).toMatchObject({
			error: KNOWLEDGE_AREA_MESSAGES.reviewReloadRequired,
		});
		expect(await review.state()).toEqual(before);
	});

	test("un cambio de áreas desde ficha ajena a la cola también da conflicto", async () => {
		const review = await pendingReview({ areas: ["quimica"] });
		const opened = await review.open(curator);
		const { getDb } = await import("../../db.ts");
		const { setResourceKnowledgeAreas } = await import(
			"@procomun/db/repository"
		);
		await setResourceKnowledgeAreas(getDb().db, review.id, ["ingles"]);
		const res = await send(curator, "POST", review.url, {
			expectedAreas: opened?.areaIds,
			expectedReviewedAt: opened?.reviewedAt,
			reason: null,
		});
		expect(res.status).toBe(409);
		expect((await review.state()).review).toMatchObject({
			reason: "Revisar: Química histórica",
			reviewer: null,
		});
	});

	for (const status of ["published", "review"]) {
		test(`no deja sin áreas un recurso ${status} y no toca recurso ni revisión`, async () => {
			const review = await pendingReview({ status, areas: ["quimica"] });
			const opened = await review.open(curator);
			const before = await review.state();
			const res = await send(curator, "POST", review.url, {
				areas: [],
				expectedAreas: opened?.areaIds,
				expectedReviewedAt: opened?.reviewedAt,
				reason: "Sin área equivalente",
			});
			expect(res.status).toBe(400);
			expect(await res.json()).toMatchObject({
				error: KNOWLEDGE_AREA_MESSAGES.requiredWhilePublished,
			});
			expect(await review.state()).toEqual(before);
		});
	}

	test("un borrador sí puede quedarse sin áreas y pendiente", async () => {
		const review = await pendingReview({ status: "draft", areas: ["quimica"] });
		const opened = await review.open(curator);
		const res = await send(curator, "POST", review.url, {
			areas: [],
			expectedAreas: opened?.areaIds,
			expectedReviewedAt: opened?.reviewedAt,
			reason: "Sin área equivalente",
		});
		expect(res.status).toBe(200);
		expect((await review.state()).assigned).toEqual([]);
	});

	test("un importado publicado sin clasificar puede seguir pendiente", async () => {
		const review = await pendingReview({ reason: "Sin dato de origen" });
		const opened = await review.open(curator);
		expect(opened?.areaIds).toEqual([]);
		const res = await send(curator, "POST", review.url, {
			expectedAreas: opened?.areaIds,
			expectedReviewedAt: opened?.reviewedAt,
			reason: "Falta contexto",
		});
		expect(res.status).toBe(200);
		const after = await review.state();
		expect(after.assigned).toEqual([]);
		expect(after.review).toMatchObject({
			reason: "Falta contexto",
			reviewer: "curator-areas",
		});
		expect(await review.open(curator)).toMatchObject({
			reason: "Falta contexto",
		});
	});
});
