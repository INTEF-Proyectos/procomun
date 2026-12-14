/**
 * Carreras del mantenimiento (#664) contra PostgreSQL real. PGlite serializa
 * en una sola conexión y no puede reproducir estos cruces.
 *
 *   TEST_DATABASE_URL=postgres://postgres:pg@localhost:55432/postgres \
 *     bun test packages/db/src/repository/maintenance-race.integration.test.ts
 *
 * Sin TEST_DATABASE_URL se salta. Crea una base propia y la borra al acabar.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { addDays } from "../maintenance-policy.ts";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import { touchUserLastLogin } from "./analytics.ts";
import {
	createAccountRemovalNotice,
	removeAccountForMaintenance,
	withdrawResourceForInactivity,
} from "./maintenance.ts";
import type { DrizzleDB } from "./shared.ts";

const baseUrl = process.env.TEST_DATABASE_URL;
const NOW = new Date("2026-12-14T09:00:00.000Z");
const LAUNCH = new Date("2025-01-10T00:00:00.000Z");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Sql = ReturnType<typeof postgres>;

/** Puerta que retiene una transacción hasta que el test la suelta. */
function gate() {
	let release!: () => void;
	let locked!: () => void;
	const opened = new Promise<void>((resolve) => {
		release = resolve;
	});
	const held = new Promise<void>((resolve) => {
		locked = resolve;
	});
	return { release, locked, opened, held };
}

describe.skipIf(!baseUrl)("mantenimiento bajo concurrencia real (#664)", () => {
	const dbName = `maint_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
	let admin: Sql;
	let client: Sql;
	let db: DrizzleDB;

	beforeAll(async () => {
		admin = postgres(baseUrl as string, { max: 1 });
		await admin.unsafe(`CREATE DATABASE ${dbName}`);
		const url = new URL(baseUrl as string);
		url.pathname = `/${dbName}`;
		client = postgres(url.toString(), { max: 8, onnotice: () => {} });
		await createTables({ exec: (sql) => client.unsafe(sql) });
		db = drizzle(client, { schema }) as unknown as DrizzleDB;
	}, 60_000);

	afterAll(async () => {
		await client.end();
		await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
		await admin.end();
	});

	async function newUser(role = "author") {
		const id = `u-${crypto.randomUUID().slice(0, 8)}`;
		await db.insert(schema.user).values({
			id,
			email: `${id}@ejemplo.test`,
			name: id,
			role,
			emailVerified: true,
			createdAt: new Date("2024-01-01T00:00:00Z"),
			lastLoginAt: addDays(NOW, -400),
		});
		return id;
	}

	async function newResource(data: {
		createdBy?: string;
		status?: string;
		lastViewedAt?: Date | null;
	}) {
		const id = `r-${crypto.randomUUID().slice(0, 8)}`;
		await db.insert(schema.resources).values({
			id,
			slug: id,
			title: `Recurso ${id}`,
			description: "descripción",
			license: "cc-by",
			resourceType: "documento",
			editorialStatus: data.status ?? "published",
			createdBy: data.createdBy,
			createdAt: new Date("2024-01-01T00:00:00Z"),
		});
		if (data.lastViewedAt) {
			await db.insert(schema.resourceViewCounts).values({
				resourceId: id,
				viewCount: 1,
				lastViewedAt: data.lastViewedAt,
			});
		}
		return id;
	}

	/** Espera a que una consulta concreta esté bloqueada en PostgreSQL. */
	async function waitForLockedQuery(fragment: string) {
		for (let i = 0; i < 200; i++) {
			const rows = await client`
				SELECT count(*)::int AS n FROM pg_stat_activity
				WHERE datname = current_database()
					AND wait_event_type = 'Lock'
					AND query ILIKE ${`%${fragment}%`}`;
			if (Number(rows[0]?.n ?? 0) > 0) return true;
			await sleep(25);
		}
		return false;
	}

	test("una visita en curso durante la retirada debería cancelarla", async () => {
		const owner = await newUser();
		const resourceId = await newResource({
			createdBy: owner,
			lastViewedAt: addDays(NOW, -400),
		});

		const visitGate = gate();
		const visit = client.begin(async (tx) => {
			await tx`UPDATE resource_view_counts SET last_viewed_at = ${NOW.toISOString()}::timestamp
				WHERE resource_id = ${resourceId}`;
			visitGate.locked();
			await visitGate.opened;
		});
		try {
			await visitGate.held;
			const withdrawing = withdrawResourceForInactivity(db, {
				id: resourceId,
				now: NOW,
				launchDate: LAUNCH,
			});
			await sleep(300);
			visitGate.release();
			await visit;
			// Sin arreglo la retirada ya se confirmó con la visita antigua.
			expect(await withdrawing).toBeNull();

			const [row] = await db
				.select({ status: schema.resources.editorialStatus })
				.from(schema.resources)
				.where(eq(schema.resources.id, resourceId));
			expect(row?.status).toBe("published");
		} finally {
			visitGate.release();
			await visit.catch(() => {});
		}
	}, 30_000);

	test("la baja automática toma el guardián de comunidades antes de la fila de la cuenta", async () => {
		const userId = await newUser();
		await createAccountRemovalNotice(db, {
			userId,
			notifiedAt: addDays(NOW, -31),
			removeAfter: addDays(NOW, -1),
		});

		const holderGate = gate();
		const holder = client.begin(async (tx) => {
			await tx`SELECT pg_advisory_xact_lock(hashtext('procomun:community-admin-guard'))`;
			holderGate.locked();
			await holderGate.opened;
		});
		try {
			await holderGate.held;
			const removing = removeAccountForMaintenance(db, {
				userId,
				now: NOW,
				launchDate: LAUNCH,
			}).catch((error: unknown) => error);
			expect(await waitForLockedQuery("pg_advisory_xact_lock")).toBe(true);

			// Mientras espera el guardián, no debe tener ya la fila de la cuenta:
			// el orden inverso es el que forma el ciclo con el bloqueo de cuentas.
			let rowLocked = false;
			try {
				await client.begin(async (tx) => {
					await tx`SELECT id FROM "user" WHERE id = ${userId} FOR UPDATE NOWAIT`;
				});
			} catch {
				rowLocked = true;
			}
			expect(rowLocked).toBe(false);
			holderGate.release();
			await holder;
			await removing;
		} finally {
			holderGate.release();
			await holder.catch(() => {});
		}
	}, 30_000);

	test("un acceso que llega durante la baja no repuebla el último acceso", async () => {
		const userId = await newUser();
		const removalGate = gate();
		const removal = client.begin(async (tx) => {
			await tx`UPDATE "user" SET deleted_at = ${NOW.toISOString()}::timestamp,
				last_login_at = NULL WHERE id = ${userId}`;
			removalGate.locked();
			await removalGate.opened;
		});
		try {
			await removalGate.held;
			const touching = touchUserLastLogin(db, userId, addDays(NOW, 1));
			expect(await waitForLockedQuery("last_login_at")).toBe(true);
			removalGate.release();
			await removal;
			await touching;

			const [row] = await db
				.select({ lastLoginAt: schema.user.lastLoginAt })
				.from(schema.user)
				.where(eq(schema.user.id, userId));
			expect(row?.lastLoginAt).toBeNull();
		} finally {
			removalGate.release();
			await removal.catch(() => {});
		}
	}, 30_000);
});
