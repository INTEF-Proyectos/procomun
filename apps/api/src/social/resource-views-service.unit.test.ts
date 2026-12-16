import { describe, expect, test } from "bun:test";
import * as repo from "@procomun/db/repository";
import {
	resourceViewCounts,
	resourceViewDaily,
	resourceViewSessions,
} from "@procomun/db/schema";
import { eq } from "drizzle-orm";
import { getDb } from "../db.ts";
import {
	getResourceViewCount,
	hashViewSession,
	isValidViewSessionId,
	recordResourceView,
	VIEW_SESSION_WINDOW_MS,
} from "./resource-views-service.ts";

async function createResource() {
	return repo.createResource(getDb().db, {
		title: `Views Resource ${crypto.randomUUID()}`,
		description: "desc",
		language: "es",
		license: "cc-by",
		resourceType: "documento",
	});
}

describe("resource-views-service", () => {
	test("solo acepta UUID como identificador de sesión", () => {
		expect(isValidViewSessionId(crypto.randomUUID())).toBe(true);
		expect(isValidViewSessionId("127.0.0.1")).toBe(false);
		expect(isValidViewSessionId(42)).toBe(false);
		expect(isValidViewSessionId(undefined)).toBe(false);
	});

	test("guarda solo el hash de la sesión, nunca el identificador", async () => {
		const resource = await createResource();
		const sessionId = crypto.randomUUID();
		await recordResourceView(resource.id, sessionId);

		const rows = await getDb()
			.db.select()
			.from(resourceViewSessions)
			.where(eq(resourceViewSessions.resourceId, resource.id));
		expect(rows).toHaveLength(1);
		expect(rows[0]?.sessionHash).toBe(hashViewSession(sessionId));
		expect(rows[0]?.sessionHash).not.toContain(sessionId);
	});

	test("pasada la ventana, la misma sesión vuelve a contar", async () => {
		const resource = await createResource();
		const sessionId = crypto.randomUUID();
		const start = new Date("2026-10-26T08:00:00.000Z");

		expect(
			await recordResourceView(resource.id, sessionId, { now: start }),
		).toBe(1);
		expect(
			await recordResourceView(resource.id, sessionId, {
				now: new Date(start.getTime() + 60_000),
			}),
		).toBe(1);
		expect(
			await recordResourceView(resource.id, sessionId, {
				now: new Date(start.getTime() + VIEW_SESSION_WINDOW_MS + 1),
			}),
		).toBe(2);
	});

	test("el total suma las visitas históricas importadas", async () => {
		const resource = await createResource();
		await getDb()
			.db.insert(resourceViewCounts)
			.values({ resourceId: resource.id, legacyViewCount: 120 });

		expect(await getResourceViewCount(resource.id)).toBe(120);
		expect(await recordResourceView(resource.id, crypto.randomUUID())).toBe(
			121,
		);
	});

	test("la suma no desborda con el máximo de visitas históricas (#667)", async () => {
		const resource = await createResource();
		await getDb()
			.db.insert(resourceViewCounts)
			.values({ resourceId: resource.id, legacyViewCount: 2_147_483_647 });

		expect(await recordResourceView(resource.id, crypto.randomUUID())).toBe(
			2_147_483_648,
		);
		expect(await getResourceViewCount(resource.id)).toBe(2_147_483_648);
	});

	test("un recurso sin visitas devuelve 0", async () => {
		const resource = await createResource();
		expect(await getResourceViewCount(resource.id)).toBe(0);
	});

	test("guarda la última visita válida y agrega las visitas por día (#717)", async () => {
		const resource = await createResource();
		const first = new Date("2026-04-01T08:00:00.000Z");
		const second = new Date("2026-04-01T18:00:00.000Z");
		const nextDay = new Date("2026-04-02T09:00:00.000Z");

		await recordResourceView(resource.id, crypto.randomUUID(), {
			now: first,
		});
		await recordResourceView(resource.id, crypto.randomUUID(), {
			now: second,
		});
		await recordResourceView(resource.id, crypto.randomUUID(), {
			now: nextDay,
		});

		const [counter] = await getDb()
			.db.select()
			.from(resourceViewCounts)
			.where(eq(resourceViewCounts.resourceId, resource.id));
		expect(counter?.lastViewedAt).toEqual(nextDay);

		const daily = await getDb()
			.db.select()
			.from(resourceViewDaily)
			.where(eq(resourceViewDaily.resourceId, resource.id));
		expect(daily).toHaveLength(2);
		expect(daily).toContainEqual({
			resourceId: resource.id,
			day: "2026-04-01",
			viewCount: 2,
		});
		expect(daily).toContainEqual({
			resourceId: resource.id,
			day: "2026-04-02",
			viewCount: 1,
		});
	});

	test("una visita con fecha anterior no retrasa la última visita (#727)", async () => {
		const resource = await createResource();
		const afterMidnight = new Date("2026-04-02T00:00:00.100Z");
		const beforeMidnight = new Date("2026-04-01T23:59:59.900Z");

		await recordResourceView(resource.id, crypto.randomUUID(), {
			now: afterMidnight,
		});
		await recordResourceView(resource.id, crypto.randomUUID(), {
			now: beforeMidnight,
		});

		const [counter] = await getDb()
			.db.select()
			.from(resourceViewCounts)
			.where(eq(resourceViewCounts.resourceId, resource.id));
		expect(counter?.viewCount).toBe(2);
		expect(counter?.lastViewedAt).toEqual(afterMidnight);
	});

	test("las visitas históricas no inventan días ni última visita (#717)", async () => {
		const resource = await createResource();
		await getDb()
			.db.insert(resourceViewCounts)
			.values({ resourceId: resource.id, legacyViewCount: 500 });

		const [counter] = await getDb()
			.db.select()
			.from(resourceViewCounts)
			.where(eq(resourceViewCounts.resourceId, resource.id));
		expect(counter?.lastViewedAt).toBeNull();
		expect(
			await getDb()
				.db.select()
				.from(resourceViewDaily)
				.where(eq(resourceViewDaily.resourceId, resource.id)),
		).toHaveLength(0);
	});
});
