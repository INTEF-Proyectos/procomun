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
import { approveCommunity, createCommunityRequest } from "./communities.ts";
import {
	createCommunityInvitation,
	expireCommunityInvitations,
	getCommunityInvitation,
	getCommunityInvitationForAccount,
	hashInvitationToken,
	listAccountCommunityInvitations,
	listCommunityInvitations,
	respondToCommunityInvitation,
	revokeCommunityInvitation,
} from "./community-invitations.ts";
import { getCommunityMembership } from "./community-members.ts";
import type { DrizzleDB } from "./shared.ts";

/**
 * Invitaciones por correo (#493, F3, RF-016, RF-039, R-3, R-6). Al cerrarse,
 * la fila conserva estado y fechas, pero no el correo ni el hash del token.
 * Solo se ven y se responden desde una cuenta activa cuyo correo coincide y
 * está verificado, por el enlace y por «Mis comunidades».
 */
describe("invitaciones (#493, F3)", () => {
	let pglite: PGlite;
	let db: DrizzleDB;
	let communityId: string;

	const ACCOUNTS = {
		ana: { emailVerified: true },
		invitada: { emailVerified: true },
		sinverificar: { emailVerified: false },
		otra: { emailVerified: true },
		baja: { emailVerified: true, deletedAt: new Date() },
		bloqueada: { emailVerified: true, isActive: false },
		plataforma: { emailVerified: true },
	} as const;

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
		for (const [id, extra] of Object.entries(ACCOUNTS)) {
			await db.insert(schema.user).values({
				id,
				// Mayúsculas en la cuenta: la comparación no las distingue.
				email: `${id.toUpperCase()}@Ejemplo.test`,
				name: id,
				role: id === "plataforma" ? "admin" : "reader",
				...extra,
			});
		}
		const { id } = await createCommunityRequest(db, {
			title: "Comunidad",
			description: "Descripción",
			visibility: "private",
			createdBy: "ana",
		});
		await approveCommunity(db, id, "plataforma");
		communityId = id;
	});

	async function invite(email: string) {
		return createCommunityInvitation(db, {
			communityId,
			email,
			invitedBy: "ana",
		});
	}

	async function row(id: string) {
		const [found] = await db
			.select()
			.from(schema.communityInvitations)
			.where(eq(schema.communityInvitations.id, id));
		return found;
	}

	function expectClosedWithoutEmail(
		found: Awaited<ReturnType<typeof row>>,
		status: string,
	) {
		expect(found?.status).toBe(status);
		expect(found?.email).toBeNull();
		expect(found?.tokenHash).toBeNull();
		expect(found?.decidedAt).toBeInstanceOf(Date);
		expect(found?.createdAt).toBeInstanceOf(Date);
	}

	test("guarda el correo normalizado y solo el SHA-256 del token, con 14 días de caducidad", async () => {
		const before = Date.now();
		const created = await invite("  Invitada@EJEMPLO.test ");
		const found = await row(created.id);
		expect(found?.email).toBe("invitada@ejemplo.test");
		expect(found?.role).toBe("member");
		expect(found?.status).toBe("pending");
		expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(found?.tokenHash).toBe(hashInvitationToken(created.token));
		expect(found?.tokenHash).not.toContain(created.token);
		const days = (created.expiresAt.getTime() - before) / 86_400_000;
		expect(days).toBeGreaterThan(13.99);
		expect(days).toBeLessThan(14.01);
		const sent = await db
			.select()
			.from(schema.activityEvents)
			.where(eq(schema.activityEvents.type, "community_invitation_sent"));
		expect(sent).toHaveLength(1);
		expect(JSON.stringify(sent)).not.toContain("@");
	});

	test("dos invitaciones pendientes al mismo correo en la misma comunidad: 409", async () => {
		await invite("invitada@ejemplo.test");
		await expect(invite("INVITADA@ejemplo.test")).rejects.toMatchObject({
			status: 409,
		});
	});

	test("la respuesta es la misma exista o no una cuenta con ese correo (RF-016, R-6.5)", async () => {
		const withAccount = await invite("invitada@ejemplo.test");
		const withoutAccount = await invite("nadie@ejemplo.test");
		expect(Object.keys(withAccount).sort()).toEqual(
			Object.keys(withoutAccount).sort(),
		);
	});

	describe("cierre: no quedan ni el correo ni el hash del token (R-3)", () => {
		test("aceptada", async () => {
			const created = await invite("invitada@ejemplo.test");
			await respondToCommunityInvitation(
				db,
				"invitada",
				{ token: created.token },
				"accept",
			);
			expectClosedWithoutEmail(await row(created.id), "accepted");
			expect(await getCommunityMembership(db, communityId, "invitada")).toEqual(
				{ role: "member", addedBy: "ana" },
			);
		});

		test("rechazada", async () => {
			const created = await invite("invitada@ejemplo.test");
			await respondToCommunityInvitation(
				db,
				"invitada",
				{ id: created.id },
				"decline",
			);
			expectClosedWithoutEmail(await row(created.id), "declined");
			expect(
				await getCommunityMembership(db, communityId, "invitada"),
			).toBeNull();
		});

		test("caducada, al usarla y con el barrido de todas", async () => {
			const first = await invite("invitada@ejemplo.test");
			const second = await invite("nadie@ejemplo.test");
			await db
				.update(schema.communityInvitations)
				.set({ expiresAt: new Date(Date.now() - 1000) });
			// Al usarla: 404 y queda caducada.
			await expect(
				respondToCommunityInvitation(
					db,
					"invitada",
					{ token: first.token },
					"accept",
				),
			).rejects.toMatchObject({ status: 404 });
			expectClosedWithoutEmail(await row(first.id), "expired");
			expect(
				await getCommunityMembership(db, communityId, "invitada"),
			).toBeNull();
			// El barrido cierra el resto.
			expect(await expireCommunityInvitations(db)).toBe(1);
			expectClosedWithoutEmail(await row(second.id), "expired");
			expect(await expireCommunityInvitations(db)).toBe(0);
		});

		test("revocada", async () => {
			const created = await invite("invitada@ejemplo.test");
			await revokeCommunityInvitation(db, communityId, created.id, "ana");
			expectClosedWithoutEmail(await row(created.id), "revoked");
			await expect(
				respondToCommunityInvitation(
					db,
					"invitada",
					{ token: created.token },
					"accept",
				),
			).rejects.toMatchObject({ status: 404 });
			await expect(
				revokeCommunityInvitation(db, communityId, created.id, "ana"),
			).rejects.toMatchObject({ status: 404 });
		});
	});

	describe("solo desde una cuenta activa con el correo verificado (R-6)", () => {
		test("correo coincidente sin verificar: no la lista ni la acepta, por enlace ni por id, y no hay membresía", async () => {
			const created = await invite("sinverificar@ejemplo.test");
			expect(await listAccountCommunityInvitations(db, "sinverificar")).toEqual(
				[],
			);
			expect(
				await getCommunityInvitationForAccount(db, "sinverificar", {
					token: created.token,
				}),
			).toBeNull();
			for (const selector of [{ token: created.token }, { id: created.id }]) {
				await expect(
					respondToCommunityInvitation(db, "sinverificar", selector, "accept"),
				).rejects.toMatchObject({
					status: 404,
					message: "Invitación no encontrada",
				});
			}
			expect(
				await getCommunityMembership(db, communityId, "sinverificar"),
			).toBeNull();
			expect((await row(created.id))?.status).toBe("pending");
		});

		test("cuenta verificada: lista, acepta por enlace y rechaza por id", async () => {
			const first = await invite("invitada@ejemplo.test");
			const list = await listAccountCommunityInvitations(db, "invitada");
			expect(list).toEqual([
				{
					id: first.id,
					expiresAt: expect.any(Date),
					createdAt: expect.any(Date),
					invitedByName: "ana",
					community: {
						id: communityId,
						slug: expect.any(String),
						title: "Comunidad",
						visibility: "private",
					},
				},
			]);
			expect(JSON.stringify(list)).not.toContain("@");
			const byToken = await getCommunityInvitationForAccount(db, "invitada", {
				token: first.token,
			});
			expect(byToken?.id).toBe(first.id);
			const accepted = await respondToCommunityInvitation(
				db,
				"invitada",
				{ token: first.token },
				"accept",
			);
			expect(accepted).toEqual({
				communityId,
				slug: expect.any(String),
				status: "accepted",
			});
			// Otra comunidad para rechazar por id.
			const { id: otherCommunity } = await createCommunityRequest(db, {
				title: "Otra",
				description: "D",
				visibility: "public",
				createdBy: "ana",
			});
			await approveCommunity(db, otherCommunity, "plataforma");
			const second = await createCommunityInvitation(db, {
				communityId: otherCommunity,
				email: "invitada@ejemplo.test",
				invitedBy: "ana",
			});
			const declined = await respondToCommunityInvitation(
				db,
				"invitada",
				{ id: second.id },
				"decline",
			);
			expect(declined.status).toBe("declined");
			expect(
				await getCommunityMembership(db, otherCommunity, "invitada"),
			).toBeNull();
		});

		test("cuenta verificada con otro correo: 404", async () => {
			const created = await invite("invitada@ejemplo.test");
			expect(await listAccountCommunityInvitations(db, "otra")).toEqual([]);
			for (const selector of [{ token: created.token }, { id: created.id }]) {
				await expect(
					respondToCommunityInvitation(db, "otra", selector, "accept"),
				).rejects.toMatchObject({ status: 404 });
			}
			expect(await getCommunityMembership(db, communityId, "otra")).toBeNull();
		});

		test("cuenta dada de baja o bloqueada con el correo verificado: no puede", async () => {
			for (const id of ["baja", "bloqueada"]) {
				const created = await invite(`${id}@ejemplo.test`);
				expect(await listAccountCommunityInvitations(db, id)).toEqual([]);
				for (const selector of [{ token: created.token }, { id: created.id }]) {
					await expect(
						respondToCommunityInvitation(db, id, selector, "accept"),
					).rejects.toMatchObject({ status: 404 });
				}
				expect(await getCommunityMembership(db, communityId, id)).toBeNull();
			}
		});

		test("la comprobación se repite al aceptar: si pierde la verificación entre listar y aceptar, 404", async () => {
			const created = await invite("invitada@ejemplo.test");
			expect(
				await listAccountCommunityInvitations(db, "invitada"),
			).toHaveLength(1);
			await db
				.update(schema.user)
				.set({ emailVerified: false })
				.where(eq(schema.user.id, "invitada"));
			await expect(
				respondToCommunityInvitation(
					db,
					"invitada",
					{ id: created.id },
					"accept",
				),
			).rejects.toMatchObject({ status: 404 });
		});
	});

	test("quien ya es miembro la acepta sin duplicar la membresía", async () => {
		const created = await invite("ana@ejemplo.test");
		await respondToCommunityInvitation(db, "ana", { id: created.id }, "accept");
		expect(await getCommunityMembership(db, communityId, "ana")).toMatchObject({
			role: "admin",
		});
		expectClosedWithoutEmail(await row(created.id), "accepted");
	});

	test("quien gestiona ve las pendientes con el correo; las cerradas no salen", async () => {
		const pending = await invite("invitada@ejemplo.test");
		const closed = await invite("otra@ejemplo.test");
		await revokeCommunityInvitation(db, communityId, closed.id, "ana");
		expect(await listCommunityInvitations(db, communityId)).toEqual([
			{
				id: pending.id,
				email: "invitada@ejemplo.test",
				invitedBy: "ana",
				invitedByName: "ana",
				expiresAt: expect.any(Date),
				createdAt: expect.any(Date),
			},
		]);
		expect(await getCommunityInvitation(db, communityId, pending.id)).toEqual({
			id: pending.id,
			invitedBy: "ana",
		});
		expect(await getCommunityInvitation(db, communityId, closed.id)).toBeNull();
	});

	test("una caducada no bloquea una nueva invitación al mismo correo", async () => {
		await invite("invitada@ejemplo.test");
		await db
			.update(schema.communityInvitations)
			.set({ expiresAt: new Date(Date.now() - 1000) });
		const again = await invite("invitada@ejemplo.test");
		expect((await row(again.id))?.status).toBe("pending");
	});

	describe("quien invita se decide con la comunidad bloqueada (RF-016, #747)", () => {
		async function join(userId: string, target = communityId) {
			await db.insert(schema.communityMembers).values({
				communityId: target,
				userId,
				role: "member",
			});
		}

		test("un miembro de una privada no la crea: 403 sin invitación ni evento", async () => {
			await join("otra");
			await expect(
				createCommunityInvitation(db, {
					communityId,
					email: "invitada@ejemplo.test",
					invitedBy: "otra",
				}),
			).rejects.toMatchObject({ status: 403 });
			expect(await db.select().from(schema.communityInvitations)).toEqual([]);
			expect(
				await db
					.select()
					.from(schema.activityEvents)
					.where(eq(schema.activityEvents.type, "community_invitation_sent")),
			).toEqual([]);
		});

		test("el admin de la plataforma invita en una privada sin ser miembro", async () => {
			const created = await createCommunityInvitation(db, {
				communityId,
				email: "invitada@ejemplo.test",
				invitedBy: "plataforma",
			});
			expect((await row(created.id))?.status).toBe("pending");
		});

		test("un miembro de una pública publicada sí la crea", async () => {
			const { id } = await createCommunityRequest(db, {
				title: "Pública",
				description: "D",
				visibility: "public",
				createdBy: "ana",
			});
			await approveCommunity(db, id, "plataforma");
			await join("otra", id);
			const created = await createCommunityInvitation(db, {
				communityId: id,
				email: "invitada@ejemplo.test",
				invitedBy: "otra",
			});
			expect((await row(created.id))?.status).toBe("pending");
		});
	});
});
