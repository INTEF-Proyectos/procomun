import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import {
	type LegacyCommunityJson,
	type MappedLegacyCommunity,
	mapLegacyCommunity,
} from "../legacy-import/community.ts";
import { ensureLegacyImportSystemUser } from "../legacy-import/system-user.ts";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import { setCommunityStatus, unlinkCommunityResource } from "./communities.ts";
import {
	addCommunityMember,
	removeCommunityMember,
	setCommunityMemberRole,
} from "./community-members.ts";
import { createCatalogKeyword } from "./keyword-catalog.ts";
import {
	findLegacyCommunityByExternalId,
	type ImportLegacyCommunityResult,
	importLegacyCommunity,
	registerCommunityLegacyResolution,
	revokeCommunityLegacyResolution,
} from "./legacy-communities.ts";
import type { DrizzleDB } from "./shared.ts";
import { softDeleteUser } from "./users.ts";

// Todo sintético (#495): UIDs inventados y correos @ejemplo.es.
const uidAccount = (uid: string) => `legacy-procomun:user:${uid}`;

describe("importLegacyCommunity (#495, R-1, R-5, R-7)", () => {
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
		await ensureLegacyImportSystemUser(db);
		await addUser("plataforma", "plataforma@ejemplo.es", "admin");
	});

	async function addUser(id: string, email: string, role = "editor") {
		await db.insert(schema.user).values({
			id,
			email,
			name: `Cuenta ${id}`,
			role,
			emailVerified: true,
		});
	}

	async function addResource(externalId: string, deleted = false) {
		await db.insert(schema.resources).values({
			id: `res-${externalId}`,
			slug: `res-${externalId}`,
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
	}

	function mapped(overrides: Partial<LegacyCommunityJson> = {}) {
		const result = mapLegacyCommunity({
			id: 700,
			label: "Comunidad sintética",
			type: "community",
			published: 1,
			description: "<p>Descripción</p>",
			idElasticSearch: "EsSintetico700",
			miembros: "-",
			admins: "-",
			odes: "-",
			posts: "-",
			urlDrupal: ["/comunidades/700"],
			metadata: { labelsStr: [] },
			...overrides,
		});
		if (!result.mapped) throw new Error(result.blockingErrors.join("; "));
		return result.mapped;
	}

	async function run(community: MappedLegacyCommunity, dryRun = false) {
		return importLegacyCommunity(db, community, { dryRun });
	}

	async function getCommunity(id: string) {
		const [row] = await db
			.select()
			.from(schema.communities)
			.where(eq(schema.communities.id, id));
		return row;
	}

	async function members(communityId: string) {
		const rows = await db
			.select({
				userId: schema.communityMembers.userId,
				role: schema.communityMembers.role,
			})
			.from(schema.communityMembers)
			.where(eq(schema.communityMembers.communityId, communityId));
		return Object.fromEntries(rows.map((row) => [row.userId, row.role]));
	}

	async function linked(communityId: string) {
		const rows = await db
			.select({ resourceId: schema.communityResources.resourceId })
			.from(schema.communityResources)
			.where(eq(schema.communityResources.communityId, communityId));
		return rows.map((row) => row.resourceId).sort();
	}

	async function relation(communityId: string, kind: string, legacyId: string) {
		const [row] = await db
			.select()
			.from(schema.communityLegacyRelations)
			.where(
				and(
					eq(schema.communityLegacyRelations.communityId, communityId),
					eq(schema.communityLegacyRelations.kind, kind),
					eq(schema.communityLegacyRelations.legacyId, legacyId),
				),
			);
		return row;
	}

	/** Todo lo que el importador escribe, para comprobar que no cambia nada. */
	async function snapshot() {
		const tables = [
			"communities",
			"community_members",
			"community_resources",
			"community_tags",
			"community_legacy_relations",
			"community_legacy_resolutions",
			"activity_events",
		];
		const out: Record<string, unknown> = {};
		for (const table of tables) {
			out[table] = (
				await pglite.query(`SELECT * FROM ${table} ORDER BY 1, 2`)
			).rows;
		}
		return JSON.stringify(out);
	}

	async function everything() {
		return snapshot();
	}

	describe("creación", () => {
		test("publicada con administrador: modalidad, estado, trazabilidad, miembros y etiquetas", async () => {
			await addUser(uidAccount("10"), "admin.diez@ejemplo.es");
			await addUser(uidAccount("11"), "miembro.once@ejemplo.es");
			await createCatalogKeyword(db, { label: "TIC", createdBy: "plataforma" });
			const result = await run(
				mapped({
					type: "community_private",
					admins: { "10": "admin.diez@ejemplo.es" },
					miembros: {
						"10": "admin.diez@ejemplo.es",
						"11": "miembro.once@ejemplo.es",
					},
					metadata: { labelsStr: ['"tic"', "sin catálogo"] },
				}),
			);
			expect(result.outcome).toBe("created");
			expect(result.status).toBe("published");
			expect(result.notices).toEqual([]);
			const id = result.communityId as string;
			const row = await getCommunity(id);
			expect(row).toMatchObject({
				title: "Comunidad sintética",
				description: "Descripción",
				visibility: "private",
				status: "published",
				importSource: "legacy-procomun",
				externalId: "700",
				legacySearchId: "EsSintetico700",
				legacyUrls: ["/comunidades/700"],
				createdBy: uidAccount("10"),
			});
			expect(row?.publishedAt).toBeInstanceOf(Date);
			expect(await members(id)).toEqual({
				[uidAccount("10")]: "admin",
				[uidAccount("11")]: "member",
			});
			expect(result.relations.admin).toEqual({
				applied: 1,
				alreadyApplied: 0,
				pending: 0,
			});
			expect(result.tagIssues).toEqual({ unmatched: 1 });
			const tags = await db
				.select({ label: schema.tags.label })
				.from(schema.communityTags)
				.innerJoin(schema.tags, eq(schema.tags.id, schema.communityTags.tagId))
				.where(eq(schema.communityTags.communityId, id));
			expect(tags).toEqual([{ label: "TIC" }]);
			expect(await everything()).not.toContain('@ejemplo.es"');
			expect(
				JSON.stringify(await db.select().from(schema.communityLegacyRelations)),
			).not.toContain("@");
		});

		test("published = 1 sin administrador resuelto: borrador, sin creador y no_admin", async () => {
			const result = await run(
				mapped({ admins: { "20": "no.existe@ejemplo.es" } }),
			);
			expect(result.status).toBe("draft");
			expect(result.notices).toEqual(["no_admin"]);
			const row = await getCommunity(result.communityId as string);
			expect(row?.status).toBe("draft");
			expect(row?.createdBy).toBeNull();
			expect(row?.publishedAt).toBeNull();
			expect(result.pending).toEqual([
				expect.objectContaining({
					kind: "admin",
					legacyId: uidAccount("20"),
					reason: "unresolved_user",
				}),
			]);
		});

		test("published = 0 con administrador: borrador sin aviso no_admin", async () => {
			await addUser(uidAccount("10"), "admin.diez@ejemplo.es");
			const result = await run(
				mapped({ published: 0, admins: { "10": "admin.diez@ejemplo.es" } }),
			);
			expect(result.status).toBe("draft");
			expect(result.notices).toEqual([]);
			expect(await members(result.communityId as string)).toEqual({
				[uidAccount("10")]: "admin",
			});
		});

		test("un administrador bloqueado o dado de baja no cuenta", async () => {
			await addUser(uidAccount("10"), "admin.diez@ejemplo.es");
			await db
				.update(schema.user)
				.set({ isActive: false })
				.where(eq(schema.user.id, uidAccount("10")));
			const result = await run(
				mapped({ admins: { "10": "admin.diez@ejemplo.es" } }),
			);
			expect(result.status).toBe("draft");
			expect(result.notices).toEqual(["no_admin"]);
			expect(result.pending[0]?.reason).toBe("inactive_user");
			expect(await members(result.communityId as string)).toEqual({});
		});

		test("ODE y artículos por idElasticSearch; los que faltan quedan pendientes sin bloquear", async () => {
			await addUser(uidAccount("10"), "admin.diez@ejemplo.es");
			await addResource("es_2023_sintetico_1");
			await addResource("1497000000001");
			await addResource("1497000000003", true);
			const result = await run(
				mapped({
					admins: { "10": "admin.diez@ejemplo.es" },
					odes: "[38001: es_2023_sintetico_1], [38002: es_2023_no_importado]",
					posts:
						"[19001: 1497000000001], [19002: 1497000000002], [19003: 1497000000003], 19004",
				}),
			);
			expect(result.outcome).toBe("created");
			expect(await linked(result.communityId as string)).toEqual([
				"res-1497000000001",
				"res-es_2023_sintetico_1",
			]);
			expect(result.relations.ode).toEqual({
				applied: 1,
				alreadyApplied: 0,
				pending: 1,
			});
			expect(result.relations.post).toEqual({
				applied: 1,
				alreadyApplied: 0,
				pending: 3,
			});
			expect(
				result.pending.map(({ kind, legacyId, legacySearchId, reason }) => ({
					kind,
					legacyId,
					legacySearchId,
					reason,
				})),
			).toEqual([
				{
					kind: "ode",
					legacyId: "38002",
					legacySearchId: "es_2023_no_importado",
					reason: "not_imported",
				},
				{
					kind: "post",
					legacyId: "19002",
					legacySearchId: "1497000000002",
					reason: "not_imported",
				},
				{
					kind: "post",
					legacyId: "19003",
					legacySearchId: "1497000000003",
					reason: "deleted_resource",
				},
				{
					kind: "post",
					legacyId: "19004",
					legacySearchId: null,
					reason: "missing_search_id",
				},
			]);
			for (const pending of result.pending) {
				expect(pending.relationId).toEqual(expect.any(String));
			}
		});

		test("dry-run no escribe nada", async () => {
			await addUser(uidAccount("10"), "admin.diez@ejemplo.es");
			const before = await snapshot();
			const result = await run(
				mapped({ admins: { "10": "admin.diez@ejemplo.es" } }),
				true,
			);
			expect(result.outcome).toBe("would_create");
			expect(result.status).toBe("published");
			expect(result.communityId).toBeNull();
			expect(await snapshot()).toBe(before);
		});
	});

	describe("reimportación (R-1)", () => {
		async function firstImport(extra: Partial<LegacyCommunityJson> = {}) {
			await addUser(uidAccount("10"), "admin.diez@ejemplo.es");
			await addUser(uidAccount("11"), "miembro.once@ejemplo.es");
			await addResource("es_sintetico_r1");
			const community = mapped({
				admins: { "10": "admin.diez@ejemplo.es" },
				miembros: { "11": "miembro.once@ejemplo.es" },
				odes: "[38001: es_sintetico_r1]",
				...extra,
			});
			const result = await run(community);
			return { community, id: result.communityId as string };
		}

		test("reimportar dos veces sin cambios no escribe nada", async () => {
			const { community } = await firstImport({
				admins: { "10": "admin.diez@ejemplo.es", "12": "falta@ejemplo.es" },
			});
			const before = await snapshot();
			const second = await run(community);
			expect(second.outcome).toBe("unchanged");
			expect(second.relations.admin).toEqual({
				applied: 0,
				alreadyApplied: 1,
				pending: 1,
			});
			expect(await run(community)).toMatchObject({ outcome: "unchanged" });
			expect(await snapshot()).toBe(before);
		});

		test("no devuelve a un miembro expulsado ni a quien se fue, ni un recurso desenlazado", async () => {
			const { community, id } = await firstImport();
			await addUser(uidAccount("12"), "admin.doce@ejemplo.es");
			await addCommunityMember(db, id, uidAccount("12"), "admin", "plataforma");
			// Expulsado por el administrador, y el administrador importado se va.
			await removeCommunityMember(db, id, uidAccount("11"), uidAccount("10"));
			await removeCommunityMember(db, id, uidAccount("10"), uidAccount("10"));
			await unlinkCommunityResource(db, id, "res-es_sintetico_r1");
			const result = await run(community);
			expect(result.outcome).toBe("unchanged");
			expect(await members(id)).toEqual({ [uidAccount("12")]: "admin" });
			expect(await linked(id)).toEqual([]);
		});

		test("no restaura el rol de un administrador degradado", async () => {
			const { community, id } = await firstImport();
			await setCommunityMemberRole(
				db,
				id,
				uidAccount("11"),
				"admin",
				"plataforma",
			);
			await setCommunityMemberRole(
				db,
				id,
				uidAccount("10"),
				"member",
				"plataforma",
			);
			await run(community);
			expect((await members(id))[uidAccount("10")]).toBe("member");
		});

		test("no pisa el título, la modalidad ni el estado cambiados en la plataforma", async () => {
			const { community, id } = await firstImport();
			await db
				.update(schema.communities)
				.set({ title: "Título editado", visibility: "private" })
				.where(eq(schema.communities.id, id));
			await setCommunityStatus(db, id, "draft", "plataforma");
			const result = await run(community);
			expect(result.outcome).toBe("unchanged");
			expect(await getCommunity(id)).toMatchObject({
				title: "Título editado",
				visibility: "private",
				status: "draft",
			});
		});

		test("actualiza la trazabilidad (urlDrupal e idElasticSearch)", async () => {
			const { id } = await firstImport();
			const result = await run(
				mapped({
					admins: { "10": "admin.diez@ejemplo.es" },
					miembros: { "11": "miembro.once@ejemplo.es" },
					odes: "[38001: es_sintetico_r1]",
					idElasticSearch: "EsNuevo",
					urlDrupal: ["/comunidades/700", "/comunidad/alias-antiguo"],
				}),
			);
			expect(result.outcome).toBe("updated");
			expect(await getCommunity(id)).toMatchObject({
				legacySearchId: "EsNuevo",
				legacyUrls: ["/comunidades/700", "/comunidad/alias-antiguo"],
			});
		});

		test("caso 607: el administrador importado después entra, pero la comunidad sigue en borrador", async () => {
			await addUser(uidAccount("11"), "miembro.once@ejemplo.es");
			const community = mapped({
				published: 1,
				admins: { "30": "admin.tardio@ejemplo.es" },
				miembros: { "11": "miembro.once@ejemplo.es" },
			});
			const first = await run(community);
			expect(first.status).toBe("draft");
			expect(first.notices).toEqual(["no_admin"]);
			const id = first.communityId as string;

			await addUser(uidAccount("30"), "admin.tardio@ejemplo.es");
			const second = await run(community);
			expect(second.outcome).toBe("updated");
			expect(second.status).toBe("draft");
			expect(second.notices).toEqual(["admin_resolved_draft"]);
			expect((await members(id))[uidAccount("30")]).toBe("admin");
			expect((await getCommunity(id))?.status).toBe("draft");
			expect((await relation(id, "admin", uidAccount("30")))?.status).toBe(
				"applied",
			);
		});

		test("un recurso importado después se enlaza al reimportar", async () => {
			const { community, id } = await firstImport({
				odes: "[38001: es_sintetico_r1], [38002: es_sintetico_tarde]",
			});
			expect(await linked(id)).toEqual(["res-es_sintetico_r1"]);
			await addResource("es_sintetico_tarde");
			const result = await run(community);
			expect(result.outcome).toBe("updated");
			expect(await linked(id)).toEqual([
				"res-es_sintetico_r1",
				"res-es_sintetico_tarde",
			]);
		});
	});

	describe("identidad por UID (R-5)", () => {
		test("(1) UID y correo en cuentas distintas: no se asigna a ninguna e identity_conflict sin correo", async () => {
			await addUser(uidAccount("40"), "titular.uid@ejemplo.es");
			await addUser("cuenta-b", "reasignado@ejemplo.es");
			await addUser(uidAccount("10"), "admin.diez@ejemplo.es");
			const result = await run(
				mapped({
					admins: { "10": "admin.diez@ejemplo.es" },
					miembros: { "40": "reasignado@ejemplo.es" },
				}),
			);
			const id = result.communityId as string;
			expect(await members(id)).toEqual({ [uidAccount("10")]: "admin" });
			expect(result.pending).toEqual([
				expect.objectContaining({
					kind: "member",
					legacyId: uidAccount("40"),
					reason: "identity_conflict",
				}),
			]);
			expect((await relation(id, "member", uidAccount("40")))?.reason).toBe(
				"identity_conflict",
			);
			expect(JSON.stringify(result)).not.toContain("@");
		});

		test("(2) el único administrador en conflicto deja la comunidad en borrador con no_admin", async () => {
			await addUser(uidAccount("40"), "titular.uid@ejemplo.es");
			await addUser("cuenta-b", "reasignado@ejemplo.es");
			const result = await run(
				mapped({ admins: { "40": "reasignado@ejemplo.es" } }),
			);
			expect(result.status).toBe("draft");
			expect(result.notices).toEqual(["no_admin"]);
			expect(await members(result.communityId as string)).toEqual({});
		});

		test("(3) UID resuelto con el correo coincidente o sin correo: se asigna a la cuenta del UID", async () => {
			await addUser(uidAccount("10"), "Admin.Diez@ejemplo.es");
			await addUser(uidAccount("11"), "miembro.once@ejemplo.es");
			const result = await run(
				mapped({
					admins: { "10": " admin.diez@EJEMPLO.es" },
					miembros: { "11": "-" },
				}),
			);
			expect(await members(result.communityId as string)).toEqual({
				[uidAccount("10")]: "admin",
				[uidAccount("11")]: "member",
			});
		});

		test("(4) el correo coincide con una cuenta sin vínculo y el UID no tiene cuenta: no se asigna", async () => {
			await addUser(uidAccount("10"), "admin.diez@ejemplo.es");
			await addUser("cuenta-sin-vinculo", "suelta@ejemplo.es");
			const result = await run(
				mapped({
					admins: { "10": "admin.diez@ejemplo.es" },
					miembros: { "50": "suelta@ejemplo.es" },
				}),
			);
			expect(await members(result.communityId as string)).toEqual({
				[uidAccount("10")]: "admin",
			});
			expect(result.pending[0]).toMatchObject({
				kind: "member",
				reason: "identity_conflict",
			});
		});

		test("(5) tras vincular el UID, la reimportación aplica la relación una sola vez", async () => {
			await addUser(uidAccount("10"), "admin.diez@ejemplo.es");
			const community = mapped({
				admins: { "10": "admin.diez@ejemplo.es" },
				miembros: { "60": "nueva@ejemplo.es" },
			});
			const first = await run(community);
			const id = first.communityId as string;
			expect(first.pending[0]?.reason).toBe("unresolved_user");

			await addUser(uidAccount("60"), "nueva@ejemplo.es");
			const second = await run(community);
			expect(second.relations.member).toEqual({
				applied: 1,
				alreadyApplied: 0,
				pending: 0,
			});
			expect((await members(id))[uidAccount("60")]).toBe("member");

			await removeCommunityMember(db, id, uidAccount("60"), uidAccount("60"));
			const third = await run(community);
			expect(third.outcome).toBe("unchanged");
			expect((await members(id))[uidAccount("60")]).toBeUndefined();
		});
	});

	describe("resolución manual de identity_conflict (R-7)", () => {
		const A = uidAccount("70");

		async function conflict(kind: "admin" | "member" = "admin") {
			await addUser(A, "titular.a@ejemplo.es");
			await addUser("cuenta-b", "reasignado.b@ejemplo.es");
			await addUser("admin-comunidad", "otra.admin@ejemplo.es", "editor");
			if (kind === "member") {
				await addUser(uidAccount("10"), "admin.diez@ejemplo.es");
			}
			const community = mapped({
				admins:
					kind === "admin"
						? { "70": "reasignado.b@ejemplo.es" }
						: { "10": "admin.diez@ejemplo.es" },
				miembros: kind === "member" ? { "70": "reasignado.b@ejemplo.es" } : "-",
			});
			const result = await run(community);
			return { community, id: result.communityId as string, result };
		}

		function resolve(
			communityId: string,
			overrides: Partial<
				Parameters<typeof registerCommunityLegacyResolution>[1]
			> = {},
		) {
			return registerCommunityLegacyResolution(db, {
				communityId,
				kind: "admin",
				legacyId: A,
				userId: A,
				resolvedBy: "plataforma",
				...overrides,
			});
		}

		async function resolutions() {
			return db.select().from(schema.communityLegacyResolutions);
		}

		async function eventTypes() {
			const rows = await db
				.select({ type: schema.activityEvents.type })
				.from(schema.activityEvents);
			return rows.map((row) => row.type).sort();
		}

		test("pasos 1 a 8 y 11: conflicto, resolución por un admin, aplicación única y publicación explícita", async () => {
			// 1
			const { community, id, result } = await conflict();
			expect(result.pending[0]?.reason).toBe("identity_conflict");
			expect(result.status).toBe("draft");
			expect(result.notices).toEqual(["no_admin"]);
			expect(await members(id)).toEqual({});
			// 2
			const again = await run(community);
			expect(again.outcome).toBe("unchanged");
			expect(again.pending[0]?.reason).toBe("identity_conflict");
			// 3: ni una cuenta sin rol admin ni el usuario de sistema
			await expect(
				resolve(id, { resolvedBy: "admin-comunidad" }),
			).rejects.toMatchObject({ status: 403 });
			expect(await resolutions()).toEqual([]);
			// 5
			const created = await resolve(id, { note: "Revisado con la unidad" });
			expect(created).toMatchObject({ userId: A, legacyId: A, kind: "admin" });
			const [row] = await resolutions();
			expect(row).toMatchObject({
				resolvedBy: "plataforma",
				userId: A,
				legacyId: A,
				revokedAt: null,
			});
			expect(await eventTypes()).toEqual([
				"community_legacy_resolution_created",
			]);
			await expect(resolve(id)).rejects.toMatchObject({ status: 409 });
			// 6
			const applied = await run(community);
			expect(applied.outcome).toBe("updated");
			expect(await members(id)).toEqual({ [A]: "admin" });
			expect(applied.appliedByResolution).toEqual([
				{ kind: "admin", legacyId: A, userId: A },
			]);
			expect(applied.notices).toEqual(["admin_resolved_draft"]);
			expect(applied.status).toBe("draft");
			expect((await relation(id, "admin", A))?.status).toBe("applied");
			// 7
			const before = await snapshot();
			expect((await run(community)).outcome).toBe("unchanged");
			expect(await snapshot()).toBe(before);
			expect((await getCommunity(id))?.status).toBe("draft");
			// 8
			await setCommunityStatus(db, id, "published", A);
			expect((await getCommunity(id))?.status).toBe("published");
			// 11
			const everythingNow = await everything();
			expect(everythingNow).not.toContain("reasignado.b@ejemplo.es");
			expect(JSON.stringify(applied)).not.toContain("@");
		});

		test("paso 4: con el UID sin vincular a una cuenta activa se rechaza", async () => {
			const { id } = await conflict();
			await softDeleteUser(db, A, "plataforma");
			await expect(resolve(id)).rejects.toMatchObject({ status: 409 });
			await db.delete(schema.user).where(eq(schema.user.id, A));
			await expect(resolve(id)).rejects.toMatchObject({ status: 409 });
			expect(await resolutions()).toEqual([]);
		});

		test("solo para una relación pendiente en identity_conflict y para la cuenta del UID", async () => {
			const { id } = await conflict();
			await expect(resolve(id, { userId: "cuenta-b" })).rejects.toMatchObject({
				status: 409,
			});
			await expect(
				resolve(id, { legacyId: uidAccount("999") }),
			).rejects.toMatchObject({ status: 404 });
			await expect(
				resolve(id, { note: "era reasignado.b@ejemplo.es" }),
			).rejects.toMatchObject({ status: 400 });
			expect(await resolutions()).toEqual([]);
		});

		test("con kind = member asigna la membresía una vez y no cambia el estado", async () => {
			const { community, id } = await conflict("member");
			expect((await getCommunity(id))?.status).toBe("published");
			await resolve(id, { kind: "member" });
			const applied = await run(community);
			expect(await members(id)).toEqual({
				[uidAccount("10")]: "admin",
				[A]: "member",
			});
			expect(applied.notices).toEqual([]);
			expect((await getCommunity(id))?.status).toBe("published");
			expect((await run(community)).outcome).toBe("unchanged");
		});

		describe("revocación e invalidación", () => {
			test("revocada antes de aplicarse: sigue identity_conflict y nadie recibe el rol", async () => {
				const { community, id } = await conflict();
				const created = await resolve(id);
				await revokeCommunityLegacyResolution(db, {
					resolutionId: created.id,
					revokedBy: "plataforma",
				});
				const result = await run(community);
				expect(result.pending[0]?.reason).toBe("identity_conflict");
				expect(await members(id)).toEqual({});
				expect(await eventTypes()).toEqual([
					"community_legacy_resolution_created",
					"community_legacy_resolution_revoked",
				]);
			});

			test("revocada después de aplicarse: A conserva el rol, sin segunda aplicación ni conflicto", async () => {
				const { community, id } = await conflict();
				const created = await resolve(id);
				await run(community);
				await revokeCommunityLegacyResolution(db, {
					resolutionId: created.id,
					revokedBy: "plataforma",
				});
				const result = await run(community);
				expect(result.outcome).toBe("unchanged");
				expect(result.pending).toEqual([]);
				expect(await members(id)).toEqual({ [A]: "admin" });
				expect((await relation(id, "admin", A))?.status).toBe("applied");
			});

			test("solo un admin revoca", async () => {
				const { id } = await conflict();
				const created = await resolve(id);
				await expect(
					revokeCommunityLegacyResolution(db, {
						resolutionId: created.id,
						revokedBy: "admin-comunidad",
					}),
				).rejects.toMatchObject({ status: 403 });
			});

			test("la cuenta del UID se da de baja antes de aplicarse: la resolución no vale", async () => {
				const { community, id } = await conflict();
				await resolve(id);
				await softDeleteUser(db, A, "plataforma");
				const result = await run(community);
				expect(result.pending[0]?.reason).toBe("identity_conflict");
				expect(await members(id)).toEqual({});
			});

			test("cambia la cuenta vinculada al UID antes de aplicarse: la resolución no vale", async () => {
				const { community, id } = await conflict();
				await resolve(id);
				// La cuenta de A se purga y el UID pasa a otra cuenta nueva.
				await db.delete(schema.user).where(eq(schema.user.id, A));
				await addUser(A, "otra.persona@ejemplo.es");
				const result = await run(community);
				expect(result.pending[0]?.reason).toBe("identity_conflict");
				expect(await members(id)).toEqual({});
			});
		});
	});

	test("findLegacyCommunityByExternalId busca por el ID de Drupal", async () => {
		const result: ImportLegacyCommunityResult = await run(mapped());
		expect(await findLegacyCommunityByExternalId(db, "700")).toMatchObject({
			id: result.communityId,
		});
		expect(await findLegacyCommunityByExternalId(db, "701")).toBeNull();
	});
});
