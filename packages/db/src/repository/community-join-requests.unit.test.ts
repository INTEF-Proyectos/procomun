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
	listUserCommunities,
	setCommunityStatus,
} from "./communities.ts";
import {
	createCommunityJoinRequest,
	decideCommunityJoinRequest,
	getPendingCommunityJoinRequest,
	listCommunityJoinRequests,
	withdrawCommunityJoinRequest,
} from "./community-join-requests.ts";
import { CommunityError, getCommunityMembership } from "./community-members.ts";
import type { DrizzleDB } from "./shared.ts";

/**
 * Solicitudes de ingreso (#493, F3, RF-014, RF-015, R-3). La tabla solo
 * guarda las pendientes: aceptar, rechazar o retirar borra la fila con su
 * mensaje en la misma transacción.
 */
describe("solicitudes de ingreso (#493, F3)", () => {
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

	async function community(visibility: "public" | "private" = "private") {
		const { id } = await createCommunityRequest(db, {
			title: "Comunidad",
			description: "Descripción",
			visibility,
			createdBy: "ana",
		});
		await approveCommunity(db, id, "plataforma");
		return id;
	}

	async function requestRows(communityId: string) {
		return db
			.select()
			.from(schema.communityJoinRequests)
			.where(eq(schema.communityJoinRequests.communityId, communityId));
	}

	async function events() {
		return db
			.select({
				type: schema.activityEvents.type,
				description: schema.activityEvents.description,
				metadata: schema.activityEvents.metadata,
			})
			.from(schema.activityEvents);
	}

	test("pública y privada crean una solicitud pendiente, sin incorporar al momento (Q-13)", async () => {
		for (const visibility of ["public", "private"] as const) {
			const id = await community(visibility);
			const created = await createCommunityJoinRequest(db, id, "bea", "Hola");
			expect(created.id).toEqual(expect.any(String));
			expect(await getCommunityMembership(db, id, "bea")).toBeNull();
			expect(await getPendingCommunityJoinRequest(db, id, "bea")).toEqual({
				id: created.id,
				createdAt: expect.any(Date),
			});
		}
	});

	test("409 si ya es miembro o ya tiene una pendiente", async () => {
		const id = await community();
		await expect(
			createCommunityJoinRequest(db, id, "ana", null),
		).rejects.toMatchObject({ status: 409 });
		await createCommunityJoinRequest(db, id, "bea", null);
		await expect(
			createCommunityJoinRequest(db, id, "bea", null),
		).rejects.toMatchObject({ status: 409 });
	});

	test("solo en publicadas y solo con la cuenta activa", async () => {
		const id = await community();
		await setCommunityStatus(db, id, "draft", "ana");
		await expect(
			createCommunityJoinRequest(db, id, "bea", null),
		).rejects.toMatchObject({ status: 404 });
		await setCommunityStatus(db, id, "published", "ana");
		await db
			.update(schema.user)
			.set({ isActive: false })
			.where(eq(schema.user.id, "bea"));
		await expect(
			createCommunityJoinRequest(db, id, "bea", null),
		).rejects.toMatchObject({ status: 409 });
	});

	test("aceptada: crea la membresía y borra la fila con su mensaje; el evento no lleva el mensaje (R-3)", async () => {
		const id = await community();
		const { id: requestId } = await createCommunityJoinRequest(
			db,
			id,
			"bea",
			"Mensaje privado de Bea",
		);
		await decideCommunityJoinRequest(db, id, requestId, "accept", "ana");
		expect(await requestRows(id)).toEqual([]);
		expect(await getCommunityMembership(db, id, "bea")).toEqual({
			role: "member",
			addedBy: "ana",
		});
		const accepted = (await events()).filter(
			(e) => e.type === "community_join_request_accepted",
		);
		expect(accepted).toHaveLength(1);
		expect(JSON.stringify(accepted)).not.toContain("Mensaje privado");
		expect(accepted[0]?.metadata).toMatchObject({
			communityId: id,
			targetUserId: "bea",
		});
	});

	test("rechazada: borra la fila con su mensaje y no crea la membresía (R-3)", async () => {
		const id = await community();
		const { id: requestId } = await createCommunityJoinRequest(
			db,
			id,
			"bea",
			"Mensaje privado de Bea",
		);
		await decideCommunityJoinRequest(db, id, requestId, "reject", "plataforma");
		expect(await requestRows(id)).toEqual([]);
		expect(await getCommunityMembership(db, id, "bea")).toBeNull();
		const all = await events();
		expect(all.map((e) => e.type)).toContain("community_join_request_rejected");
		expect(JSON.stringify(all)).not.toContain("Mensaje privado");
		// Puede volver a pedirlo.
		await createCommunityJoinRequest(db, id, "bea", null);
	});

	test("retirada: quien la pidió la borra con su mensaje (R-3)", async () => {
		const id = await community();
		await createCommunityJoinRequest(db, id, "bea", "Mensaje privado de Bea");
		await withdrawCommunityJoinRequest(db, id, "bea");
		expect(await requestRows(id)).toEqual([]);
		expect(await getCommunityMembership(db, id, "bea")).toBeNull();
		const all = await events();
		expect(all.map((e) => e.type)).toContain(
			"community_join_request_withdrawn",
		);
		expect(JSON.stringify(all)).not.toContain("Mensaje privado");
		await expect(
			withdrawCommunityJoinRequest(db, id, "bea"),
		).rejects.toMatchObject({ status: 404 });
	});

	test("una solicitud de otra comunidad o ya decidida da 404", async () => {
		const id = await community();
		const otherId = await community("public");
		const { id: requestId } = await createCommunityJoinRequest(
			db,
			id,
			"bea",
			null,
		);
		const wrong = decideCommunityJoinRequest(
			db,
			otherId,
			requestId,
			"accept",
			"ana",
		);
		await expect(wrong).rejects.toBeInstanceOf(CommunityError);
		await expect(wrong).rejects.toMatchObject({ status: 404 });
		await decideCommunityJoinRequest(db, id, requestId, "reject", "ana");
		await expect(
			decideCommunityJoinRequest(db, id, requestId, "accept", "ana"),
		).rejects.toMatchObject({ status: 404 });
	});

	test("no acepta la solicitud de una cuenta que ya no está activa", async () => {
		const id = await community();
		const { id: requestId } = await createCommunityJoinRequest(
			db,
			id,
			"bea",
			null,
		);
		await db
			.update(schema.user)
			.set({ deletedAt: new Date() })
			.where(eq(schema.user.id, "bea"));
		await expect(
			decideCommunityJoinRequest(db, id, requestId, "accept", "ana"),
		).rejects.toMatchObject({ status: 409 });
		expect(await getCommunityMembership(db, id, "bea")).toBeNull();
	});

	test("«Mis comunidades» lista las solicitudes de ingreso pendientes de la cuenta", async () => {
		const id = await community();
		await createCommunityJoinRequest(db, id, "bea", "Hola");
		const mine = await listUserCommunities(db, "bea");
		expect(mine.joinRequests).toEqual([
			{
				communityId: id,
				slug: expect.any(String),
				title: "Comunidad",
				createdAt: expect.any(Date),
			},
		]);
		expect((await listUserCommunities(db, "carlos")).joinRequests).toEqual([]);
	});

	test("el listado para quien gestiona lleva nombre y mensaje, nunca el correo, y solo cuentas activas", async () => {
		const id = await community();
		await createCommunityJoinRequest(db, id, "bea", "Hola");
		await createCommunityJoinRequest(db, id, "carlos", null);
		await db
			.update(schema.user)
			.set({ isActive: false })
			.where(eq(schema.user.id, "carlos"));
		const list = await listCommunityJoinRequests(db, id);
		expect(list).toEqual([
			{
				id: expect.any(String),
				userId: "bea",
				name: "bea",
				image: null,
				message: "Hola",
				createdAt: expect.any(Date),
			},
		]);
		expect(JSON.stringify(list)).not.toContain("@");
	});
});
