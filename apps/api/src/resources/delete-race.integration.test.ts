/**
 * Borrado de un recurso con cambios concurrentes (#768). La autorización se
 * decide sobre la fila bloqueada, en la misma transacción que la borra y
 * registra la actividad. PGlite serializa las transacciones en una sola
 * conexión y no puede reproducir la carrera: hace falta PostgreSQL real.
 *
 *   docker run -d --rm -p 55432:5432 -e POSTGRES_PASSWORD=pg postgres:17-alpine
 *   TEST_DATABASE_URL=postgres://postgres:pg@localhost:55432/postgres \
 *     bun test apps/api/src/resources/delete-race.integration.test.ts
 *
 * Sin TEST_DATABASE_URL se salta. Crea una base propia y la borra al acabar.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as repo from "@procomun/db/repository";
import * as schema from "@procomun/db/schema";
import { createTables } from "@procomun/db/setup";
import { SQL } from "bun";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";
import { deleteManagedResource } from "./delete.ts";

const baseUrl = process.env.TEST_DATABASE_URL;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const describeDeletion = (title: string) => `Eliminaste el recurso «${title}»`;

describe.skipIf(!baseUrl)("borrado de recursos concurrente (#768)", () => {
	const dbName = `delete_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
	let admin: SQL;
	let firstConnection: SQL;
	let secondConnection: SQL;
	let holderConnection: SQL;
	let firstDb: repo.DrizzleDB;
	let secondDb: repo.DrizzleDB;

	beforeAll(async () => {
		admin = new SQL(baseUrl as string, { max: 1 });
		await admin.unsafe(`CREATE DATABASE ${dbName}`);
		const url = new URL(baseUrl as string);
		url.pathname = `/${dbName}`;
		firstConnection = new SQL(url.toString(), { max: 2 });
		secondConnection = new SQL(url.toString(), { max: 2 });
		holderConnection = new SQL(url.toString(), { max: 1 });
		await createTables({
			exec: (statement) => firstConnection.unsafe(statement),
		});
		firstDb = drizzle(firstConnection, { schema }) as unknown as repo.DrizzleDB;
		secondDb = drizzle(secondConnection, {
			schema,
		}) as unknown as repo.DrizzleDB;
	}, 60_000);

	afterAll(async () => {
		await Promise.all([
			firstConnection?.close(),
			secondConnection?.close(),
			holderConnection?.close(),
		]);
		await admin?.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
		await admin?.close();
	});

	async function user(role: string) {
		const id = `${role}-${crypto.randomUUID()}`;
		await repo.ensureUser(firstDb, {
			id,
			role,
			email: `${id}@local.invalid`,
			name: id,
		});
		return { id, role };
	}

	async function reviewResource(createdBy: string) {
		return repo.createResource(firstDb, {
			title: `Recurso ${crypto.randomUUID()}`,
			description: "Descripción completa del recurso",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			author: "Autora de prueba",
			createdBy,
			editorialStatus: "review",
			knowledgeAreaIds: ["matematicas"],
		});
	}

	/** Consultas de esta base esperando un bloqueo. */
	async function lockWaiters() {
		const rows = await admin.unsafe(
			`SELECT count(*)::int AS n FROM pg_stat_activity
			 WHERE datname = '${dbName}' AND wait_event_type = 'Lock'`,
		);
		return Number(rows[0]?.n ?? 0);
	}

	async function waitForLockWaiters(expected: number) {
		for (let i = 0; i < 200 && (await lockWaiters()) < expected; i++) {
			await sleep(25);
		}
		expect(await lockWaiters()).toBe(expected);
	}

	/**
	 * Abre una transacción que bloquea la fila del recurso (y, si se indica,
	 * la cambia) y no la confirma hasta llamar a `release`.
	 */
	async function holdResource(
		id: string,
		change?: (tx: SQL) => Promise<unknown>,
	) {
		let release: () => void = () => {};
		let locked: () => void = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const held = new Promise<void>((resolve) => {
			locked = resolve;
		});
		const holding = holderConnection.begin(async (tx) => {
			await tx`SELECT id FROM resources WHERE id = ${id} FOR UPDATE`;
			if (change) await change(tx);
			locked();
			await gate;
		});
		await held;
		return { release, holding };
	}

	async function deletionEvents(resourceId: string) {
		return firstDb
			.select()
			.from(schema.activityEvents)
			.where(
				and(
					eq(schema.activityEvents.resourceId, resourceId),
					eq(schema.activityEvents.type, "resource_deleted"),
				),
			);
	}

	test("si el autor retira el recurso a borrador antes, el curator no lo borra", async () => {
		const author = await user("author");
		const curator = await user("curator");
		const resource = await reviewResource(author.id);

		// El autor retira el recurso a borrador; su transacción aún no confirma.
		const { release, holding } = await holdResource(
			resource.id,
			(tx) =>
				tx`UPDATE resources SET editorial_status = 'draft' WHERE id = ${resource.id}`,
		);
		const deleting = deleteManagedResource(
			firstDb,
			curator,
			resource.id,
			describeDeletion,
		);
		try {
			await waitForLockWaiters(1);
		} finally {
			release();
			await holding;
		}

		expect(await deleting).toBe("forbidden");
		const stored = await repo.getResourceById(firstDb, resource.id);
		expect(stored?.editorialStatus).toBe("draft");
		expect(await deletionEvents(resource.id)).toHaveLength(0);
	}, 30_000);

	test("dos borrados simultáneos: solo uno tiene éxito y deja un único evento", async () => {
		const curator = await user("curator");
		const otherCurator = await user("curator");
		const author = await user("author");
		const resource = await reviewResource(author.id);

		const { release, holding } = await holdResource(resource.id);
		const first = deleteManagedResource(
			firstDb,
			curator,
			resource.id,
			describeDeletion,
		);
		const second = deleteManagedResource(
			secondDb,
			otherCurator,
			resource.id,
			describeDeletion,
		);
		try {
			await waitForLockWaiters(2);
		} finally {
			release();
			await holding;
		}

		const outcomes = (await Promise.all([first, second])).sort();
		expect(outcomes).toEqual(["deleted", "not_found"]);
		expect(await repo.getResourceById(firstDb, resource.id)).toBeNull();
		expect(await deletionEvents(resource.id)).toHaveLength(1);
	}, 30_000);
});
