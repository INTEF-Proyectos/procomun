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
	getCommunityById,
	listCommunitiesForReview,
	setCommunityStatus,
} from "./communities.ts";
import {
	addCommunityMember,
	countActiveCommunityAdmins,
	getCommunityMembership,
	listCommunityMembers,
	listPublishedCommunitiesWithoutActiveAdmin,
	removeCommunityMember,
	setCommunityMemberRole,
} from "./community-members.ts";
import type { DrizzleDB } from "./shared.ts";
import { setUserBlocked, softDeleteUser, updateUser } from "./users.ts";

describe("miembros y administrador obligatorio (#493, R-2, Q-8)", () => {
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
			DROP TRIGGER IF EXISTS communities_fail ON communities;
			DELETE FROM communities;
			DELETE FROM activity_events;
			DELETE FROM "user";
		`);
		for (const id of ["ana", "bea", "carlos", "plataforma"]) {
			await db.insert(schema.user).values({
				id,
				email: `${id}@ejemplo.test`,
				name: id,
				role: id === "plataforma" ? "admin" : "reader",
				emailVerified: true,
			});
		}
	});

	async function community(creator = "ana") {
		const { id } = await createCommunityRequest(db, {
			title: "Comunidad",
			description: "Descripción",
			visibility: "private",
			createdBy: creator,
		});
		await approveCommunity(db, id, "plataforma");
		return id;
	}

	async function status(id: string) {
		return (await getCommunityById(db, id))?.status;
	}

	async function eventTypes() {
		const rows = await db
			.select({ type: schema.activityEvents.type })
			.from(schema.activityEvents);
		return rows.map((row) => row.type);
	}

	test("la lista de miembros no lleva correos", async () => {
		const id = await community();
		await addCommunityMember(db, id, "bea", "member", "ana");
		const members = await listCommunityMembers(db, id);
		expect(members.map(({ id, role }) => ({ id, role }))).toEqual([
			{ id: "ana", role: "admin" },
			{ id: "bea", role: "member" },
		]);
		expect(JSON.stringify(members)).not.toContain("@");
	});

	test("añadir como miembro a quien ya administra no lo degrada", async () => {
		const id = await community();
		await addCommunityMember(db, id, "ana", "member", "plataforma");
		expect((await getCommunityMembership(db, id, "ana"))?.role).toBe("admin");
	});

	test("no se da de alta a una cuenta bloqueada", async () => {
		const id = await community();
		await setUserBlocked(db, "bea", true);
		const error = await addCommunityMember(
			db,
			id,
			"bea",
			"admin",
			"plataforma",
		).catch((e) => e);
		expect(error.status).toBe(409);
	});

	describe("acciones que dejarían una publicada sin administrador (RF-017, RF-018)", () => {
		test("el último administrador no se degrada, no se expulsa ni se va", async () => {
			const id = await community();
			for (const action of [
				() => setCommunityMemberRole(db, id, "ana", "member", "ana"),
				() => removeCommunityMember(db, id, "ana", "plataforma"),
				() => removeCommunityMember(db, id, "ana", "ana"),
			]) {
				expect((await action().catch((e) => e)).status).toBe(409);
			}
			expect((await getCommunityMembership(db, id, "ana"))?.role).toBe("admin");
		});

		test("un administrador bloqueado no cuenta como el otro administrador", async () => {
			const id = await community();
			await addCommunityMember(db, id, "bea", "admin", "ana");
			await db
				.update(schema.user)
				.set({ isActive: false })
				.where(eq(schema.user.id, "bea"));
			const error = await removeCommunityMember(db, id, "ana", "ana").catch(
				(e) => e,
			);
			expect(error.status).toBe(409);
		});

		test("con otro administrador activo sí se puede", async () => {
			const id = await community();
			await addCommunityMember(db, id, "bea", "admin", "ana");
			await setCommunityMemberRole(db, id, "ana", "member", "bea");
			await removeCommunityMember(db, id, "ana", "ana");
			expect(await getCommunityMembership(db, id, "ana")).toBeNull();
			expect(await status(id)).toBe("published");
			expect(await eventTypes()).toEqual(
				expect.arrayContaining([
					"community_member_role_changed",
					"community_left",
				]),
			);
		});

		test("en un borrador el último administrador sí puede irse", async () => {
			const id = await community();
			await setCommunityStatus(db, id, "draft", "ana");
			await removeCommunityMember(db, id, "ana", "ana");
			expect(await countActiveCommunityAdmins(db, id)).toBe(0);
		});
	});

	describe("baja lógica de la cuenta (R-2)", () => {
		test("la del único administrador pasa la comunidad a borrador y conserva la membresía", async () => {
			const id = await community();
			await softDeleteUser(db, "ana", "plataforma");
			expect(await status(id)).toBe("draft");
			expect((await getCommunityMembership(db, id, "ana"))?.role).toBe("admin");
			expect(await eventTypes()).toContain(
				"community_unpublished_without_admin",
			);
			expect(
				(await listCommunitiesForReview(db, { withoutAdmin: true })).data.map(
					({ id }) => id,
				),
			).toEqual([id]);
		});

		test("si queda otro administrador, sigue publicada", async () => {
			const id = await community();
			await addCommunityMember(db, id, "bea", "admin", "ana");
			await softDeleteUser(db, "ana", "plataforma");
			expect(await status(id)).toBe("published");
		});

		test("si falla el cambio de estado, la cuenta no queda dada de baja", async () => {
			const id = await community();
			await pglite.exec(`
				CREATE OR REPLACE FUNCTION communities_fail_fn() RETURNS trigger AS $$
				BEGIN RAISE EXCEPTION 'fallo forzado'; END $$ LANGUAGE plpgsql;
				CREATE TRIGGER communities_fail BEFORE UPDATE ON communities
				FOR EACH ROW EXECUTE FUNCTION communities_fail_fn();
			`);
			await expect(softDeleteUser(db, "ana", "plataforma")).rejects.toThrow();
			await pglite.exec("DROP TRIGGER communities_fail ON communities");
			const [ana] = await db
				.select({ deletedAt: schema.user.deletedAt })
				.from(schema.user)
				.where(eq(schema.user.id, "ana"));
			expect(ana?.deletedAt).toBeNull();
			expect(await status(id)).toBe("published");
		});
	});

	describe("cuenta bloqueada (Q-8, opción B)", () => {
		test("bloquear al único administrador pasa la comunidad a borrador", async () => {
			const id = await community();
			await setUserBlocked(db, "ana", true, undefined, "plataforma");
			expect(await status(id)).toBe("draft");
		});

		test("también al bloquear desde la edición del usuario", async () => {
			const id = await community();
			await updateUser(db, "ana", { isActive: false }, "plataforma");
			expect(await status(id)).toBe("draft");
		});

		test("desbloquear devuelve el rol pero no la publica sola", async () => {
			const id = await community();
			await setUserBlocked(db, "ana", true, undefined, "plataforma");
			await setUserBlocked(db, "ana", false);
			expect(await status(id)).toBe("draft");
			expect(await countActiveCommunityAdmins(db, id)).toBe(1);
		});
	});

	test("communities:check lista las publicadas sin administrador activo", async () => {
		const ok = await community();
		const broken = await community("bea");
		// Escritura directa que se salta el servicio: es lo que vigila el diagnóstico.
		await db
			.update(schema.user)
			.set({ isActive: false })
			.where(eq(schema.user.id, "bea"));
		const rows = await listPublishedCommunitiesWithoutActiveAdmin(db);
		expect(rows.map(({ id }) => id)).toEqual([broken]);
		expect(rows.map(({ id }) => id)).not.toContain(ok);
	});

	describe("cuenta bloqueada con estado incoherente (#715)", () => {
		/**
		 * `banned = true` sin tocar `is_active`, el estado que podía dejar el
		 * alta administrativa de Better Auth. Better Auth le impide entrar,
		 * pero los flags almacenados se contradicen.
		 */
		async function markBannedKeepingActive(userId: string) {
			await db
				.update(schema.user)
				.set({ isActive: true, banned: true })
				.where(eq(schema.user.id, userId));
		}

		test("no cuenta como administradora aunque is_active siga en true", async () => {
			const id = await community();
			await markBannedKeepingActive("ana");
			expect(await countActiveCommunityAdmins(db, id)).toBe(0);
		});

		test("no se le asigna como administradora", async () => {
			const id = await community();
			await markBannedKeepingActive("bea");
			const alta = await addCommunityMember(
				db,
				id,
				"bea",
				"admin",
				"ana",
			).catch((e) => e);
			expect(alta.status).toBe(409);
			expect(await getCommunityMembership(db, id, "bea")).toBeNull();

			await addCommunityMember(db, id, "carlos", "member", "ana");
			await markBannedKeepingActive("carlos");
			const ascenso = await setCommunityMemberRole(
				db,
				id,
				"carlos",
				"admin",
				"ana",
			).catch((e) => e);
			expect(ascenso.status).toBe(409);
			expect((await getCommunityMembership(db, id, "carlos"))?.role).toBe(
				"member",
			);
		});

		test("no se publica una comunidad si su único administrador está bloqueado", async () => {
			const id = await community();
			await setCommunityStatus(db, id, "draft", "ana");
			await markBannedKeepingActive("ana");
			const error = await setCommunityStatus(db, id, "published", "ana").catch(
				(e) => e,
			);
			expect(error.status).toBe(409);
			expect(await status(id)).toBe("draft");
		});

		test("no se aprueba una solicitud cuyo creador está bloqueado", async () => {
			const { id } = await createCommunityRequest(db, {
				title: "Solicitud",
				description: "Descripción",
				visibility: "private",
				createdBy: "ana",
			});
			await markBannedKeepingActive("ana");
			const error = await approveCommunity(db, id, "plataforma").catch(
				(e) => e,
			);
			expect(error.status).toBe(409);
		});

		test("communities:check lo detecta aunque is_active siga en true", async () => {
			const broken = await community("bea");
			await markBannedKeepingActive("bea");
			const rows = await listPublishedCommunitiesWithoutActiveAdmin(db);
			expect(rows.map(({ id }) => id)).toContain(broken);
		});
	});
});
