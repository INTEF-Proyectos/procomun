import { describe, expect, test } from "bun:test";
import * as repo from "@procomun/db/repository";
import { activityEvents, user } from "@procomun/db/schema";
import { eq, inArray } from "drizzle-orm";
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
const curatorApp = createApp({ id: "1", role: "curator", name: "Curator" });
const authorApp = createApp({ id: "1", role: "author", name: "Author" });

async function seedResource(
	data: Partial<Parameters<typeof repo.createResource>[1]> = {},
) {
	return repo.createResource(getDb().db, {
		title: `Informe ${crypto.randomUUID()}`,
		description: "descripción",
		language: "es",
		license: "cc-by",
		resourceType: "documento",
		...data,
	});
}

describe("GET /api/admin/analytics (#717)", () => {
	test("solo administradores: curator y author reciben 403", async () => {
		for (const app of [curatorApp, authorApp]) {
			const res = await app.request("/api/admin/analytics/resources");
			expect(res.status).toBe(403);
		}
		const res = await adminApp.request("/api/admin/analytics/resources");
		expect(res.status).toBe(200);
	});

	test("el informe de recursos filtra y pagina en la base de datos", async () => {
		// La base de los tests se comparte entre ficheros: un tipo único aísla
		// este caso de los recursos que crean otros.
		const uniqueType = `tipo-${crypto.randomUUID()}`;
		const wanted = await seedResource({ resourceType: uniqueType });
		await seedResource({ resourceType: uniqueType, license: "cc0" });

		const res = await adminApp.request(
			`/api/admin/analytics/resources?resourceType=${uniqueType}&license=cc-by&limit=5`,
		);
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			data: Array<{ id: string }>;
			total: number;
			limit: number;
		};
		expect(body.data.map((row) => row.id)).toEqual([wanted.id]);
		expect(body.total).toBe(1);
		expect(body.limit).toBe(5);
	});

	test("un rango de fechas inválido responde 400", async () => {
		const res = await adminApp.request(
			"/api/admin/analytics/resources?from=2026-02-01&to=2026-01-01",
		);
		expect(res.status).toBe(400);
		const body = (await res.json()) as { error: string };
		expect(body.error).toContain("posterior");
	});

	test("la exportación CSV neutraliza fórmulas y se registra en la auditoría", async () => {
		const dangerous = await seedResource({
			title: '=HYPERLINK("http://example.test","pulsa")',
			license: "cc-by-nd",
		});

		const res = await adminApp.request(
			"/api/admin/analytics/resources/export?license=cc-by-nd",
		);
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toContain("text/csv");
		expect(res.headers.get("content-disposition")).toContain("attachment");
		const csv = await res.text();
		expect(csv.startsWith("id,slug,titulo,licencia")).toBe(true);
		expect(csv).toContain(dangerous.id);
		// #655: the type by its catalogue name.
		expect(csv).toContain(",cc-by-nd,Documento,");
		expect(csv).toContain(`'=HYPERLINK(""http://example.test"",""pulsa"")`);
		expect(csv).not.toContain(
			`\r\n${dangerous.id},${dangerous.slug},=HYPERLINK`,
		);

		const audit = await getDb()
			.db.select()
			.from(activityEvents)
			.where(eq(activityEvents.type, "admin_report_exported"));
		expect(audit.length).toBeGreaterThan(0);
		expect(audit[audit.length - 1]?.userId).toBe("1");
	});

	test("el CSV de recursos muestra «Sin tipo» si el tipo está en blanco (#655)", async () => {
		const license = `lic-${crypto.randomUUID().slice(0, 8)}`;
		const cases = [
			["", "Sin tipo"],
			["  ", "Sin tipo"],
			["\t\n", "Sin tipo"],
			["guia-docente", "Guía docente"],
			["tipo-antiguo", "tipo-antiguo"],
			["=1+1", "'=1+1"],
		] as const;
		const expected: string[] = [];
		for (const [resourceType, label] of cases) {
			const { id } = await seedResource({ license, resourceType });
			expected.push(`${id},${label}`);
		}

		const res = await adminApp.request(
			`/api/admin/analytics/resources/export?license=${license}`,
		);
		const rows = (await res.text()).trimEnd().split("\r\n").slice(1);
		const actual = rows.map((row) => {
			const cells = row.split(",");
			return `${cells[0]},${cells[4]}`;
		});
		expect(actual.sort()).toEqual(expected.sort());
	});

	test("altas de usuarios por rango, sin correo en el informe", async () => {
		const id = crypto.randomUUID();
		await repo.ensureUser(getDb().db, {
			id,
			email: `${id}@altas.test`,
			name: "Alta del informe",
			role: "author",
		});

		const res = await adminApp.request(
			`/api/admin/analytics/users/registrations?from=${new Date(Date.now() - 86_400_000).toISOString()}&to=${new Date(Date.now() + 86_400_000).toISOString()}`,
		);
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			data: Array<Record<string, unknown>>;
		};
		const row = body.data.find((item) => item.id === id);
		expect(row).toBeDefined();
		expect(row).not.toHaveProperty("email");
	});

	test("último acceso usa last_login_at", async () => {
		const id = crypto.randomUUID();
		await repo.ensureUser(getDb().db, {
			id,
			email: `${id}@acceso.test`,
			name: "Acceso del informe",
			role: "author",
		});
		await repo.touchUserLastLogin(
			getDb().db,
			id,
			new Date("2026-05-05T10:00:00.000Z"),
		);

		const res = await adminApp.request(
			"/api/admin/analytics/users/last-access?from=2026-05-01&to=2026-05-31",
		);
		const body = (await res.json()) as {
			data: Array<{ id: string; lastLoginAt: string }>;
		};
		const row = body.data.find((item) => item.id === id);
		expect(row?.lastLoginAt).toBe("2026-05-05T10:00:00.000Z");
	});

	test("los usuarios más activos se ordenan por número de eventos", async () => {
		const quiet = crypto.randomUUID();
		const busy = crypto.randomUUID();
		for (const [id, label] of [
			[quiet, "quieto"],
			[busy, "activo"],
		] as const) {
			await repo.ensureUser(getDb().db, {
				id,
				email: `${id}@${label}.test`,
				name: label,
				role: "author",
			});
		}
		for (let i = 0; i < 3; i++) {
			await getDb()
				.db.insert(activityEvents)
				.values({
					id: crypto.randomUUID(),
					userId: busy,
					type: "test_activity",
					description: "actividad",
					createdAt: new Date("2026-06-01T10:00:00.000Z"),
				});
		}
		await getDb()
			.db.insert(activityEvents)
			.values({
				id: crypto.randomUUID(),
				userId: quiet,
				type: "test_activity",
				description: "actividad",
				createdAt: new Date("2026-06-02T10:00:00.000Z"),
			});

		const res = await adminApp.request(
			"/api/admin/analytics/users/most-active?from=2026-06-01&to=2026-06-30",
		);
		const body = (await res.json()) as {
			data: Array<{ id: string; activityCount: number }>;
		};
		const busyRow = body.data.find((row) => row.id === busy);
		const quietRow = body.data.find((row) => row.id === quiet);
		expect(busyRow?.activityCount).toBe(3);
		expect(quietRow?.activityCount).toBe(1);
		expect(body.data.indexOf(busyRow as never)).toBeLessThan(
			body.data.indexOf(quietRow as never),
		);
	});

	test("las bajas de cuentas no exponen nombre ni correo", async () => {
		const id = crypto.randomUUID();
		await repo.ensureUser(getDb().db, {
			id,
			email: `${id}@baja.test`,
			name: "Cuenta dada de baja",
			role: "author",
		});
		await repo.softDeleteUser(getDb().db, id, "1");

		const res = await adminApp.request(
			"/api/admin/analytics/users/removals?limit=100",
		);
		expect(res.status).toBe(200);
		const text = await res.text();
		expect(text).toContain(id);
		expect(text).not.toContain("@baja.test");
		expect(text).not.toContain("Cuenta dada de baja");
	});

	test("un informe de usuarios inexistente responde 404 aunque el nombre esté en el prototipo", async () => {
		for (const kind of [
			"no-existe",
			"toString",
			"constructor",
			"__proto__",
			"hasOwnProperty",
		]) {
			const res = await adminApp.request(`/api/admin/analytics/users/${kind}`);
			expect(res.status).toBe(404);
		}
	});

	test("la exportación de recursos recorre todas las páginas y no se corta en el tope de paginación", async () => {
		const license = `lic-${crypto.randomUUID()}`;
		const seeded = 501;
		for (let i = 0; i < seeded; i++) await seedResource({ license });

		const json = await adminApp.request(
			`/api/admin/analytics/resources?license=${license}`,
		);
		const { total } = (await json.json()) as { total: number };
		expect(total).toBe(seeded);

		const res = await adminApp.request(
			`/api/admin/analytics/resources/export?license=${license}`,
		);
		expect(res.status).toBe(200);
		const csv = await res.text();
		const dataLines = csv
			.split("\r\n")
			.filter((line) => line !== "")
			.slice(1);
		expect(dataLines).toHaveLength(total);
	});

	test("la exportación de altas de usuarios tampoco se corta en el tope de paginación", async () => {
		// Fecha propia en el pasado: aísla estas altas de las que crean otros tests
		// en la base compartida y deja un rango con un total exacto.
		const createdAt = new Date("1999-05-05T12:00:00.000Z");
		const seeded = 122;
		const ids: string[] = [];
		for (let i = 0; i < seeded; i++) {
			const id = crypto.randomUUID();
			ids.push(id);
			await repo.ensureUser(getDb().db, {
				id,
				email: `${id}@export-altas.test`,
				name: `Alta ${i}`,
				role: "author",
			});
		}
		await getDb()
			.db.update(user)
			.set({ createdAt })
			.where(inArray(user.id, ids));

		const range = "from=1999-01-01&to=1999-12-31";
		const json = await adminApp.request(
			`/api/admin/analytics/users/registrations?${range}&limit=1`,
		);
		const { total } = (await json.json()) as { total: number };
		expect(total).toBe(seeded);

		const res = await adminApp.request(
			`/api/admin/analytics/users/registrations/export?${range}`,
		);
		expect(res.status).toBe(200);
		const csv = await res.text();
		const dataLines = csv
			.split("\r\n")
			.filter((line) => line !== "")
			.slice(1);
		expect(dataLines).toHaveLength(total);
	});
});
