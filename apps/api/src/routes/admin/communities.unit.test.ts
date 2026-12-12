import { beforeAll, describe, expect, test } from "bun:test";
import * as repo from "@procomun/db/repository";
import * as schema from "@procomun/db/schema";
import { Hono } from "hono";
import type { AuthEnv } from "../../auth/middleware.ts";
import { getDb } from "../../db.ts";
import { adminRoutes } from "./index.ts";

/** Panel de comunidades (#493, F1): solo el `admin` de la plataforma. */
const PREFIX = `ca${Date.now().toString(36)}`;
const USERS = {
	ana: { id: `${PREFIX}-ana`, role: "reader" },
	bea: { id: `${PREFIX}-bea`, role: "reader" },
	curator: { id: `${PREFIX}-curator`, role: "curator" },
	admin: { id: `${PREFIX}-admin`, role: "admin" },
} as const;

function createApp() {
	const app = new Hono<AuthEnv>();
	app.use("*", async (c, next) => {
		const key = c.req.header("x-test-user") as keyof typeof USERS | undefined;
		const user = key ? USERS[key] : null;
		c.set("user", user as AuthEnv["Variables"]["user"]);
		c.set(
			"session",
			user ? ({ id: "s" } as AuthEnv["Variables"]["session"]) : null,
		);
		await next();
	});
	app.route("/api/admin", adminRoutes);
	return app;
}

const app = createApp();
const base = "/api/admin/communities";

function call(
	actor: keyof typeof USERS,
	method: string,
	path: string,
	body?: unknown,
) {
	return Promise.resolve(
		app.request(path, {
			method,
			headers: { "Content-Type": "application/json", "x-test-user": actor },
			body: body === undefined ? undefined : JSON.stringify(body),
		}),
	);
}

async function pendingCommunity(createdBy: string = USERS.ana.id) {
	return repo.createCommunityRequest(getDb().db, {
		title: `Comunidad ${crypto.randomUUID().slice(0, 6)}`,
		description: "D",
		visibility: "private",
		createdBy,
	});
}

beforeAll(async () => {
	for (const user of Object.values(USERS)) {
		await getDb()
			.db.insert(schema.user)
			.values({
				id: user.id,
				email: `${user.id}@ejemplo.test`,
				name: user.id,
				role: user.role,
				emailVerified: true,
				isActive: true,
			})
			.onConflictDoNothing();
	}
});

describe("panel de comunidades (#493)", () => {
	test("ni un reader ni un curator entran", async () => {
		const { id } = await pendingCommunity();
		for (const actor of ["ana", "curator"] as const) {
			expect((await call(actor, "GET", base)).status).toBe(403);
			expect((await call(actor, "POST", `${base}/${id}/approve`)).status).toBe(
				403,
			);
			expect(
				(
					await call(actor, "POST", `${base}/${id}/reject`, {
						reason: "No",
					})
				).status,
			).toBe(403);
			expect((await call(actor, "DELETE", `${base}/${id}`)).status).toBe(403);
		}
	});

	test("la cola muestra las pendientes y aprobar dos veces da 409", async () => {
		const { id } = await pendingCommunity();
		const queue = (await (
			await call("admin", "GET", `${base}?status=pending&limit=100`)
		).json()) as { data: { id: string }[] };
		expect(queue.data.map((row) => row.id)).toContain(id);
		expect((await call("admin", "POST", `${base}/${id}/approve`)).status).toBe(
			200,
		);
		expect((await call("admin", "POST", `${base}/${id}/approve`)).status).toBe(
			409,
		);
		expect(
			(await call("admin", "POST", `${base}/no-existe/approve`)).status,
		).toBe(404);
	});

	test("rechazar exige motivo", async () => {
		const { id } = await pendingCommunity();
		expect(
			(await call("admin", "POST", `${base}/${id}/reject`, { reason: "" }))
				.status,
		).toBe(400);
		expect(
			(
				await call("admin", "POST", `${base}/${id}/reject`, {
					reason: "Duplicada",
				})
			).status,
		).toBe(200);
	});

	test("asignar administrador a una sin él no la publica (Q-7)", async () => {
		const { id } = await pendingCommunity(USERS.bea.id);
		await call("admin", "POST", `${base}/${id}/approve`);
		await repo.softDeleteUser(getDb().db, USERS.bea.id, USERS.admin.id);
		expect((await repo.getCommunityById(getDb().db, id))?.status).toBe("draft");

		const withoutAdmin = (await (
			await call("admin", "GET", `${base}?withoutAdmin=true&limit=100`)
		).json()) as { data: { id: string }[] };
		expect(withoutAdmin.data.map((row) => row.id)).toContain(id);

		expect(
			(await call("admin", "PUT", `${base}/${id}/admins`, {})).status,
		).toBe(400);
		expect(
			(
				await call("admin", "PUT", `${base}/${id}/admins`, {
					userId: USERS.ana.id,
				})
			).status,
		).toBe(200);
		expect((await repo.getCommunityById(getDb().db, id))?.status).toBe("draft");
		expect(
			(await repo.getCommunityMembership(getDb().db, id, USERS.ana.id))?.role,
		).toBe("admin");
	});

	test("borrar la comunidad", async () => {
		const { id } = await pendingCommunity();
		expect((await call("admin", "DELETE", `${base}/${id}`)).status).toBe(200);
		expect(await repo.getCommunityById(getDb().db, id)).toBeNull();
		expect((await call("admin", "DELETE", `${base}/${id}`)).status).toBe(404);
	});
});
