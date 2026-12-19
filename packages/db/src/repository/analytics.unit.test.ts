import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import type { DrizzleDB } from "../repository/shared.ts";
import {
	addResourceToCollection,
	createCollection,
	createResource,
	ensureTag,
	ensureUser,
	mergeTags,
	setResourceTagsByLabels,
	softDeleteUser,
} from "../repository.ts";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import {
	listAccountRemovalsReport,
	listMostActiveUsersReport,
	listResourceReport,
	listUserActivity,
	listUserLastAccessReport,
	listUserRegistrationsReport,
	markAccountRemovalPurged,
	purgeExpiredAccountRemovals,
	touchUserLastLogin,
} from "./analytics.ts";

describe("analytics repository (#717)", () => {
	let client: PGlite;
	let db: DrizzleDB;
	let adminId: string;

	beforeEach(async () => {
		client = new PGlite();
		await createTables(client);
		db = drizzle(client, { schema }) as unknown as DrizzleDB;
		adminId = crypto.randomUUID();
		await ensureUser(db, {
			id: adminId,
			email: `${adminId}@admin.test`,
			name: "Admin",
			role: "admin",
		});
	});

	afterEach(async () => {
		await client.close();
	});

	async function user(label: string, createdAt: Date, lastLoginAt?: Date) {
		const id = crypto.randomUUID();
		await ensureUser(db, {
			id,
			email: `${label}-${id}@example.test`,
			name: `Usuaria ${label}`,
			role: "author",
		});
		await db
			.update(schema.user)
			.set({ createdAt, lastLoginAt: lastLoginAt ?? null })
			.where(eq(schema.user.id, id));
		return id;
	}

	async function resource(
		label: string,
		data: {
			license?: string;
			resourceType?: string;
			createdAt?: Date;
			createdBy?: string;
		} = {},
	) {
		const created = await createResource(db, {
			title: `Recurso ${label} ${crypto.randomUUID()}`,
			description: "descripción",
			language: "es",
			license: data.license ?? "cc-by",
			resourceType: data.resourceType ?? "documento",
			createdBy: data.createdBy,
		});
		if (data.createdAt) {
			await db
				.update(schema.resources)
				.set({ createdAt: data.createdAt })
				.where(eq(schema.resources.id, created.id));
		}
		return created.id;
	}

	test("el informe de recursos combina licencia, tipo, etiqueta, colección y fechas", async () => {
		const ana = await user("ana", new Date("2025-01-01T00:00:00Z"));
		const inside = await resource("dentro", {
			license: "cc-by-sa",
			resourceType: "video",
			createdAt: new Date("2026-03-10T12:00:00Z"),
			createdBy: ana,
		});
		const otherLicense = await resource("otra licencia", {
			license: "cc-by",
			resourceType: "video",
			createdAt: new Date("2026-03-10T12:00:00Z"),
		});
		const oldDate = await resource("antigua", {
			license: "cc-by-sa",
			resourceType: "video",
			createdAt: new Date("2025-03-10T12:00:00Z"),
		});
		await setResourceTagsByLabels(db, inside, ["Fracciones"]);
		await setResourceTagsByLabels(db, oldDate, ["Fracciones"]);
		await setResourceTagsByLabels(db, otherLicense, ["Fracciones"]);
		const collection = await createCollection(db, {
			title: `Colección ${crypto.randomUUID()}`,
			description: "d",
			curatorId: adminId,
		});
		await addResourceToCollection(db, collection.id, inside);

		const result = await listResourceReport(db, {
			from: new Date("2026-01-01T00:00:00Z"),
			to: new Date("2026-12-31T23:59:59Z"),
			license: "cc-by-sa",
			resourceType: "video",
			tagSlug: "fracciones",
			collectionId: collection.id,
		});

		expect(result.data.map((row) => row.id)).toEqual([inside]);
		expect(result.total).toBe(1);
	});

	test("cada filtro se aplica por separado y la paginación ordena por fecha descendente", async () => {
		const older = await resource("a", {
			license: "cc-by",
			resourceType: "documento",
			createdAt: new Date("2026-01-01T00:00:00Z"),
		});
		const newer = await resource("b", {
			license: "cc-by",
			resourceType: "documento",
			createdAt: new Date("2026-02-01T00:00:00Z"),
		});
		await resource("c", {
			license: "cc0",
			resourceType: "audio",
			createdAt: new Date("2026-03-01T00:00:00Z"),
		});

		const byLicense = await listResourceReport(db, { license: "cc-by" });
		expect(byLicense.data.map((row) => row.id)).toEqual([newer, older]);
		expect(byLicense.total).toBe(2);

		const page = await listResourceReport(db, { limit: 1, offset: 1 });
		expect(page.data).toHaveLength(1);
		expect(page.total).toBe(3);
	});

	test("el filtro de etiqueta también encuentra por un sinónimo canónico", async () => {
		const id = await resource("etiquetado");
		await setResourceTagsByLabels(db, id, ["Álgebra"]);
		const canonical = await ensureTag(db, "Álgebra");
		const synonym = await ensureTag(db, "Algebra lineal");
		await mergeTags(db, synonym.id, canonical.id);

		const bySynonym = await listResourceReport(db, {
			tagSlug: synonym.slug,
		});
		expect(bySynonym.data.map((row) => row.id)).toContain(id);
	});

	test("la última visita se conserva y las visitas del periodo salen de la agregación diaria", async () => {
		const created = new Date("2026-04-01T00:00:00Z");
		const id = await resource("visitas", { createdAt: created });
		await db.insert(schema.resourceViewCounts).values({
			resourceId: id,
			viewCount: 7,
			legacyViewCount: 100,
			lastViewedAt: new Date("2026-04-02T10:00:00Z"),
		});
		await db.insert(schema.resourceViewDaily).values([
			{ resourceId: id, day: "2026-04-01", viewCount: 3 },
			{ resourceId: id, day: "2026-04-02", viewCount: 4 },
			{ resourceId: id, day: "2026-05-01", viewCount: 9 },
		]);

		const inRange = await listResourceReport(db, {
			from: new Date("2026-04-01T00:00:00Z"),
			to: new Date("2026-04-30T23:59:59Z"),
		});
		expect(inRange.data[0]).toMatchObject({
			id,
			viewCount: 107,
			lastViewedAt: new Date("2026-04-02T10:00:00Z"),
			visitsInRange: 7,
		});

		const noRange = await listResourceReport(db, {});
		expect(noRange.data[0]?.visitsInRange).toBeNull();
	});

	test("altas: filtra por fecha, incluye el último acceso y deja fuera las cuentas dadas de baja", async () => {
		const before = await user(
			"antes",
			new Date("2025-12-31T00:00:00Z"),
			new Date("2026-05-01T00:00:00Z"),
		);
		const inside = await user(
			"dentro",
			new Date("2026-01-15T00:00:00Z"),
			new Date("2026-05-02T00:00:00Z"),
		);
		const removed = await user("baja", new Date("2026-01-20T00:00:00Z"));
		await softDeleteUser(db, removed, adminId);

		const result = await listUserRegistrationsReport(db, {
			from: new Date("2026-01-01T00:00:00Z"),
			to: new Date("2026-01-31T23:59:59Z"),
		});
		expect(result.data.map((row) => row.id)).toEqual([inside]);
		expect(result.data[0]?.lastLoginAt).toEqual(
			new Date("2026-05-02T00:00:00Z"),
		);
		expect(result.data.map((row) => row.id)).not.toContain(before);
	});

	test("último acceso: solo cuentas con acceso dentro del rango, ordenadas por fecha", async () => {
		const first = await user(
			"primera",
			new Date("2026-01-01T00:00:00Z"),
			new Date("2026-02-01T00:00:00Z"),
		);
		const second = await user(
			"segunda",
			new Date("2026-01-01T00:00:00Z"),
			new Date("2026-02-03T00:00:00Z"),
		);
		await user("sin acceso", new Date("2026-01-01T00:00:00Z"));
		await user(
			"fuera",
			new Date("2026-01-01T00:00:00Z"),
			new Date("2026-03-01T00:00:00Z"),
		);

		const result = await listUserLastAccessReport(db, {
			from: new Date("2026-02-01T00:00:00Z"),
			to: new Date("2026-02-28T23:59:59Z"),
		});
		expect(result.data.map((row) => row.id)).toEqual([second, first]);
		expect(result.total).toBe(2);
	});

	test("usuarios más activos: cuenta los eventos del rango y desempata por el último", async () => {
		const ana = await user("ana", new Date("2026-01-01T00:00:00Z"));
		const luis = await user("luis", new Date("2026-01-01T00:00:00Z"));
		const events = [
			{ userId: ana, type: "auth_login", at: new Date("2026-02-01T10:00:00Z") },
			{
				userId: ana,
				type: "resource_created",
				at: new Date("2026-02-02T10:00:00Z"),
			},
			{
				userId: luis,
				type: "auth_login",
				at: new Date("2026-02-03T10:00:00Z"),
			},
			// Fuera del rango.
			{
				userId: luis,
				type: "auth_login",
				at: new Date("2026-03-03T10:00:00Z"),
			},
		];
		for (const event of events) {
			await db.insert(schema.activityEvents).values({
				id: crypto.randomUUID(),
				userId: event.userId,
				type: event.type,
				description: event.type,
				createdAt: event.at,
			});
		}

		const result = await listMostActiveUsersReport(db, {
			from: new Date("2026-02-01T00:00:00Z"),
			to: new Date("2026-02-28T23:59:59Z"),
		});
		expect(result.data.map((row) => row.id)).toEqual([ana, luis]);
		expect(result.data[0]).toMatchObject({ activityCount: 2 });
		expect(result.data[1]).toMatchObject({ activityCount: 1 });
	});

	test("bajas: la baja lógica deja un registro sin nombre ni correo, con retención", async () => {
		const removed = await user("borrada", new Date("2026-01-01T00:00:00Z"));
		const requestedAt = new Date("2026-04-01T10:00:00Z");

		await softDeleteUser(db, removed, adminId, { requestedAt });

		const rows = await db
			.select()
			.from(schema.accountRemovals)
			.where(eq(schema.accountRemovals.userId, removed));
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			userId: removed,
			origin: "admin",
			requestedAt,
			purgedAt: null,
			resourcesChoice: null,
			attributionWithdrawalRequested: false,
		});
		expect(rows[0]?.purgeAfter).toEqual(new Date("2029-04-01T10:00:00Z"));
		expect(Object.keys(rows[0] ?? {})).not.toContain("email");
		expect(Object.keys(rows[0] ?? {})).not.toContain("name");

		const report = await listAccountRemovalsReport(db, {
			from: new Date("2026-04-01T00:00:00Z"),
			to: new Date("2026-04-30T23:59:59Z"),
		});
		expect(report.data.map((row) => row.userId)).toEqual([removed]);
		expect(JSON.stringify(report.data)).not.toContain("@example.test");
	});

	test("la retención del registro se puede purgar y marcar como purgada", async () => {
		const removed = await user("purgada", new Date("2026-01-01T00:00:00Z"));
		await softDeleteUser(db, removed, adminId, {
			requestedAt: new Date("2026-04-01T00:00:00Z"),
		});

		await markAccountRemovalPurged(
			db,
			removed,
			new Date("2026-05-01T00:00:00Z"),
		);
		const [marked] = await db
			.select()
			.from(schema.accountRemovals)
			.where(eq(schema.accountRemovals.userId, removed));
		expect(marked?.purgedAt).toEqual(new Date("2026-05-01T00:00:00Z"));

		expect(
			await purgeExpiredAccountRemovals(db, new Date("2029-03-31T00:00:00Z")),
		).toBe(0);
		expect(
			await purgeExpiredAccountRemovals(db, new Date("2029-04-02T00:00:00Z")),
		).toBe(1);
	});

	test("el último acceso autenticado se guarda en su propio campo", async () => {
		const id = await user("acceso", new Date("2026-01-01T00:00:00Z"));
		const at = new Date("2026-06-01T08:30:00Z");
		await touchUserLastLogin(db, id, at);
		const [row] = await db
			.select({ lastLoginAt: schema.user.lastLoginAt })
			.from(schema.user)
			.where(eq(schema.user.id, id));
		expect(row?.lastLoginAt).toEqual(at);
	});

	test("la actividad de una cuenta se pagina de la más reciente a la más antigua", async () => {
		const ana = await user("actividad", new Date("2026-01-01T00:00:00Z"));
		const luis = await user("otra", new Date("2026-01-01T00:00:00Z"));
		const events = [
			{
				userId: ana,
				type: "resource_created",
				at: new Date("2026-02-01T10:00:00Z"),
			},
			{
				userId: ana,
				type: "resource_updated",
				at: new Date("2026-02-02T10:00:00Z"),
			},
			{
				userId: luis,
				type: "auth_login",
				at: new Date("2026-02-02T11:00:00Z"),
			},
			{ userId: ana, type: "auth_login", at: new Date("2026-02-03T10:00:00Z") },
		];
		for (const event of events) {
			await db.insert(schema.activityEvents).values({
				id: crypto.randomUUID(),
				userId: event.userId,
				type: event.type,
				description: event.type,
				createdAt: event.at,
			});
		}

		const first = await listUserActivity(db, ana, { limit: 2, offset: 0 });
		expect(first.total).toBe(3);
		expect(first.data.map((row) => row.type)).toEqual([
			"auth_login",
			"resource_updated",
		]);

		const second = await listUserActivity(db, ana, { limit: 2, offset: 2 });
		expect(second.data.map((row) => row.type)).toEqual(["resource_created"]);
	});
});
