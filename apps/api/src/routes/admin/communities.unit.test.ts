import { beforeAll, describe, expect, spyOn, test } from "bun:test";
import * as repo from "@procomun/db/repository";
import * as schema from "@procomun/db/schema";
import { eq, inArray } from "drizzle-orm";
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
	carla: { id: `${PREFIX}-carla`, role: "reader" },
	dani: { id: `${PREFIX}-dani`, role: "reader" },
	eva: { id: `${PREFIX}-eva`, role: "reader" },
	fran: { id: `${PREFIX}-fran`, role: "reader" },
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
	actor: keyof typeof USERS | null,
	method: string,
	path: string,
	body?: unknown,
) {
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

type ListedCommunity = {
	id: string;
	title: string;
	visibility: string;
	status: string;
	memberCount: number;
	admins: { id: string; name: string | null }[];
	createdAt: string;
};
type ListPage = { data: ListedCommunity[]; total: number };

async function list(query: string) {
	const res = await call("admin", "GET", `${base}?${query}`);
	expect(res.status).toBe(200);
	return (await res.json()) as ListPage;
}

describe("listado completo de comunidades (#775)", () => {
	// Título único para aislar estas pruebas del resto de datos de la base.
	const TAG = `${PREFIX}lst`;
	const ids = { published: "", pending: "", described: "" };
	// Explicit dates: creation stamps rows in milliseconds, so two fixtures
	// can share one and fall back to the random id as tie-breaker.
	const CREATED_AT = {
		published: new Date("2026-01-01T10:00:00Z"),
		pending: new Date("2026-01-02T10:00:00Z"),
		described: new Date("2026-01-03T10:00:00Z"),
	};

	beforeAll(async () => {
		const db = getDb().db;
		const make = async (
			key: keyof typeof ids,
			title: string,
			description: string,
			visibility: "public" | "private",
		) => {
			const { id } = await repo.createCommunityRequest(db, {
				title,
				description,
				visibility,
				createdBy: USERS.dani.id,
			});
			await db
				.update(schema.communities)
				.set({ createdAt: CREATED_AT[key] })
				.where(eq(schema.communities.id, id));
			ids[key] = id;
			return id;
		};
		const published = await make(
			"published",
			`Física ${TAG}`,
			"Docentes de ciencias",
			"public",
		);
		await repo.approveCommunity(db, published, USERS.admin.id);
		// Varios miembros y dos administradores: el recuento no se infla.
		await repo.addCommunityMember(db, published, USERS.fran.id, "admin", null);
		await repo.addCommunityMember(
			db,
			published,
			USERS.carla.id,
			"member",
			null,
		);
		await repo.addCommunityMember(db, published, USERS.ana.id, "member", null);
		await make("pending", `Química ${TAG}`, "Laboratorio", "private");
		await make(
			"described",
			"Matemáticas",
			`Comunidad ÁLGEBRA ${TAG}`,
			"private",
		);
	});

	test("sin sesión da 401 y sin ser admin, 403", async () => {
		expect((await call(null, "GET", `${base}?q=${TAG}`)).status).toBe(401);
		expect((await call("curator", "GET", `${base}?q=${TAG}`)).status).toBe(403);
	});

	test("lista todas, de la más reciente a la más antigua, con miembros y administradores", async () => {
		const page = await list(`q=${TAG}&sort=newest&limit=100`);
		expect(page.total).toBe(3);
		expect(page.data.map((row) => row.id)).toEqual([
			ids.described,
			ids.pending,
			ids.published,
		]);
		const published = page.data.find((row) => row.id === ids.published);
		expect(published?.memberCount).toBe(4);
		expect(published?.admins.map((admin) => admin.id).sort()).toEqual(
			[USERS.dani.id, USERS.fran.id].sort(),
		);
		expect(published?.status).toBe("published");
		expect(published?.visibility).toBe("public");
		expect(typeof published?.createdAt).toBe("string");
		const pending = page.data.find((row) => row.id === ids.pending);
		expect(pending?.memberCount).toBe(0);
		expect(pending?.admins).toEqual([]);
	});

	test("los miembros dados de baja no cuentan", async () => {
		const { id } = await repo.createCommunityRequest(getDb().db, {
			title: `Baja ${PREFIX}baja`,
			description: "D",
			visibility: "public",
			createdBy: USERS.fran.id,
		});
		await repo.approveCommunity(getDb().db, id, USERS.admin.id);
		await repo.addCommunityMember(getDb().db, id, USERS.eva.id, "member", null);
		await repo.softDeleteUser(getDb().db, USERS.eva.id, USERS.admin.id);
		const [row] = (await list(`q=${PREFIX}baja`)).data;
		expect(row?.memberCount).toBe(1);
		await repo.deleteCommunity(getDb().db, id, USERS.admin.id);
	});

	test("busca en título y descripción sin distinguir mayúsculas ni tildes", async () => {
		expect((await list(`q=FISICA ${TAG}`)).data.map((row) => row.id)).toEqual([
			ids.published,
		]);
		expect((await list(`q=algebra ${TAG}`)).data.map((row) => row.id)).toEqual([
			ids.described,
		]);
	});

	test("filtra por modalidad y por estado", async () => {
		const privates = await list(`q=${TAG}&visibility=private`);
		expect(privates.data.map((row) => row.id).sort()).toEqual(
			[ids.pending, ids.described].sort(),
		);
		const published = await list(`q=${TAG}&status=published`);
		expect(published.data.map((row) => row.id)).toEqual([ids.published]);
		const both = await list(`q=${TAG}&visibility=private&status=pending`);
		expect(both.total).toBe(2);
		// Un valor desconocido no filtra.
		expect((await list(`q=${TAG}&visibility=otra`)).total).toBe(3);
	});

	test("pagina con limit y offset sin perder el total", async () => {
		const first = await list(`q=${TAG}&sort=newest&limit=2&offset=0`);
		const second = await list(`q=${TAG}&sort=newest&limit=2&offset=2`);
		expect(first.total).toBe(3);
		expect(second.total).toBe(3);
		expect(first.data).toHaveLength(2);
		expect(second.data.map((row) => row.id)).toEqual([ids.published]);
	});

	test("con la misma fecha desempata por id y la paginación no repite ni pierde filas", async () => {
		const db = getDb().db;
		const tag = `${PREFIX}empate`;
		const tied: string[] = [];
		for (const n of [1, 2, 3]) {
			const { id } = await repo.createCommunityRequest(db, {
				title: `Empate ${n} ${tag}`,
				description: "D",
				visibility: "public",
				createdBy: USERS.fran.id,
			});
			tied.push(id);
		}
		await db
			.update(schema.communities)
			.set({ createdAt: new Date("2026-01-01T10:00:00Z") })
			.where(inArray(schema.communities.id, tied));
		const expected = [...tied].sort();
		// Both directions share the tie-breaker: only the date is reversed.
		for (const sort of ["", "&sort=newest"]) {
			const all = await list(`q=${tag}${sort}`);
			expect(all.data.map((row) => row.id)).toEqual(expected);
			const paged: string[] = [];
			for (const offset of [0, 1, 2]) {
				const page = await list(`q=${tag}${sort}&limit=1&offset=${offset}`);
				expect(page.total).toBe(3);
				paged.push(...page.data.map((row) => row.id));
			}
			expect(paged).toEqual(expected);
		}
		await db
			.delete(schema.communities)
			.where(inArray(schema.communities.id, tied));
	});

	test("la cola por antigüedad sale al revés que el listado", async () => {
		expect((await list(`q=${TAG}`)).data.map((row) => row.id)).toEqual([
			ids.published,
			ids.pending,
			ids.described,
		]);
	});

	test("la página sale en una consulta, más la del total, sin N+1", async () => {
		const select = spyOn(getDb().db, "select");
		try {
			await list(`q=${TAG}&limit=100`);
			expect(select).toHaveBeenCalledTimes(2);
		} finally {
			select.mockRestore();
		}
	});
});
