import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import {
	approveCommunity,
	createCommunityRequest,
	deleteCommunity,
	getCommunityById,
	getCommunityBySlug,
	linkCommunityResource,
	listCommunitiesForReview,
	listCommunityResources,
	listPublishedCommunities,
	listUserCommunities,
	recordCommunityView,
	rejectCommunity,
	resubmitCommunity,
	setCommunityStatus,
	unlinkCommunityResource,
	updateCommunity,
} from "./communities.ts";
import {
	addCommunityMember,
	CommunityError,
	listCommunityMembers,
} from "./community-members.ts";
import type { DrizzleDB } from "./shared.ts";

describe("repositorio de comunidades (#493)", () => {
	let pglite: PGlite;
	let db: DrizzleDB;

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
			DELETE FROM communities;
			DELETE FROM activity_events;
			DELETE FROM resources;
			DELETE FROM tags;
			DELETE FROM "user";
		`);
		await addUser("creadora");
		await addUser("admin", { role: "admin" });
		await addUser("otra");
	});

	async function addUser(
		id: string,
		extra: Partial<typeof schema.user.$inferInsert> = {},
	) {
		await db.insert(schema.user).values({
			id,
			email: `${id}@ejemplo.test`,
			name: `Nombre ${id}`,
			role: "reader",
			emailVerified: true,
			...extra,
		});
	}

	async function addResource(
		id: string,
		extra: Partial<typeof schema.resources.$inferInsert> = {},
	) {
		await db.insert(schema.resources).values({
			id,
			slug: id,
			title: `Recurso ${id}`,
			description: "d",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			editorialStatus: "published",
			createdBy: "creadora",
			...extra,
		});
		return id;
	}

	async function addCatalogTag(id: string, label: string) {
		await db.insert(schema.tags).values({
			id,
			slug: id,
			label,
			catalog: true,
		});
	}

	function request(overrides: Record<string, unknown> = {}) {
		return createCommunityRequest(db, {
			title: "Docentes de Física",
			description: "Recursos de física.",
			visibility: "public",
			createdBy: "creadora",
			...overrides,
		});
	}

	async function publishedCommunity(overrides: Record<string, unknown> = {}) {
		const { id } = await request(overrides);
		await approveCommunity(db, id, "admin");
		return id;
	}

	async function eventTypes() {
		const rows = await db
			.select({ type: schema.activityEvents.type })
			.from(schema.activityEvents);
		return rows.map((row) => row.type).sort();
	}

	test("la solicitud queda pendiente, sin miembros y con alias del título", async () => {
		const { id, slug } = await request();
		const community = await getCommunityById(db, id);
		expect(community?.status).toBe("pending");
		expect(community?.createdBy).toBe("creadora");
		expect(slug).toMatch(/^docentes-de-fisica-[0-9a-f]{8}$/);
		expect(await listCommunityMembers(db, id)).toEqual([]);
		expect(await eventTypes()).toEqual(["community_requested"]);
	});

	test("el alias indicado se respeta y uno repetido da 409", async () => {
		const { slug } = await request({ slug: "fisica" });
		expect(slug).toBe("fisica");
		const error = await request({ slug: "fisica" }).catch((e) => e);
		expect(error).toBeInstanceOf(CommunityError);
		expect(error.status).toBe(409);
	});

	test("guarda etiquetas del catálogo, áreas y contexto educativo", async () => {
		await addCatalogTag("tag-fisica", "Física");
		const { id } = await request({
			keywordIds: ["tag-fisica"],
			knowledgeAreaIds: ["fisica"],
			educationalAreas: [{ categoryId: "bachillerato" }],
		});
		const community = await getCommunityById(db, id);
		expect(community?.tags.map((tag) => tag.label)).toEqual(["Física"]);
		expect(community?.knowledgeAreas.map((area) => area.id)).toEqual([
			"fisica",
		]);
		expect(community?.educationalAreas).toEqual([
			{ categoryId: "bachillerato", optionId: null },
		]);
	});

	test("una etiqueta fuera del catálogo o un contexto inválido dan 400 sin crear nada", async () => {
		for (const overrides of [
			{ keywordIds: ["no-existe"] },
			{ educationalAreas: [{ categoryId: "inventada" }] },
		]) {
			const error = await request(overrides).catch((e) => e);
			expect(error.status).toBe(400);
		}
		expect(await db.select().from(schema.communities)).toEqual([]);
	});

	test("aprobar la publica y hace a quien la pidió su primer administrador", async () => {
		const { id } = await request();
		await approveCommunity(db, id, "admin");
		const community = await getCommunityById(db, id);
		expect(community?.status).toBe("published");
		expect(community?.createdByName).toBe("Nombre creadora");
		expect(community?.reviewedBy).toBe("admin");
		expect(community?.publishedAt).toBeInstanceOf(Date);
		expect(
			(await listCommunityMembers(db, id)).map(({ id, role }) => ({
				id,
				role,
			})),
		).toEqual([{ id: "creadora", role: "admin" }]);
		expect(await eventTypes()).toEqual([
			"community_approved",
			"community_requested",
		]);
	});

	test("solo se aprueba lo pendiente", async () => {
		const id = await publishedCommunity();
		const error = await approveCommunity(db, id, "admin").catch((e) => e);
		expect(error.status).toBe(409);
	});

	test("no se aprueba si la cuenta de quien la pidió está bloqueada o dada de baja", async () => {
		const { id } = await request();
		await db
			.update(schema.user)
			.set({ isActive: false })
			.where(eq(schema.user.id, "creadora"));
		const error = await approveCommunity(db, id, "admin").catch((e) => e);
		expect(error.status).toBe(409);
		expect((await getCommunityById(db, id))?.status).toBe("pending");
		expect(await listCommunityMembers(db, id)).toEqual([]);
	});

	test("rechazar exige motivo; quien la pidió la corrige y la reenvía (Q-6)", async () => {
		const { id } = await request();
		expect(
			(await rejectCommunity(db, id, "admin", " ").catch((e) => e)).status,
		).toBe(400);
		await rejectCommunity(db, id, "admin", "Falta concretar el tema");
		let community = await getCommunityById(db, id);
		expect(community?.status).toBe("rejected");
		expect(community?.rejectionReason).toBe("Falta concretar el tema");

		await updateCommunity(db, id, { title: "Física de 4.º de ESO" });
		await resubmitCommunity(db, id, "creadora");
		community = await getCommunityById(db, id);
		expect(community?.status).toBe("pending");
		expect(community?.title).toBe("Física de 4.º de ESO");
		expect(community?.rejectionReason).toBeNull();

		const notOwner = await resubmitCommunity(db, id, "otra").catch((e) => e);
		expect(notOwner.status).toBe(409);
	});

	test("como mucho tres solicitudes de creación pendientes por cuenta: la cuarta da 409, también al reenviar (F3)", async () => {
		const first = await request();
		await request();
		await request();
		const fourth = await request().catch((e) => e);
		expect(fourth.status).toBe(409);
		expect(fourth.message).toMatch(/3 solicitudes/);
		// Otra cuenta no se ve afectada.
		await request({ createdBy: "otra" });
		// Al aprobar una queda hueco; una rechazada no cuenta hasta reenviarla.
		await approveCommunity(db, first.id, "admin");
		const extra = await request();
		await rejectCommunity(db, extra.id, "admin", "Repetida");
		await request();
		const resubmitted = await resubmitCommunity(db, extra.id, "creadora").catch(
			(e) => e,
		);
		expect(resubmitted.status).toBe(409);
		expect((await getCommunityById(db, extra.id))?.status).toBe("rejected");
	});

	test("publicar un borrador exige un administrador activo; despublicar no", async () => {
		const id = await publishedCommunity();
		await setCommunityStatus(db, id, "draft", "creadora");
		expect((await getCommunityById(db, id))?.status).toBe("draft");

		await db
			.update(schema.user)
			.set({ deletedAt: new Date() })
			.where(eq(schema.user.id, "creadora"));
		const error = await setCommunityStatus(db, id, "published", "admin").catch(
			(e) => e,
		);
		expect(error.status).toBe(409);

		await addCommunityMember(db, id, "otra", "admin", "admin");
		await setCommunityStatus(db, id, "published", "admin");
		expect((await getCommunityById(db, id))?.status).toBe("published");
	});

	test("setCommunityStatus no aprueba solicitudes pendientes", async () => {
		const { id } = await request();
		const error = await setCommunityStatus(db, id, "published", "admin").catch(
			(e) => e,
		);
		expect(error.status).toBe(409);
	});

	describe("listado público", () => {
		test("solo publicadas, públicas y privadas, con recuentos y administradores", async () => {
			const publica = await publishedCommunity({ title: "Pública" });
			const privada = await publishedCommunity({
				title: "Privada",
				visibility: "private",
			});
			await request({ title: "Pendiente" });
			const borrador = await publishedCommunity({ title: "Borrador" });
			await setCommunityStatus(db, borrador, "draft", "admin");
			await addCommunityMember(db, publica, "otra", "member", "creadora");
			await addResource("r1");
			await addResource("r2", { editorialStatus: "draft" });
			await linkCommunityResource(db, publica, "r1", "creadora");
			await db.insert(schema.communityResources).values({
				communityId: publica,
				resourceId: "r2",
			});

			const { data, total } = await listPublishedCommunities(db);
			expect(total).toBe(2);
			const byId = new Map(data.map((row) => [row.id, row]));
			expect([...byId.keys()].sort()).toEqual([privada, publica].sort());
			expect(byId.get(publica)).toMatchObject({
				visibility: "public",
				memberCount: 2,
				resourceCount: 1,
				admins: [{ id: "creadora", name: "Nombre creadora" }],
			});
			expect(byId.get(privada)?.visibility).toBe("private");
			expect(JSON.stringify(data)).not.toContain("@ejemplo.test");
		});

		test("filtra por texto sin tildes, modalidad, etiqueta, administrador y fecha", async () => {
			await addCatalogTag("tag-quimica", "Química");
			const quimica = await publishedCommunity({
				title: "Química práctica",
				keywordIds: ["tag-quimica"],
			});
			const historia = await publishedCommunity({
				title: "Historia",
				visibility: "private",
			});
			await addCommunityMember(db, historia, "otra", "admin", "admin");
			await db
				.update(schema.communities)
				.set({ createdAt: new Date("2020-01-01") })
				.where(eq(schema.communities.id, historia));

			const ids = async (
				opts: Parameters<typeof listPublishedCommunities>[1],
			) => (await listPublishedCommunities(db, opts)).data.map(({ id }) => id);
			expect(await ids({ search: "quimica" })).toEqual([quimica]);
			expect(await ids({ visibility: "private" })).toEqual([historia]);
			expect(await ids({ tagSlug: "tag-quimica" })).toEqual([quimica]);
			expect(await ids({ adminId: "otra" })).toEqual([historia]);
			expect(await ids({ to: new Date("2021-01-01") })).toEqual([historia]);
			expect(await ids({ from: new Date("2021-01-01") })).toEqual([quimica]);
		});

		test("no muestra el nombre de quien la creó si su cuenta se dio de baja (#504)", async () => {
			const id = await publishedCommunity();
			await db
				.update(schema.user)
				.set({ deletedAt: new Date() })
				.where(eq(schema.user.id, "creadora"));
			expect((await getCommunityById(db, id))?.createdByName).toBeNull();
		});

		test("no muestra como administradores las cuentas bloqueadas ni dadas de baja", async () => {
			const id = await publishedCommunity();
			await addCommunityMember(db, id, "otra", "admin", "admin");
			await db
				.update(schema.user)
				.set({ isActive: false })
				.where(eq(schema.user.id, "creadora"));
			const community = await getCommunityBySlug(
				db,
				(await getCommunityById(db, id))?.slug ?? "",
			);
			expect(community?.admins.map(({ id }) => id)).toEqual(["otra"]);
		});
	});

	test("la cola de revisión y «Mis comunidades»", async () => {
		const pendiente = await request({ title: "Pendiente" });
		const publicada = await publishedCommunity({ title: "Publicada" });
		const ajena = await request({ title: "Ajena", createdBy: "otra" });

		const pending = await listCommunitiesForReview(db, { status: "pending" });
		expect(pending.data.map(({ id }) => id).sort()).toEqual(
			[pendiente.id, ajena.id].sort(),
		);

		const mine = await listUserCommunities(db, "creadora");
		expect(mine.memberships.map(({ id, role }) => ({ id, role }))).toEqual([
			{ id: publicada, role: "admin" },
		]);
		expect(mine.requests.map(({ id, status }) => ({ id, status }))).toEqual([
			{ id: pendiente.id, status: "pending" },
		]);
	});

	test("la lista «Sin administrador» incluye borradores sin administrador activo", async () => {
		const id = await publishedCommunity();
		await setCommunityStatus(db, id, "draft", "admin");
		expect(
			(await listCommunitiesForReview(db, { withoutAdmin: true })).data,
		).toEqual([]);
		await db
			.update(schema.user)
			.set({ deletedAt: new Date() })
			.where(eq(schema.user.id, "creadora"));
		expect(
			(await listCommunitiesForReview(db, { withoutAdmin: true })).data.map(
				({ id }) => id,
			),
		).toEqual([id]);
	});

	describe("contenido", () => {
		test("enlaza recursos publicados, no duplica y no cambia el recurso", async () => {
			const id = await publishedCommunity();
			await addResource("r1");
			await linkCommunityResource(db, id, "r1", "creadora");
			const duplicate = await linkCommunityResource(
				db,
				id,
				"r1",
				"creadora",
			).catch((e) => e);
			expect(duplicate.status).toBe(409);
			await addResource("r2", { editorialStatus: "review" });
			const draft = await linkCommunityResource(db, id, "r2", "creadora").catch(
				(e) => e,
			);
			expect(draft.status).toBe(404);
			const [resource] = await db
				.select({ status: schema.resources.editorialStatus })
				.from(schema.resources)
				.where(eq(schema.resources.id, "r1"));
			expect(resource?.status).toBe("published");
		});

		test("lista solo lo publicado, con buscador, filtro por tipo y recuento por tipo", async () => {
			const id = await publishedCommunity();
			await addResource("r1", { title: "Óptica geométrica" });
			await addResource("r2", { title: "Electricidad", resourceType: "video" });
			await addResource("r3", { title: "Borrado", deletedAt: new Date() });
			for (const resourceId of ["r1", "r2"]) {
				await linkCommunityResource(db, id, resourceId, "creadora");
			}
			await db
				.insert(schema.communityResources)
				.values({ communityId: id, resourceId: "r3" });

			const all = await listCommunityResources(db, id);
			expect(all.total).toBe(2);
			expect(all.typeCounts).toEqual([
				{ resourceType: "documento", count: 1 },
				{ resourceType: "video", count: 1 },
			]);
			expect(
				(await listCommunityResources(db, id, { search: "optica" })).data.map(
					({ id }) => id,
				),
			).toEqual(["r1"]);
			expect(
				(
					await listCommunityResources(db, id, { resourceType: "video" })
				).data.map(({ id }) => id),
			).toEqual(["r2"]);

			await db
				.update(schema.resources)
				.set({ editorialStatus: "archived" })
				.where(eq(schema.resources.id, "r1"));
			expect((await listCommunityResources(db, id)).total).toBe(1);
		});

		test("quitar un enlace no borra el recurso", async () => {
			const id = await publishedCommunity();
			await addResource("r1");
			await linkCommunityResource(db, id, "r1", "creadora");
			await unlinkCommunityResource(db, id, "r1");
			expect((await listCommunityResources(db, id)).total).toBe(0);
			expect(await db.select().from(schema.resources)).toHaveLength(1);
		});
	});

	test("borrar una comunidad borra miembros y enlaces, no los recursos", async () => {
		const id = await publishedCommunity();
		await addResource("r1");
		await linkCommunityResource(db, id, "r1", "creadora");
		await deleteCommunity(db, id, "admin");
		expect(await getCommunityById(db, id)).toBeNull();
		expect(await db.select().from(schema.communityMembers)).toEqual([]);
		expect(await db.select().from(schema.resources)).toHaveLength(1);
	});
	test("cuenta una visita por sesión y solo en publicadas (RF-026)", async () => {
		const { id, slug } = await request();
		expect(await recordCommunityView(db, slug, "s1", 60_000)).toBeNull();
		await approveCommunity(db, id, "admin");
		expect(await recordCommunityView(db, slug, "s1", 60_000)).toBe(1);
		expect(await recordCommunityView(db, slug, "s1", 60_000)).toBe(1);
		expect(await recordCommunityView(db, slug, "s2", 60_000)).toBe(2);
		expect((await getCommunityById(db, id))?.viewCount).toBe(2);
	});
});
