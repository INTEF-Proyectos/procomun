/**
 * Carrera entre publicar una comunidad y bloquear a su único administrador
 * (#493, revisión de #689). PGlite serializa las transacciones en una sola
 * conexión y no puede reproducirla: hace falta PostgreSQL real.
 *
 *   docker run -d --rm -p 55432:5432 -e POSTGRES_PASSWORD=pg postgres:17-alpine
 *   TEST_DATABASE_URL=postgres://postgres:pg@localhost:55432/postgres \
 *     bun test packages/db/src/repository/community-admin-race.integration.test.ts
 *
 * Sin TEST_DATABASE_URL se salta. Crea una base propia y la borra al acabar.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import {
	approveCommunity,
	createCommunityRequest,
	getCommunityById,
	setCommunityStatus,
} from "./communities.ts";
import {
	addCommunityMember,
	getCommunityMembership,
	listPublishedCommunitiesWithoutActiveAdmin,
	setCommunityMemberRole,
} from "./community-members.ts";
import type { DrizzleDB } from "./shared.ts";
import { setUserBlocked } from "./users.ts";

const baseUrl = process.env.TEST_DATABASE_URL;

type Sql = ReturnType<typeof postgres>;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!baseUrl)(
	"publicar y bloquear al único administrador a la vez (#493, R-2)",
	() => {
		const dbName = `race_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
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

		async function newUser(prefix: string) {
			const id = `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
			await db.insert(schema.user).values({
				id,
				email: `${id}@ejemplo.test`,
				name: id,
				role: prefix === "plataforma" ? "admin" : "reader",
				emailVerified: true,
			});
			return id;
		}

		/** Espera a que haya una consulta esperando un bloqueo que case con el patrón. */
		async function waitForLockWaiter(pattern: string) {
			for (let i = 0; i < 200; i++) {
				const rows = await client`
					SELECT count(*)::int AS n FROM pg_stat_activity
					WHERE wait_event_type = 'Lock' AND query ILIKE ${pattern}`;
				if (Number(rows[0]?.n ?? 0) > 0) return;
				await sleep(25);
			}
			throw new Error(`Ninguna consulta esperó un bloqueo: ${pattern}`);
		}

		/** Bloquea la fila de una comunidad hasta que la prueba la suelte. */
		async function holdCommunity(communityId: string) {
			let release: () => void = () => {};
			let locked: () => void = () => {};
			const gate = new Promise<void>((resolve) => {
				release = resolve;
			});
			const held = new Promise<void>((resolve) => {
				locked = resolve;
			});
			const done = client.begin(async (tx) => {
				await tx`SELECT id FROM communities WHERE id = ${communityId} FOR UPDATE`;
				locked();
				await gate;
			});
			await held;
			return { release: () => release(), done };
		}

		/** Cuenta cuántas consultas esperan un bloqueo sobre `activity_events`. */
		async function waitingOnEvents() {
			const rows = await client`
				SELECT count(*)::int AS n FROM pg_stat_activity
				WHERE wait_event_type = 'Lock' AND query ILIKE '%activity_events%'`;
			return Number(rows[0]?.n ?? 0);
		}

		/**
		 * Ejecuta `publish` y, con él parado justo antes de confirmar (el
		 * `INSERT` del evento espera a un bloqueo de tabla que sostiene el
		 * test), lanza el bloqueo de la cuenta. Después suelta el bloqueo.
		 */
		async function raceBlockWith(
			publish: () => Promise<unknown>,
			adminId: string,
			actorId: string,
		) {
			let release: () => void = () => {};
			let locked: () => void = () => {};
			const gate = new Promise<void>((resolve) => {
				release = resolve;
			});
			const held = new Promise<void>((resolve) => {
				locked = resolve;
			});
			const holder = client.begin(async (tx) => {
				await tx`LOCK TABLE activity_events IN SHARE ROW EXCLUSIVE MODE`;
				locked();
				await gate;
			});
			await held;

			const publishing = publish().catch((error: unknown) => error);
			for (let i = 0; i < 100 && (await waitingOnEvents()) === 0; i++) {
				await sleep(50);
			}
			expect(await waitingOnEvents()).toBe(1);

			const blocking = setUserBlocked(
				db,
				adminId,
				true,
				"prueba",
				actorId,
			).catch((error: unknown) => error);
			// Sin arreglo el bloqueo termina enseguida; con él espera a la
			// publicación. En los dos casos, 600 ms bastan para saber cuál es.
			await Promise.race([blocking, sleep(600)]);
			release();
			await holder;
			await Promise.all([publishing, blocking]);
		}

		test("aprobar una solicitud mientras se bloquea a quien la pidió", async () => {
			const creator = await newUser("ana");
			const reviewer = await newUser("plataforma");
			const { id } = await createCommunityRequest(db, {
				title: "Comunidad carrera A",
				description: "Descripción",
				visibility: "private",
				createdBy: creator,
			});

			await raceBlockWith(
				() => approveCommunity(db, id, reviewer),
				creator,
				reviewer,
			);

			const orphans = await listPublishedCommunitiesWithoutActiveAdmin(db);
			expect(orphans.map((row) => row.id)).not.toContain(id);
			expect((await getCommunityById(db, id))?.status).not.toBe("published");
		}, 30_000);

		test("publicar un borrador mientras se bloquea a su administrador", async () => {
			const creator = await newUser("bea");
			const reviewer = await newUser("plataforma");
			const { id } = await createCommunityRequest(db, {
				title: "Comunidad carrera B",
				description: "Descripción",
				visibility: "private",
				createdBy: creator,
			});
			await approveCommunity(db, id, reviewer);
			await setCommunityStatus(db, id, "draft", reviewer);

			await raceBlockWith(
				() => setCommunityStatus(db, id, "published", reviewer),
				creator,
				reviewer,
			);

			const orphans = await listPublishedCommunitiesWithoutActiveAdmin(db);
			expect(orphans.map((row) => row.id)).not.toContain(id);
			expect((await getCommunityById(db, id))?.status).not.toBe("published");
		}, 30_000);

		test("un alta de administrador durante el bloqueo no asigna el rol", async () => {
			const destinationAdmin = await newUser("fany");
			const target = await newUser("gus");
			const reviewer = await newUser("plataforma");

			const destination = await createCommunityRequest(db, {
				title: "Comunidad destino",
				description: "Descripción",
				visibility: "private",
				createdBy: destinationAdmin,
			});
			await approveCommunity(db, destination.id, reviewer);
			// Otra comunidad publicada que administra `target`: el bloqueo se para ahí.
			const managed = await createCommunityRequest(db, {
				title: "Comunidad gestionada",
				description: "Descripción",
				visibility: "private",
				createdBy: target,
			});
			await approveCommunity(db, managed.id, reviewer);

			const holder = await holdCommunity(managed.id);
			const blocking = setUserBlocked(
				db,
				target,
				true,
				"prueba",
				reviewer,
			).catch((error: unknown) => error);
			await waitForLockWaiter("%communities%");
			// El bloqueo todavía no se ha confirmado: la comprobación de cuenta
			// activa no puede quedar obsoleta.
			const assignment = addCommunityMember(
				db,
				destination.id,
				target,
				"admin",
				reviewer,
			).then(
				() => null,
				(error: unknown) => error,
			);
			holder.release();
			await holder.done;
			await blocking;

			expect(await assignment).toMatchObject({ name: "CommunityError", status: 409 });
			expect(
				await getCommunityMembership(db, destination.id, target),
			).toBeNull();
		}, 60_000);

		test("un ascenso a administrador durante el bloqueo tampoco asigna el rol", async () => {
			const destinationAdmin = await newUser("iris");
			const target = await newUser("juan");
			const reviewer = await newUser("plataforma");

			const destination = await createCommunityRequest(db, {
				title: "Comunidad destino",
				description: "Descripción",
				visibility: "private",
				createdBy: destinationAdmin,
			});
			await approveCommunity(db, destination.id, reviewer);
			await addCommunityMember(
				db,
				destination.id,
				target,
				"member",
				reviewer,
			);
			const managed = await createCommunityRequest(db, {
				title: "Comunidad gestionada",
				description: "Descripción",
				visibility: "private",
				createdBy: target,
			});
			await approveCommunity(db, managed.id, reviewer);

			const holder = await holdCommunity(managed.id);
			const blocking = setUserBlocked(
				db,
				target,
				true,
				"prueba",
				reviewer,
			).catch((error: unknown) => error);
			await waitForLockWaiter("%communities%");
			const promotion = setCommunityMemberRole(
				db,
				destination.id,
				target,
				"admin",
				reviewer,
			).then(
				() => null,
				(error: unknown) => error,
			);
			holder.release();
			await holder.done;
			await blocking;

			expect(await promotion).toMatchObject({ name: "CommunityError", status: 409 });
			expect(
				(await getCommunityMembership(db, destination.id, target))?.role,
			).toBe("member");
		}, 60_000);
	},
);
