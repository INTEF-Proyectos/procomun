import { describe, expect, test } from "bun:test";
import * as repo from "@procomun/db/repository";
import { communities, communityResources } from "@procomun/db/schema";
import { Hono } from "hono";
import type { AuthEnv } from "../../auth/middleware.ts";
import { getDb } from "../../db.ts";
import { adminRoutes } from "./index.ts";

function createApp(mockUser: Record<string, unknown> | null = null) {
	const app = new Hono<AuthEnv>();
	app.use("*", async (c, next) => {
		c.set("user", mockUser as AuthEnv["Variables"]["user"]);
		c.set(
			"session",
			mockUser ? ({ id: "s" } as AuthEnv["Variables"]["session"]) : null,
		);
		await next();
	});
	app.route("/api/admin", adminRoutes);
	return app;
}

const adminApp = createApp({ id: "1", role: "admin", name: "Admin" });

type Row = {
	id: string;
	title: string;
	visibility: string;
	status: string;
	publishedResources: number;
};

async function seedCommunity(
	title: string,
	status: string,
	visibility: string,
) {
	const id = crypto.randomUUID();
	await getDb()
		.db.insert(communities)
		.values({
			id,
			slug: `informe-${id}`,
			title,
			description: "d",
			status,
			visibility,
		});
	return id;
}

async function seedLinkedResource(
	communityId: string,
	editorialStatus: string,
	addedAt: Date,
) {
	const resource = await repo.createResource(getDb().db, {
		title: `Recurso ${crypto.randomUUID()}`,
		description: "d",
		language: "es",
		license: "cc-by",
		resourceType: "documento",
		editorialStatus,
	});
	await getDb()
		.db.insert(communityResources)
		.values({ communityId, resourceId: resource.id, addedAt });
}

describe("GET /api/admin/analytics/communities (#773)", () => {
	test("solo administradores: sin sesión, author y curator no acceden", async () => {
		const anonymous = await createApp(null).request(
			"/api/admin/analytics/communities",
		);
		expect(anonymous.status).toBe(401);
		for (const role of ["author", "curator", "editor"]) {
			const app = createApp({ id: "1", role, name: role });
			for (const path of ["communities", "communities/export"]) {
				const res = await app.request(`/api/admin/analytics/${path}`);
				expect(res.status).toBe(403);
			}
		}
		const res = await adminApp.request("/api/admin/analytics/communities");
		expect(res.status).toBe(200);
	});

	test("una fila por comunidad con los recursos publicados enlazados en el periodo", async () => {
		const tag = crypto.randomUUID();
		const published = await seedCommunity(
			`Publicada ${tag}`,
			"published",
			"public",
		);
		const draft = await seedCommunity(`Borrador ${tag}`, "draft", "private");
		const pending = await seedCommunity(
			`Pendiente ${tag}`,
			"pending",
			"public",
		);
		await seedLinkedResource(
			published,
			"published",
			new Date("2026-05-10T10:00:00Z"),
		);
		await seedLinkedResource(
			published,
			"draft",
			new Date("2026-05-10T10:00:00Z"),
		);
		await seedLinkedResource(
			published,
			"published",
			new Date("2026-06-01T00:00:00Z"),
		);

		const res = await adminApp.request(
			"/api/admin/analytics/communities?from=2026-05-01&to=2026-05-31&limit=100",
		);
		expect(res.status).toBe(200);
		const body = (await res.json()) as { data: Row[]; total: number };
		const byId = new Map(body.data.map((row) => [row.id, row]));
		expect(byId.get(published)).toMatchObject({
			visibility: "public",
			status: "published",
			publishedResources: 1,
		});
		expect(byId.get(draft)).toMatchObject({
			visibility: "private",
			status: "draft",
			publishedResources: 0,
		});
		expect(byId.has(pending)).toBe(false);
	});

	test("un rango de fechas inválido responde 400", async () => {
		const res = await adminApp.request(
			"/api/admin/analytics/communities?from=2026-02-01&to=2026-01-01",
		);
		expect(res.status).toBe(400);
	});

	test("el CSV trae las mismas filas que la tabla y neutraliza fórmulas", async () => {
		const id = await seedCommunity(
			'=HYPERLINK("http://example.test","pulsa")',
			"published",
			"private",
		);
		await seedLinkedResource(id, "published", new Date("2026-07-15T08:00:00Z"));
		const query = "from=2026-07-01&to=2026-07-31";

		const json = (await (
			await adminApp.request(
				`/api/admin/analytics/communities?${query}&limit=100`,
			)
		).json()) as { total: number };
		const res = await adminApp.request(
			`/api/admin/analytics/communities/export?${query}`,
		);
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toContain("text/csv");
		expect(res.headers.get("content-disposition")).toContain(
			"informe-comunidades-",
		);
		const lines = (await res.text()).trimEnd().split("\r\n");
		expect(lines[0]).toBe(
			"id,slug,titulo,modalidad,estado,recursos_publicados_periodo",
		);
		expect(lines.length - 1).toBe(json.total);
		expect(lines).toContain(
			`${id},informe-${id},"'=HYPERLINK(""http://example.test"",""pulsa"")",Privada,Publicada,1`,
		);
	});
});
