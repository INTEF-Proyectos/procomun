import { beforeAll, describe, expect, test } from "bun:test";
import * as repo from "@procomun/db/repository";
import * as schema from "@procomun/db/schema";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AuthEnv } from "../auth/middleware.ts";
import { getDb } from "../db.ts";
import { adminRoutes } from "./admin/index.ts";
import { communityRoutes } from "./communities.ts";
import { communityMembershipRoutes } from "./community-membership.ts";

/**
 * Solicitudes de ingreso e invitaciones (#493, F3). Cada petición elige su
 * usuario con la cabecera `x-test-user`; sin ella va sin sesión. Comprueba
 * que las reglas están en el servidor: llamadas directas a la API de quien
 * no gestiona la comunidad, R-6 por las dos vías y que no se revela qué
 * correos tienen cuenta.
 */
const PREFIX = `cm${Date.now().toString(36)}`;
const USERS = {
	ana: { role: "reader" },
	bea: { role: "author" },
	carlos: { role: "curator" },
	miembro: { role: "reader" },
	invitada: { role: "reader" },
	sinverificar: { role: "reader", emailVerified: false },
	otra: { role: "reader" },
	baja: { role: "reader", deletedAt: new Date() },
	bloqueada: { role: "reader", isActive: false },
	admin: { role: "admin" },
} as const;
type Actor = keyof typeof USERS | null;

function userId(actor: keyof typeof USERS) {
	return `${PREFIX}-${actor}`;
}
function emailOf(actor: keyof typeof USERS) {
	return `${userId(actor)}@ejemplo.test`;
}

function createApp() {
	const app = new Hono<AuthEnv>();
	app.use("*", async (c, next) => {
		const key = c.req.header("x-test-user") as keyof typeof USERS | undefined;
		const user = key ? { id: userId(key), role: USERS[key].role } : null;
		c.set("user", user as AuthEnv["Variables"]["user"]);
		c.set(
			"session",
			user ? ({ id: "s" } as AuthEnv["Variables"]["session"]) : null,
		);
		await next();
	});
	app.route("/api/v1/communities", communityMembershipRoutes);
	app.route("/api/v1/communities", communityRoutes);
	app.route("/api/admin", adminRoutes);
	return app;
}

const app = createApp();

function call(
	actor: Actor,
	method: string,
	path: string,
	body?: unknown,
): Promise<Response> {
	return Promise.resolve(
		app.request(path, {
			method,
			headers: {
				"Content-Type": "application/json",
				...(actor ? { "x-test-user": actor } : {}),
			},
			body: body === undefined ? undefined : JSON.stringify(body),
		}),
	);
}

const base = "/api/v1/communities";

/** Comunidad publicada que administra ana, con `miembro` como miembro. */
async function community(visibility: "public" | "private" = "private") {
	const res = await call("ana", "POST", base, {
		title: `Comunidad ${crypto.randomUUID().slice(0, 6)}`,
		description: "Docentes que comparten recursos.",
		visibility,
	});
	expect(res.status).toBe(201);
	const created = (await res.json()) as { id: string; slug: string };
	expect(
		(
			await call(
				"admin",
				"POST",
				`/api/admin/communities/${created.id}/approve`,
			)
		).status,
	).toBe(200);
	await getDb()
		.db.insert(schema.communityMembers)
		.values({
			communityId: created.id,
			userId: userId("miembro"),
			role: "member",
		});
	return created;
}

async function membership(communityId: string, actor: keyof typeof USERS) {
	return repo.getCommunityMembership(getDb().db, communityId, userId(actor));
}

async function invitationRow(id: string) {
	const [row] = await getDb()
		.db.select()
		.from(schema.communityInvitations)
		.where(eq(schema.communityInvitations.id, id));
	return row;
}

async function joinRequestRows(communityId: string) {
	return getDb()
		.db.select()
		.from(schema.communityJoinRequests)
		.where(eq(schema.communityJoinRequests.communityId, communityId));
}

/** Invitación creada en el repositorio para conocer el token del enlace. */
async function invite(communityId: string, actor: keyof typeof USERS) {
	return repo.createCommunityInvitation(getDb().db, {
		communityId,
		email: emailOf(actor),
		invitedBy: userId("ana"),
	});
}

beforeAll(async () => {
	for (const [key, extra] of Object.entries(USERS)) {
		await getDb()
			.db.insert(schema.user)
			.values({
				id: userId(key as keyof typeof USERS),
				email: emailOf(key as keyof typeof USERS),
				name: `Nombre ${key}`,
				emailVerified: true,
				isActive: true,
				...extra,
			})
			.onConflictDoNothing();
	}
});

describe("solicitudes de ingreso (RF-014, RF-015, Q-13)", () => {
	test("sin sesión no se pide el ingreso", async () => {
		const { slug } = await community();
		expect(
			(await call(null, "POST", `${base}/${slug}/membership`)).status,
		).toBe(401);
	});

	test("en una pública también se pide: crea una solicitud, no una membresía", async () => {
		const { id, slug } = await community("public");
		const res = await call("bea", "POST", `${base}/${slug}/membership`, {
			message: "Doy Física en 4.º",
		});
		expect(res.status).toBe(201);
		expect(await res.json()).toEqual({
			requestId: expect.any(String),
			status: "pending",
		});
		expect(await membership(id, "bea")).toBeNull();
		const detail = (await (
			await call("bea", "GET", `${base}/${slug}`)
		).json()) as { viewer: Record<string, unknown> };
		expect(detail.viewer).toMatchObject({
			role: null,
			pendingJoinRequest: true,
			canInvite: false,
			canDecideJoinRequests: false,
		});
	});

	test("409 si ya es miembro o ya la pidió; 400 con un mensaje demasiado largo", async () => {
		const { slug } = await community();
		expect(
			(await call("miembro", "POST", `${base}/${slug}/membership`)).status,
		).toBe(409);
		expect(
			(
				await call("bea", "POST", `${base}/${slug}/membership`, {
					message: "a".repeat(1001),
				})
			).status,
		).toBe(400);
		expect(
			(await call("bea", "POST", `${base}/${slug}/membership`)).status,
		).toBe(201);
		expect(
			(await call("bea", "POST", `${base}/${slug}/membership`)).status,
		).toBe(409);
	});

	test("en una comunidad que no está publicada: 404", async () => {
		const res = await call("ana", "POST", base, {
			title: "Pendiente",
			description: "D",
			visibility: "public",
		});
		const { slug } = (await res.json()) as { slug: string };
		expect(
			(await call("bea", "POST", `${base}/${slug}/membership`)).status,
		).toBe(404);
	});

	test("ni un miembro, ni un curator sin pertenencia, ni quien la pidió ven ni aceptan solicitudes", async () => {
		const { id, slug } = await community();
		await call("bea", "POST", `${base}/${slug}/membership`, {
			message: "Hola",
		});
		const [request] = await joinRequestRows(id);
		for (const actor of ["miembro", "carlos", "bea"] as const) {
			expect(
				(await call(actor, "GET", `${base}/${slug}/join-requests`)).status,
			).toBe(403);
			expect(
				(
					await call(
						actor,
						"POST",
						`${base}/${slug}/join-requests/${request?.id}/accept`,
					)
				).status,
			).toBe(403);
			expect(
				(
					await call(
						actor,
						"POST",
						`${base}/${slug}/join-requests/${request?.id}/reject`,
					)
				).status,
			).toBe(403);
		}
		expect(
			(
				await call(
					null,
					"POST",
					`${base}/${slug}/join-requests/${request?.id}/accept`,
				)
			).status,
		).toBe(401);
		expect(await membership(id, "bea")).toBeNull();
		expect(await joinRequestRows(id)).toHaveLength(1);
	});

	test("aceptada por quien administra: membresía y la fila desaparece con su mensaje", async () => {
		const { id, slug } = await community();
		await call("bea", "POST", `${base}/${slug}/membership`, {
			message: "Mensaje de Bea",
		});
		const list = (await (
			await call("ana", "GET", `${base}/${slug}/join-requests`)
		).json()) as { data: Record<string, unknown>[] };
		expect(list.data).toEqual([
			{
				id: expect.any(String),
				userId: userId("bea"),
				name: "Nombre bea",
				image: null,
				message: "Mensaje de Bea",
				createdAt: expect.any(String),
			},
		]);
		expect(JSON.stringify(list)).not.toContain("@");
		const res = await call(
			"ana",
			"POST",
			`${base}/${slug}/join-requests/${list.data[0]?.id}/accept`,
		);
		expect(res.status).toBe(200);
		expect(await membership(id, "bea")).toMatchObject({ role: "member" });
		expect(await joinRequestRows(id)).toEqual([]);
	});

	test("rechazada por un admin de la plataforma: sin membresía y sin fila", async () => {
		const { id, slug } = await community();
		await call("bea", "POST", `${base}/${slug}/membership`, {
			message: "Mensaje de Bea",
		});
		const [request] = await joinRequestRows(id);
		const res = await call(
			"admin",
			"POST",
			`${base}/${slug}/join-requests/${request?.id}/reject`,
		);
		expect(res.status).toBe(200);
		expect(await membership(id, "bea")).toBeNull();
		expect(await joinRequestRows(id)).toEqual([]);
	});

	test("retirada por quien la pidió: la fila desaparece; otra vez da 404", async () => {
		const { id, slug } = await community();
		await call("bea", "POST", `${base}/${slug}/membership`, {
			message: "Mensaje de Bea",
		});
		expect(
			(await call("bea", "DELETE", `${base}/${slug}/membership`)).status,
		).toBe(200);
		expect(await joinRequestRows(id)).toEqual([]);
		expect(
			(await call("bea", "DELETE", `${base}/${slug}/membership`)).status,
		).toBe(404);
	});

	test("una solicitud de otra comunidad no se acepta desde la mía", async () => {
		const mine = await community();
		const other = await community();
		await call("bea", "POST", `${base}/${other.slug}/membership`);
		const [request] = await joinRequestRows(other.id);
		expect(
			(
				await call(
					"ana",
					"POST",
					`${base}/${mine.slug}/join-requests/${request?.id}/accept`,
				)
			).status,
		).toBe(404);
		expect(await membership(other.id, "bea")).toBeNull();
	});
});

describe("invitaciones (RF-016, Q-4)", () => {
	test("en una privada solo invitan quien administra y el admin; en una pública, también los miembros", async () => {
		const { slug } = await community();
		for (const actor of ["carlos", "bea", "miembro"] as const) {
			expect(
				(
					await call(actor, "POST", `${base}/${slug}/invitations`, {
						email: "alguien@ejemplo.test",
					})
				).status,
			).toBe(403);
		}
		expect(
			(
				await call(null, "POST", `${base}/${slug}/invitations`, {
					email: "alguien@ejemplo.test",
				})
			).status,
		).toBe(401);
		expect(
			(
				await call("ana", "POST", `${base}/${slug}/invitations`, {
					email: "otro@ejemplo.test",
				})
			).status,
		).toBe(201);
		// El admin de la plataforma también invita en una privada, sin ser
		// miembro: la regla se repite dentro de la transacción (#747).
		expect(
			(
				await call("admin", "POST", `${base}/${slug}/invitations`, {
					email: "admin-invita@ejemplo.test",
				})
			).status,
		).toBe(201);
		expect(
			(
				await call("ana", "POST", `${base}/${slug}/invitations`, {
					email: "no es un correo",
				})
			).status,
		).toBe(400);

		// En una pública el miembro sigue invitando (regla anterior de Q-4).
		const publica = await community("public");
		expect(
			(
				await call("miembro", "POST", `${base}/${publica.slug}/invitations`, {
					email: "alguien@ejemplo.test",
				})
			).status,
		).toBe(201);
	});

	test("el bloque viewer de la ficha dice a cada uno si puede invitar", async () => {
		const privada = await community();
		const publica = await community("public");
		const viewerOf = async (actor: keyof typeof USERS, slug: string) =>
			(
				(await (await call(actor, "GET", `${base}/${slug}`)).json()) as {
					viewer: { canInvite: boolean };
				}
			).viewer;
		expect((await viewerOf("miembro", privada.slug)).canInvite).toBe(false);
		expect((await viewerOf("ana", privada.slug)).canInvite).toBe(true);
		expect((await viewerOf("miembro", publica.slug)).canInvite).toBe(true);
		expect((await viewerOf("bea", publica.slug)).canInvite).toBe(false);
	});

	test("la respuesta es idéntica exista o no una cuenta con ese correo (R-6.5)", async () => {
		const { slug } = await community("public");
		const withAccount = await call(
			"miembro",
			"POST",
			`${base}/${slug}/invitations`,
			{ email: emailOf("invitada").toUpperCase() },
		);
		const withoutAccount = await call(
			"miembro",
			"POST",
			`${base}/${slug}/invitations`,
			{ email: "nadie-con-cuenta@ejemplo.test" },
		);
		expect(withAccount.status).toBe(withoutAccount.status);
		const a = (await withAccount.json()) as Record<string, unknown>;
		const b = (await withoutAccount.json()) as Record<string, unknown>;
		expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
		expect(Object.keys(a).sort()).toEqual(["expiresAt", "id", "status"]);
		expect(a.status).toBe(b.status);
		// Ni el token ni el correo vuelven en la respuesta.
		expect(JSON.stringify(a)).not.toContain("@");
		expect(JSON.stringify(a)).not.toContain("token");
		// Invitar a quien ya es miembro tampoco lo delata.
		const toMember = await call("ana", "POST", `${base}/${slug}/invitations`, {
			email: emailOf("miembro"),
		});
		expect(toMember.status).toBe(201);
		expect(Object.keys((await toMember.json()) as object).sort()).toEqual(
			Object.keys(a).sort(),
		);
	});

	test("solo quien gestiona ve las pendientes con el correo", async () => {
		const { slug } = await community("public");
		await call("miembro", "POST", `${base}/${slug}/invitations`, {
			email: "Pendiente@Ejemplo.test",
		});
		for (const actor of ["miembro", "carlos", "bea"] as const) {
			expect(
				(await call(actor, "GET", `${base}/${slug}/invitations`)).status,
			).toBe(403);
		}
		const list = (await (
			await call("ana", "GET", `${base}/${slug}/invitations`)
		).json()) as { data: { email: string; invitedByName: string }[] };
		expect(list.data).toEqual([
			expect.objectContaining({
				email: "pendiente@ejemplo.test",
				invitedByName: "Nombre miembro",
			}),
		]);
		// Las fichas y listados públicos no llevan correos.
		const publicDetail = await (
			await call(null, "GET", `${base}/${slug}`)
		).text();
		expect(publicDetail).not.toContain("@");
	});

	test("revoca quien invitó o quien gestiona; otro miembro no", async () => {
		const { id, slug } = await community("public");
		await getDb()
			.db.insert(schema.communityMembers)
			.values({ communityId: id, userId: userId("otra"), role: "member" });
		const created = (await (
			await call("miembro", "POST", `${base}/${slug}/invitations`, {
				email: "revocar@ejemplo.test",
			})
		).json()) as { id: string };
		expect(
			(
				await call(
					"otra",
					"DELETE",
					`${base}/${slug}/invitations/${created.id}`,
				)
			).status,
		).toBe(403);
		expect(
			(
				await call(
					"miembro",
					"DELETE",
					`${base}/${slug}/invitations/${created.id}`,
				)
			).status,
		).toBe(200);
		const row = await invitationRow(created.id);
		expect(row).toMatchObject({
			status: "revoked",
			email: null,
			tokenHash: null,
		});
		expect(
			(await call("ana", "DELETE", `${base}/${slug}/invitations/${created.id}`))
				.status,
		).toBe(404);
	});
});

describe("responder invitaciones: cuenta activa con el correo verificado (R-6)", () => {
	test("(1) correo coincidente sin verificar: no la lista y aceptar por el enlace o por la API da el 404 genérico", async () => {
		const { id } = await community();
		const created = await invite(id, "sinverificar");
		const mine = (await (
			await call("sinverificar", "GET", `${base}/mine/invitations`)
		).json()) as { data: unknown[] };
		expect(mine.data).toEqual([]);
		const responses = [
			await call("sinverificar", "POST", `${base}/invitations/by-token`, {
				token: created.token,
			}),
			await call(
				"sinverificar",
				"POST",
				`${base}/invitations/by-token/accept`,
				{
					token: created.token,
				},
			),
			await call(
				"sinverificar",
				"POST",
				`${base}/invitations/${created.id}/accept`,
			),
			await call(
				"sinverificar",
				"POST",
				`${base}/invitations/by-token/accept`,
				{
					token: "token-que-no-existe",
				},
			),
		];
		const bodies = await Promise.all(responses.map((r) => r.json()));
		expect(responses.map((r) => r.status)).toEqual([404, 404, 404, 404]);
		// El mismo cuerpo que una invitación inexistente.
		for (const body of bodies) {
			expect(body).toEqual({ error: "Invitación no encontrada" });
		}
		expect(await membership(id, "sinverificar")).toBeNull();
	});

	test("(2) cuenta verificada: la lista, la ve por el enlace, acepta por el enlace y rechaza por la API", async () => {
		const first = await community();
		const second = await community("public");
		const byLink = await invite(first.id, "invitada");
		const byApi = await invite(second.id, "invitada");
		const mine = (await (
			await call("invitada", "GET", `${base}/mine/invitations`)
		).json()) as { data: { id: string }[] };
		// Puede haber otras de pruebas anteriores dirigidas al mismo correo.
		expect(mine.data.map((row) => row.id)).toEqual(
			expect.arrayContaining([byLink.id, byApi.id]),
		);
		expect(JSON.stringify(mine)).not.toContain("@");
		const view = await call(
			"invitada",
			"POST",
			`${base}/invitations/by-token`,
			{
				token: byLink.token,
			},
		);
		expect(view.status).toBe(200);
		expect(await view.json()).toMatchObject({
			id: byLink.id,
			community: { slug: first.slug },
		});
		const accepted = await call(
			"invitada",
			"POST",
			`${base}/invitations/by-token/accept`,
			{ token: byLink.token },
		);
		expect(accepted.status).toBe(200);
		expect(await accepted.json()).toEqual({
			communityId: first.id,
			slug: first.slug,
			status: "accepted",
		});
		expect(await membership(first.id, "invitada")).toMatchObject({
			role: "member",
		});
		expect(await invitationRow(byLink.id)).toMatchObject({
			status: "accepted",
			email: null,
			tokenHash: null,
		});
		const declined = await call(
			"invitada",
			"POST",
			`${base}/invitations/${byApi.id}/decline`,
		);
		expect(declined.status).toBe(200);
		expect(await membership(second.id, "invitada")).toBeNull();
		expect(await invitationRow(byApi.id)).toMatchObject({
			status: "declined",
			email: null,
			tokenHash: null,
		});
	});

	test("(2b) cuenta verificada: rechaza por el enlace y acepta por la API", async () => {
		const first = await community();
		const second = await community();
		const byLink = await invite(first.id, "invitada");
		const byApi = await invite(second.id, "invitada");
		expect(
			(
				await call("invitada", "POST", `${base}/invitations/by-token/decline`, {
					token: byLink.token,
				})
			).status,
		).toBe(200);
		expect(
			(await call("invitada", "POST", `${base}/invitations/${byApi.id}/accept`))
				.status,
		).toBe(200);
		expect(await membership(first.id, "invitada")).toBeNull();
		expect(await membership(second.id, "invitada")).toMatchObject({
			role: "member",
		});
	});

	test("(3) cuenta verificada con otro correo: 404 por las dos vías", async () => {
		const { id } = await community();
		const created = await invite(id, "invitada");
		expect(
			(
				await call("otra", "POST", `${base}/invitations/by-token/accept`, {
					token: created.token,
				})
			).status,
		).toBe(404);
		expect(
			(await call("otra", "POST", `${base}/invitations/${created.id}/accept`))
				.status,
		).toBe(404);
		expect(await membership(id, "otra")).toBeNull();
		expect((await invitationRow(created.id))?.status).toBe("pending");
	});

	test("(4) cuenta dada de baja o bloqueada con el correo verificado: no la lista ni la acepta", async () => {
		for (const actor of ["baja", "bloqueada"] as const) {
			const { id } = await community();
			const created = await invite(id, actor);
			const mine = (await (
				await call(actor, "GET", `${base}/mine/invitations`)
			).json()) as { data: unknown[] };
			expect(mine.data).toEqual([]);
			expect(
				(
					await call(actor, "POST", `${base}/invitations/by-token/accept`, {
						token: created.token,
					})
				).status,
			).toBe(404);
			expect(
				(await call(actor, "POST", `${base}/invitations/${created.id}/accept`))
					.status,
			).toBe(404);
			expect(await membership(id, actor)).toBeNull();
		}
	});

	test("sin sesión no se responde ni se ve una invitación", async () => {
		const { id } = await community();
		const created = await invite(id, "invitada");
		expect(
			(
				await call(null, "POST", `${base}/invitations/by-token`, {
					token: created.token,
				})
			).status,
		).toBe(401);
		expect(
			(await call(null, "POST", `${base}/invitations/${created.id}/accept`))
				.status,
		).toBe(401);
		expect((await call(null, "GET", `${base}/mine/invitations`)).status).toBe(
			401,
		);
	});

	test("sin token en el cuerpo: 400", async () => {
		expect(
			(
				await call(
					"invitada",
					"POST",
					`${base}/invitations/by-token/accept`,
					{},
				)
			).status,
		).toBe(400);
	});
});
test("aceptar una invitación elimina la solicitud y su mensaje", async () => {
	const { id, slug } = await community();
	expect(
		(
			await call("invitada", "POST", `${base}/${slug}/membership`, {
				message: "Privado",
			})
		).status,
	).toBe(201);
	const inv = await invite(id, "invitada");
	expect(
		(await call("invitada", "POST", `${base}/invitations/${inv.id}/accept`))
			.status,
	).toBe(200);
	expect(await joinRequestRows(id)).toEqual([]);
});
test("solo la titular retira su solicitud en borrador", async () => {
	const { id, slug } = await community();
	const url = `${base}/${slug}/membership`;
	await call("bea", "POST", url, { message: "Privado" });
	await getDb()
		.db.update(schema.communities)
		.set({ status: "draft" })
		.where(eq(schema.communities.id, id));
	expect((await call("otra", "DELETE", url)).status).toBe(404);
	expect((await call("bea", "GET", `${base}/${slug}`)).status).toBe(404);
	expect((await call("bea", "DELETE", url)).status).toBe(200);
	expect(await joinRequestRows(id)).toEqual([]);
});
