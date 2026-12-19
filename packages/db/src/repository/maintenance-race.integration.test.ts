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
import { recordResourceView, touchUserLastLogin } from "./analytics.ts";
import {
	createAccountRemovalNotice,
	lockAccountNoticeCandidate,
	lockWithdrawalNotice,
	removeAccountForMaintenance,
	startMaintenanceRun,
	withdrawResourceForInactivity,
} from "./maintenance.ts";
import {
	listPendingResourcePurges,
	MaintenanceLeaseLostError,
	purgeExpiredDraft,
	purgeUnpublishedResourceOfAccount,
} from "./resource-purge.ts";
import type { DrizzleDB } from "./shared.ts";
import {
	listUnpublishedResourcesOfPurgedAccounts,
	purgeExpiredAccountPersonalData,
} from "./users.ts";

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

	test("una primera visita (sin fila de contador) cancela la retirada", async () => {
		const owner = await newUser();
		const resourceId = await newResource({
			createdBy: owner,
			lastViewedAt: addDays(NOW, -400),
		});
		// Puerta: el INSERT del contador espera a que el test la abra. Así la
		// visita ya tiene el bloqueo compartido del recurso pero aún no ha
		// escrito su fecha cuando arranca la retirada.
		await client.unsafe(`
			CREATE OR REPLACE FUNCTION hold_view_insert() RETURNS trigger AS $$
			BEGIN
				PERFORM pg_advisory_xact_lock(918273);
				RETURN NEW;
			END $$ LANGUAGE plpgsql;
			CREATE TRIGGER hold_view_insert BEFORE INSERT ON resource_view_counts
			FOR EACH ROW EXECUTE FUNCTION hold_view_insert();
		`);
		const holderGate = gate();
		const holder = client.begin(async (tx) => {
			await tx`SELECT pg_advisory_xact_lock(918273)`;
			holderGate.locked();
			await holderGate.opened;
		});
		try {
			await holderGate.held;
			const visit = recordResourceView(db, {
				resourceId,
				sessionHash: "a".repeat(64),
				now: NOW,
				windowMs: 24 * 60 * 60 * 1000,
			});
			expect(await waitForLockedQuery("resource_view_counts")).toBe(true);
			const withdrawing = withdrawResourceForInactivity(db, {
				id: resourceId,
				now: NOW,
				launchDate: LAUNCH,
			});
			// La retirada espera al bloqueo compartido de la visita.
			expect(await waitForLockedQuery('from "resources"')).toBe(true);
			holderGate.release();
			await holder;
			await visit;
			expect(await withdrawing).toBeNull();
			const [row] = await db
				.select({ status: schema.resources.editorialStatus })
				.from(schema.resources)
				.where(eq(schema.resources.id, resourceId));
			expect(row?.status).toBe("published");
		} finally {
			holderGate.release();
			await holder.catch(() => {});
			await client.unsafe(
				`DROP TRIGGER IF EXISTS hold_view_insert ON resource_view_counts;
				 DROP FUNCTION IF EXISTS hold_view_insert()`,
			);
		}
	}, 30_000);

	test("una pasada viva más de 6 h no se marca abandonada", async () => {
		const first = await startMaintenanceRun(db, {
			now: addDays(NOW, -10),
			dryRun: false,
		});
		expect(first).not.toBeNull();
		await db
			.update(schema.maintenanceRuns)
			.set({ heartbeatAt: NOW })
			.where(eq(schema.maintenanceRuns.id, first as string));
		const second = await startMaintenanceRun(db, { now: NOW, dryRun: false });
		expect(second).toBeNull();
		const [row] = await db
			.select({ status: schema.maintenanceRuns.status })
			.from(schema.maintenanceRuns)
			.where(eq(schema.maintenanceRuns.id, first as string));
		expect(row?.status).toBe("running");
		await db
			.update(schema.maintenanceRuns)
			.set({ status: "completed", finishedAt: NOW })
			.where(eq(schema.maintenanceRuns.id, first as string));
	}, 30_000);

	test("una pasada abandonada no puede seguir purgando ni dando de baja", async () => {
		const owner = await newUser();
		const resourceId = await newResource({ createdBy: owner });
		await db
			.update(schema.resources)
			.set({
				editorialStatus: "draft",
				autoWithdrawnAt: addDays(NOW, -120),
				autoWithdrawalNotifiedAt: addDays(NOW, -120),
				createdAt: addDays(NOW, -300),
			})
			.where(eq(schema.resources.id, resourceId));
		const userId = await newUser();
		await createAccountRemovalNotice(db, {
			userId,
			notifiedAt: addDays(NOW, -31),
			removeAfter: addDays(NOW, -1),
		});
		const abandoned = await startMaintenanceRun(db, {
			now: addDays(NOW, -1),
			dryRun: false,
		});
		expect(abandoned).not.toBeNull();
		await db
			.update(schema.maintenanceRuns)
			.set({ status: "abandoned", finishedAt: NOW })
			.where(eq(schema.maintenanceRuns.id, abandoned as string));

		await expect(
			purgeExpiredDraft(db, {
				id: resourceId,
				kind: "auto-withdrawn",
				now: NOW,
				runId: abandoned as string,
			}),
		).rejects.toBeInstanceOf(MaintenanceLeaseLostError);
		await expect(
			removeAccountForMaintenance(db, {
				userId,
				now: NOW,
				launchDate: LAUNCH,
				runId: abandoned as string,
			}),
		).rejects.toBeInstanceOf(MaintenanceLeaseLostError);
		expect(
			(
				await db
					.select()
					.from(schema.resources)
					.where(eq(schema.resources.id, resourceId))
			).length,
		).toBe(1);
		const [account] = await db
			.select({ email: schema.user.email })
			.from(schema.user)
			.where(eq(schema.user.id, userId));
		expect(account?.email).toContain("@ejemplo.test");
	}, 30_000);

	test("la purga no borra un recurso que se republica mientras espera el bloqueo", async () => {
		const resourceId = await newResource({});
		await db
			.update(schema.resources)
			.set({
				editorialStatus: "draft",
				autoWithdrawnAt: addDays(NOW, -120),
				autoWithdrawalNotifiedAt: addDays(NOW, -120),
				createdAt: addDays(NOW, -300),
			})
			.where(eq(schema.resources.id, resourceId));
		const republishGate = gate();
		const republishing = client.begin(async (tx) => {
			await tx`UPDATE resources SET editorial_status = 'published',
				published_at = ${NOW.toISOString()}::timestamp,
				auto_withdrawn_at = NULL, auto_withdrawal_notified_at = NULL
				WHERE id = ${resourceId}`;
			republishGate.locked();
			await republishGate.opened;
		});
		try {
			await republishGate.held;
			const purging = purgeExpiredDraft(db, {
				id: resourceId,
				kind: "auto-withdrawn",
				now: NOW,
			});
			expect(await waitForLockedQuery('from "resources"')).toBe(true);
			republishGate.release();
			await republishing;
			expect(await purging).toBeNull();
			expect(
				(
					await db
						.select()
						.from(schema.resources)
						.where(eq(schema.resources.id, resourceId))
				).length,
			).toBe(1);
		} finally {
			republishGate.release();
			await republishing.catch(() => {});
		}
	}, 30_000);

	test("no se envía el aviso de retirada si el recurso se republicó antes del bloqueo", async () => {
		const owner = await newUser();
		const resourceId = await newResource({ createdBy: owner });
		await db
			.update(schema.resources)
			.set({
				editorialStatus: "draft",
				autoWithdrawnAt: addDays(NOW, -30),
			})
			.where(eq(schema.resources.id, resourceId));
		const republishGate = gate();
		const republishing = client.begin(async (tx) => {
			await tx`UPDATE resources SET editorial_status = 'published',
				published_at = ${NOW.toISOString()}::timestamp,
				auto_withdrawn_at = NULL WHERE id = ${resourceId}`;
			republishGate.locked();
			await republishGate.opened;
		});
		try {
			await republishGate.held;
			const locking = db.transaction((tx) =>
				lockWithdrawalNotice(tx, resourceId),
			);
			expect(await waitForLockedQuery('from "resources"')).toBe(true);
			republishGate.release();
			await republishing;
			expect(await locking).toBeNull();
		} finally {
			republishGate.release();
			await republishing.catch(() => {});
		}
	}, 30_000);

	test("no se envía el aviso de baja si la cuenta vuelve a entrar antes del bloqueo", async () => {
		const userId = await newUser();
		const loginGate = gate();
		const loggingIn = client.begin(async (tx) => {
			await tx`UPDATE "user" SET last_login_at = ${NOW.toISOString()}::timestamp
				WHERE id = ${userId}`;
			loginGate.locked();
			await loginGate.opened;
		});
		try {
			await loginGate.held;
			const locking = db.transaction((tx) =>
				lockAccountNoticeCandidate(tx, {
					userId,
					now: NOW,
					launchDate: LAUNCH,
				}),
			);
			expect(await waitForLockedQuery('from "user"')).toBe(true);
			loginGate.release();
			await loggingIn;
			expect(await locking).toBeNull();
		} finally {
			loginGate.release();
			await loggingIn.catch(() => {});
		}
	}, 30_000);

	test("un borrador cuya purga aborta sigue en la lápida y se purga al reintentar", async () => {
		const owner = await newUser();
		await db
			.update(schema.user)
			.set({ deletedAt: addDays(NOW, -31) })
			.where(eq(schema.user.id, owner));
		const draft = await newResource({ createdBy: owner, status: "draft" });
		// Fallo determinista solo para ese recurso, antes de confirmar.
		await client.unsafe(`
			CREATE FUNCTION fail_purge_${dbName}() RETURNS trigger AS $$
			BEGIN
				IF OLD.id = '${draft}' THEN RAISE EXCEPTION 'fallo inyectado'; END IF;
				RETURN OLD;
			END $$ LANGUAGE plpgsql;
			CREATE TRIGGER fail_purge BEFORE DELETE ON resources
				FOR EACH ROW EXECUTE FUNCTION fail_purge_${dbName}();
		`);
		try {
			await expect(
				purgeUnpublishedResourceOfAccount(db, {
					id: draft,
					userId: owner,
					now: NOW,
				}),
			).rejects.toThrow();
			expect(
				await purgeExpiredAccountPersonalData(db, { userId: owner, now: NOW }),
			).toBe(true);
			const [row] = await db
				.select({ createdBy: schema.resources.createdBy })
				.from(schema.resources)
				.where(eq(schema.resources.id, draft));
			expect(row?.createdBy).toBe(owner);
			expect(
				await listUnpublishedResourcesOfPurgedAccounts(db, { limit: 50 }),
			).toContainEqual({ id: draft, userId: owner });
		} finally {
			await client.unsafe("DROP TRIGGER IF EXISTS fail_purge ON resources");
		}

		const journal = await purgeUnpublishedResourceOfAccount(db, {
			id: draft,
			userId: owner,
			now: NOW,
		});
		expect(journal?.resourceId).toBe(draft);
		expect(
			await listUnpublishedResourcesOfPurgedAccounts(db, { limit: 50 }),
		).not.toContainEqual({ id: draft, userId: owner });
		expect(
			(await listPendingResourcePurges(db, 50)).map((p) => p.resourceId),
		).toContain(draft);
	});
});
