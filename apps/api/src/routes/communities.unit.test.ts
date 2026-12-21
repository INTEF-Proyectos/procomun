import { beforeAll, describe, expect, spyOn, test } from "bun:test";
import * as repo from "@procomun/db/repository";
import * as schema from "@procomun/db/schema";
import { Hono } from "hono";
import type { AuthEnv } from "../auth/middleware.ts";
import { getDb } from "../db.ts";
import { adminRoutes } from "./admin/index.ts";
import { communityErrorResponse, communityRoutes } from "./communities.ts";
import { publicRoutes } from "./public.ts";

/**
 * Comunidades (#493, F1). Cada petición elige su usuario con la cabecera
 * `x-test-user`; sin ella va sin sesión. Prueba lo que pide #493: que las
 * restricciones estén en el servidor y no se puedan saltar con la API.
 */
const PREFIX = `cr${Date.now().toString(36)}`;
const USERS = {
	ana: { id: `${PREFIX}-ana`, role: "reader" },
	bea: { id: `${PREFIX}-bea`, role: "author" },
	carlos: { id: `${PREFIX}-carlos`, role: "curator" },
	dora: { id: `${PREFIX}-dora`, role: "reader" },
	admin: { id: `${PREFIX}-admin`, role: "admin" },
} as const;
type Actor = keyof typeof USERS | null;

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
	app.route("/api/v1/communities", communityRoutes);
	app.route("/api/v1", publicRoutes);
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

async function requestCommunity(
	actor: Actor,
	overrides: Record<string, unknown> = {},
) {
	const res = await call(actor, "POST", base, {
		title: `Comunidad ${crypto.randomUUID().slice(0, 6)}`,
		description: "Docentes que comparten recursos.",
		visibility: "public",
		...overrides,
	});
	expect(res.status).toBe(201);
	return (await res.json()) as { id: string; slug: string; status: string };
}

async function approvedCommunity(overrides: Record<string, unknown> = {}) {
	const created = await requestCommunity("ana", overrides);
	const res = await call(
		"admin",
		"POST",
		`/api/admin/communities/${created.id}/approve`,
	);
	expect(res.status).toBe(200);
	return created;
}

async function addPublishedResource(createdBy: string) {
	const id = `${PREFIX}-r-${crypto.randomUUID().slice(0, 8)}`;
	await getDb()
		.db.insert(schema.resources)
		.values({
			id,
			slug: id,
			title: `Recurso ${id}`,
			description: "d",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			editorialStatus: "published",
			createdBy,
		});
	return id;
}

async function communityIdBySlug(slug: string) {
	const { eq } = await import("drizzle-orm");
	const [row] = await getDb()
		.db.select({ id: schema.communities.id })
		.from(schema.communities)
		.where(eq(schema.communities.slug, slug));
	return row?.id ?? "";
}

async function addMember(slug: string, userId: string) {
	await getDb()
		.db.insert(schema.communityMembers)
		.values({
			communityId: await communityIdBySlug(slug),
			userId,
			role: "member",
		});
}

beforeAll(async () => {
	for (const user of Object.values(USERS)) {
		await getDb()
			.db.insert(schema.user)
			.values({
				id: user.id,
				email: `${user.id}@ejemplo.test`,
				name: `Nombre ${user.id}`,
				role: user.role,
				emailVerified: true,
				isActive: true,
			})
			.onConflictDoNothing();
	}
});

describe("solicitar una comunidad (RF-010 a RF-013)", () => {
	test("sin sesión no se puede solicitar", async () => {
		const res = await call(null, "POST", base, {
			title: "T",
			description: "D",
			visibility: "public",
		});
		expect(res.status).toBe(401);
	});

	test("cualquier cuenta la solicita, también un reader, y queda pendiente", async () => {
		const created = await requestCommunity("dora");
		expect(created.status).toBe("pending");
	});

	test("los datos inválidos dan 400", async () => {
		const res = await call("dora", "POST", base, {
			title: "",
			visibility: "secreta",
		});
		expect(res.status).toBe(400);
	});

	test("reserva el alias mine y no tapa «Mis comunidades» (#493)", async () => {
		const rejected = await call("ana", "POST", base, {
			title: "Comunidad reservada",
			description: "No debe crearse.",
			visibility: "public",
			slug: "mine",
		});
		expect(rejected.status).toBe(400);
		expect(
			(
				(await rejected.json()) as {
					details: { field: string; message: string }[];
				}
			).details,
		).toEqual([
			{ field: "slug", message: expect.stringContaining("reservado") },
		]);

		const created = await requestCommunity("ana");
		expect(
			(await call("ana", "PATCH", `${base}/${created.slug}`, { slug: "mine" }))
				.status,
		).toBe(400);

		// La ruta fija sigue respondiendo y un alias válido abre su ficha.
		expect((await call("ana", "GET", `${base}/mine`)).status).toBe(200);
		const valid = await requestCommunity("ana", {
			slug: `${PREFIX}-docentes-fisica`,
		});
		expect((await call("ana", "GET", `${base}/${valid.slug}`)).status).toBe(
			200,
		);

		// No deja solicitudes pendientes: el límite por cuenta es de todo el fichero.
		for (const { id } of [created, valid]) {
			expect(
				(await call("admin", "DELETE", `/api/admin/communities/${id}`)).status,
			).toBe(200);
		}
	});

	test("una pendiente solo la ven quien la pidió y el admin, y no sale en el listado", async () => {
		const { slug } = await requestCommunity("dora");
		expect((await call(null, "GET", `${base}/${slug}`)).status).toBe(404);
		expect((await call("bea", "GET", `${base}/${slug}`)).status).toBe(404);
		expect((await call("carlos", "GET", `${base}/${slug}`)).status).toBe(404);
		expect((await call("dora", "GET", `${base}/${slug}`)).status).toBe(200);
		expect((await call("admin", "GET", `${base}/${slug}`)).status).toBe(200);
		const list = (await (
			await call(null, "GET", `${base}?limit=100`)
		).json()) as {
			data: { slug: string }[];
		};
		expect(list.data.map((row) => row.slug)).not.toContain(slug);
	});

	test("quien la pidió no se la aprueba con llamadas directas a la API", async () => {
		const { id, slug } = await requestCommunity("dora");
		expect(
			(
				await call("dora", "PATCH", `${base}/${slug}/status`, {
					status: "published",
				})
			).status,
		).toBe(403);
		expect(
			(await call("dora", "POST", `/api/admin/communities/${id}/approve`))
				.status,
		).toBe(403);
		expect(
			(await call("carlos", "POST", `/api/admin/communities/${id}/approve`))
				.status,
		).toBe(403);
		const detail = (await (
			await call("dora", "GET", `${base}/${slug}`)
		).json()) as {
			status: string;
		};
		expect(detail.status).toBe("pending");
	});

	test("rechazada: quien la pidió ve el motivo, la corrige y la reenvía", async () => {
		const { id, slug } = await requestCommunity("ana");
		expect(
			(await call("admin", "POST", `/api/admin/communities/${id}/reject`, {}))
				.status,
		).toBe(400);
		await call("admin", "POST", `/api/admin/communities/${id}/reject`, {
			reason: "Concreta el tema",
		});
		const detail = (await (
			await call("ana", "GET", `${base}/${slug}`)
		).json()) as {
			status: string;
			rejectionReason: string;
			viewer: { canEditRequest: boolean };
		};
		expect(detail).toMatchObject({
			status: "rejected",
			rejectionReason: "Concreta el tema",
			viewer: { canEditRequest: true },
		});
		expect(
			(await call("bea", "PATCH", `${base}/${slug}`, { title: "Otro" })).status,
		).toBe(404);
		expect(
			(await call("ana", "PATCH", `${base}/${slug}`, { title: "Física ESO" }))
				.status,
		).toBe(200);
		expect((await call("ana", "POST", `${base}/${slug}/resubmit`)).status).toBe(
			200,
		);
	});
});

describe("ficha y contenido (RF-005 a RF-009)", () => {
	test("al aprobarla sale en el listado con quien administra y sin correos", async () => {
		const { slug } = await approvedCommunity();
		const res = await call(null, "GET", `${base}?limit=100`);
		const text = await res.text();
		expect(text).toContain(slug);
		expect(text).not.toContain("@ejemplo.test");
		const detail = (await (
			await call(null, "GET", `${base}/${slug}`)
		).json()) as {
			admins: { id: string }[];
			memberCount: number;
			rejectionReason?: unknown;
			viewer: { canManage: boolean };
		};
		expect(detail.admins.map(({ id }) => id)).toEqual([USERS.ana.id]);
		expect(detail.memberCount).toBe(1);
		expect(detail.viewer.canManage).toBe(false);
		expect("rejectionReason" in detail).toBe(false);
	});

	test("privada: quien no es miembro ve la descripción, no los recursos ni los miembros", async () => {
		const { slug } = await approvedCommunity({ visibility: "private" });
		expect((await call(null, "GET", `${base}/${slug}`)).status).toBe(200);
		for (const actor of [null, "bea", "carlos"] as const) {
			expect(
				(await call(actor, "GET", `${base}/${slug}/resources`)).status,
			).toBe(403);
			expect((await call(actor, "GET", `${base}/${slug}/members`)).status).toBe(
				403,
			);
		}
		await addMember(slug, USERS.bea.id);
		expect((await call("bea", "GET", `${base}/${slug}/resources`)).status).toBe(
			200,
		);
		const members = await call("bea", "GET", `${base}/${slug}/members`);
		expect(members.status).toBe(200);
		expect(await members.text()).not.toContain("@ejemplo.test");
		expect((await call("admin", "GET", `${base}/${slug}/members`)).status).toBe(
			200,
		);
	});

	test("pública: los recursos los ve cualquiera, la lista de miembros no", async () => {
		const { slug } = await approvedCommunity();
		expect((await call(null, "GET", `${base}/${slug}/resources`)).status).toBe(
			200,
		);
		expect((await call(null, "GET", `${base}/${slug}/members`)).status).toBe(
			403,
		);
	});

	test("despublicada desaparece para el público y vuelve al publicarla", async () => {
		const { slug } = await approvedCommunity();
		expect(
			(
				await call("ana", "PATCH", `${base}/${slug}/status`, {
					status: "draft",
				})
			).status,
		).toBe(200);
		expect((await call(null, "GET", `${base}/${slug}`)).status).toBe(404);
		expect((await call(null, "GET", `${base}/${slug}/resources`)).status).toBe(
			404,
		);
		expect(
			(
				await call("ana", "PATCH", `${base}/${slug}/status`, {
					status: "published",
				})
			).status,
		).toBe(200);
		expect((await call(null, "GET", `${base}/${slug}`)).status).toBe(200);
	});

	test("cuenta visitas solo con un identificador de sesión válido", async () => {
		const { slug } = await approvedCommunity();
		expect(
			(await call(null, "POST", `${base}/${slug}/view`, { sessionId: "x" }))
				.status,
		).toBe(400);
		const sessionId = crypto.randomUUID();
		const res = await call(null, "POST", `${base}/${slug}/view`, { sessionId });
		expect(await res.json()).toEqual({ viewCount: 1 });
		await call(null, "POST", `${base}/${slug}/view`, { sessionId });
		const detail = (await (
			await call(null, "GET", `${base}/${slug}`)
		).json()) as {
			viewCount: number;
		};
		expect(detail.viewCount).toBe(1);
	});
});

describe("gestión desde el panel de administración (#775)", () => {
	test("el admin de la plataforma gestiona una comunidad privada sin ser miembro", async () => {
		const { slug } = await approvedCommunity({ visibility: "private" });
		const detail = (await (
			await call("admin", "GET", `${base}/${slug}`)
		).json()) as { viewer: { canManage: boolean } };
		expect(detail.viewer.canManage).toBe(true);
		expect(
			(await call("admin", "GET", `${base}/${slug}/members?limit=10`)).status,
		).toBe(200);
		expect(
			(
				await call("admin", "PATCH", `${base}/${slug}`, {
					description: "Editada desde el panel.",
				})
			).status,
		).toBe(200);
		// Un curator no tiene ese acceso.
		expect(
			(
				await call("carlos", "PATCH", `${base}/${slug}`, {
					description: "No",
				})
			).status,
		).not.toBe(200);
	});
});

describe("contenido enlazado (RF-020, Q-2)", () => {
	test("un miembro enlaza sus recursos publicados, no los ajenos", async () => {
		const { slug } = await approvedCommunity({ visibility: "private" });
		await addMember(slug, USERS.bea.id);
		const own = await addPublishedResource(USERS.bea.id);
		const foreign = await addPublishedResource(USERS.carlos.id);
		expect(
			(await call("bea", "PUT", `${base}/${slug}/resources/${own}`)).status,
		).toBe(201);
		expect(
			(await call("bea", "PUT", `${base}/${slug}/resources/${own}`)).status,
		).toBe(409);
		expect(
			(await call("bea", "PUT", `${base}/${slug}/resources/${foreign}`)).status,
		).toBe(403);
		expect(
			(await call("carlos", "PUT", `${base}/${slug}/resources/${foreign}`))
				.status,
		).toBe(403);
		expect(
			(await call("ana", "PUT", `${base}/${slug}/resources/${foreign}`)).status,
		).toBe(201);
		// Un miembro no quita lo que enlazó otra persona; el administrador sí.
		expect(
			(await call("bea", "DELETE", `${base}/${slug}/resources/${foreign}`))
				.status,
		).toBe(403);
		expect(
			(await call("bea", "DELETE", `${base}/${slug}/resources/${own}`)).status,
		).toBe(200);
		expect(
			(await call("ana", "DELETE", `${base}/${slug}/resources/${foreign}`))
				.status,
		).toBe(200);
	});

	test("un recurso que no está publicado no se puede enlazar", async () => {
		const { slug } = await approvedCommunity();
		const id = await addPublishedResource(USERS.ana.id);
		const { eq } = await import("drizzle-orm");
		await getDb()
			.db.update(schema.resources)
			.set({ editorialStatus: "draft" })
			.where(eq(schema.resources.id, id));
		expect(
			(await call("ana", "PUT", `${base}/${slug}/resources/${id}`)).status,
		).toBe(404);
	});
});

describe("miembros (RF-017, RF-018)", () => {
	test("el último administrador no se va ni se degrada; un miembro no expulsa", async () => {
		const { slug } = await approvedCommunity();
		await addMember(slug, USERS.bea.id);
		expect(
			(await call("ana", "DELETE", `${base}/${slug}/members/${USERS.ana.id}`))
				.status,
		).toBe(409);
		expect(
			(
				await call("ana", "PATCH", `${base}/${slug}/members/${USERS.ana.id}`, {
					role: "member",
				})
			).status,
		).toBe(409);
		expect(
			(await call("bea", "DELETE", `${base}/${slug}/members/${USERS.ana.id}`))
				.status,
		).toBe(403);
		expect(
			(
				await call("ana", "PATCH", `${base}/${slug}/members/${USERS.bea.id}`, {
					role: "owner",
				})
			).status,
		).toBe(400);
	});

	test("con otro administrador, se puede degradar y abandonar", async () => {
		const { slug } = await approvedCommunity();
		await addMember(slug, USERS.bea.id);
		expect(
			(
				await call("ana", "PATCH", `${base}/${slug}/members/${USERS.bea.id}`, {
					role: "admin",
				})
			).status,
		).toBe(200);
		expect(
			(await call("ana", "DELETE", `${base}/${slug}/members/${USERS.ana.id}`))
				.status,
		).toBe(200);
		const mine = (await (await call("ana", "GET", `${base}/mine`)).json()) as {
			memberships: { slug: string }[];
		};
		expect(mine.memberships.map((row) => row.slug)).not.toContain(slug);
	});
});

// #493: la ficha y el contenido se leen de una sola instantánea. Una petición
// iniciada antes del cambio a privada no puede ver un enlace añadido después.
describe("lecturas coherentes al cambiar la visibilidad (#493)", () => {
	test("el listado de recursos no mezcla estados si la comunidad pasa a privada a mitad", async () => {
		const { slug } = await approvedCommunity({ visibility: "public" });
		await addMember(slug, USERS.bea.id);
		const before = await addPublishedResource(USERS.ana.id);
		const after = await addPublishedResource(USERS.ana.id);
		expect(
			(await call("ana", "PUT", `${base}/${slug}/resources/${before}`)).status,
		).toBe(201);

		const communityId = await communityIdBySlug(slug);
		const turnPrivate = async () => {
			const { eq } = await import("drizzle-orm");
			await getDb()
				.db.update(schema.communities)
				.set({ visibility: "private" })
				.where(eq(schema.communities.id, communityId));
			await getDb()
				.db.insert(schema.communityResources)
				.values({ communityId, resourceId: after });
		};

		const original = repo.listCommunityResources;
		let change: Promise<void> | undefined;
		const spy = spyOn(repo, "listCommunityResources").mockImplementationOnce(
			async (...args: Parameters<typeof original>) => {
				change = turnPrivate();
				// PGlite comparte una conexión: el cambio espera a que termine la
				// lectura, como haría PostgreSQL con REPEATABLE READ.
				await Promise.race([change, Bun.sleep(300)]);
				return original(...args);
			},
		);
		try {
			const res = await call(null, "GET", `${base}/${slug}/resources`);
			expect(res.status).toBe(200);
			const body = (await res.json()) as { data: { id: string }[] };
			expect(body.data.map((row) => row.id)).toEqual([before]);
		} finally {
			await change;
			spy.mockRestore();
		}

		// Las peticiones nuevas ya ven el estado privado; los miembros siguen dentro.
		expect((await call(null, "GET", `${base}/${slug}/resources`)).status).toBe(
			403,
		);
		const member = await call("bea", "GET", `${base}/${slug}/resources`);
		expect(member.status).toBe(200);
		const memberBody = (await member.json()) as { data: { id: string }[] };
		expect(memberBody.data.map((row) => row.id).sort()).toEqual(
			[before, after].sort(),
		);
	});
});
test("una expulsión no mezcla miembros de dos instantáneas", async () => {
	const { slug } = await approvedCommunity({ visibility: "private" });
	await addMember(slug, USERS.bea.id);
	const url = `${base}/${slug}/members`;
	const read = () => call("bea", "GET", url);
	const before = await (await read()).json();
	const original = repo.listCommunityMembers;
	let change: Promise<void> | undefined;
	const spy = spyOn(repo, "listCommunityMembers").mockImplementationOnce(
		async (...args: Parameters<typeof original>) => {
			change = (async () => {
				expect(
					(await call("ana", "DELETE", url + "/" + USERS.bea.id)).status,
				).toBe(200);
				await addMember(slug, USERS.carlos.id);
			})();
			await Promise.race([change, Bun.sleep(300)]);
			return original(...args);
		},
	);
	try {
		expect(await (await read()).json()).toEqual(before);
	} finally {
		spy.mockRestore();
		await change;
	}
	expect((await read()).status).toBe(403);
});

describe("«Está en las comunidades…» de la ficha del recurso (F2, Q-1)", () => {
	async function link(slug: string, resourceId: string) {
		expect(
			(await call("ana", "PUT", `${base}/${slug}/resources/${resourceId}`))
				.status,
		).toBe(201);
	}

	test("solo lista las públicas publicadas, sin correos", async () => {
		const resourceId = await addPublishedResource(USERS.ana.id);
		const visible = await approvedCommunity({ title: "Pública visible" });
		const hidden = await approvedCommunity({ visibility: "private" });
		const unpublished = await approvedCommunity();
		await link(visible.slug, resourceId);
		await link(hidden.slug, resourceId);
		await link(unpublished.slug, resourceId);
		expect(
			(
				await call("ana", "PATCH", `${base}/${unpublished.slug}/status`, {
					status: "draft",
				})
			).status,
		).toBe(200);

		const res = await call(
			null,
			"GET",
			`/api/v1/resources/${resourceId}/communities`,
		);
		expect(res.status).toBe(200);
		const text = await res.text();
		expect(text).not.toContain("@ejemplo.test");
		const body = JSON.parse(text) as {
			data: { slug: string; visibility: string; title: string }[];
		};
		expect(body.data.map((row) => row.slug)).toEqual([visible.slug]);
		expect(body.data[0]).toMatchObject({
			visibility: "public",
			title: "Pública visible",
		});
	});

	test("un recurso sin comunidades da una lista vacía", async () => {
		const resourceId = await addPublishedResource(USERS.bea.id);
		const res = await call(
			null,
			"GET",
			`/api/v1/resources/${resourceId}/communities`,
		);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ data: [] });
	});

	test("un recurso que no existe o no está publicado da 404", async () => {
		expect(
			(await call(null, "GET", "/api/v1/resources/no-existe/communities"))
				.status,
		).toBe(404);
		const id = `${PREFIX}-r-draft-${crypto.randomUUID().slice(0, 6)}`;
		await getDb().db.insert(schema.resources).values({
			id,
			slug: id,
			title: "Borrador",
			description: "d",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			editorialStatus: "draft",
			createdBy: USERS.bea.id,
		});
		expect(
			(await call(null, "GET", `/api/v1/resources/${id}/communities`)).status,
		).toBe(404);
	});
});

test("un 403 del repositorio se devuelve como 403, no como 500", async () => {
	// La ruta comprueba los permisos antes de la transacción, pero la
	// decisión se repite dentro y puede denegar (visibilidad o rol cambiados
	// a la vez, #747): ese 403 tiene que llegar tal cual.
	const app = new Hono();
	app.get("/403", (c) =>
		communityErrorResponse(
			c,
			new repo.CommunityError("Permisos insuficientes", 403),
		),
	);
	const res = await app.request("/403");
	expect(res.status).toBe(403);
	expect(await res.json()).toEqual({ error: "Permisos insuficientes" });
});
