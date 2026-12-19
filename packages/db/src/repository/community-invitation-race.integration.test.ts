/**
 * Carrera entre aceptar una invitación y bloquear a la cuenta invitada
 * (#493, revisión de #691, R-6). PGlite serializa las transacciones en una sola
 * conexión y no puede reproducirla: hace falta PostgreSQL real.
 *
 *   docker run -d --rm -p 55432:5432 -e POSTGRES_PASSWORD=pg postgres:17-alpine
 *   TEST_DATABASE_URL=postgres://postgres:pg@localhost:55432/postgres \
 *     bun test packages/db/src/repository/community-invitation-race.integration.test.ts
 *
 * Sin TEST_DATABASE_URL se salta. Crea una base propia y la borra al acabar.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres, { type TransactionSql } from "postgres";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import { approveCommunity, createCommunityRequest } from "./communities.ts";
import {
	createCommunityInvitation,
	respondToCommunityInvitation,
} from "./community-invitations.ts";
import {
	addCommunityMember,
	getCommunityMembership,
} from "./community-members.ts";
import type { DrizzleDB } from "./shared.ts";
import { setUserBlocked } from "./users.ts";

const baseUrl = process.env.TEST_DATABASE_URL;

type Sql = ReturnType<typeof postgres>;
type Tx = TransactionSql;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!baseUrl)(
	"aceptar una invitación mientras se bloquea la cuenta (#493, R-6)",
	() => {
		const dbName = `invite_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
		let admin: Sql;
		let client: Sql;
		let db: DrizzleDB;
		let platform: string;

		beforeAll(async () => {
			admin = postgres(baseUrl as string, { max: 1 });
			await admin.unsafe(`CREATE DATABASE ${dbName}`);
			const url = new URL(baseUrl as string);
			url.pathname = `/${dbName}`;
			client = postgres(url.toString(), { max: 8, onnotice: () => {} });
			await createTables({ exec: (sql) => client.unsafe(sql) });
			db = drizzle(client, { schema }) as unknown as DrizzleDB;
			platform = await newUser("plataforma", "admin");
		}, 60_000);

		afterAll(async () => {
			await client.end();
			await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
			await admin.end();
		});

		async function newUser(id: string, role = "reader") {
			await db.insert(schema.user).values({
				id,
				email: `${id}@ejemplo.test`,
				name: id,
				role,
				emailVerified: true,
			});
			return id;
		}

		/**
		 * Abre una transacción aparte que toma un bloqueo y la deja abierta
		 * hasta `release()`. Devuelve también la promesa que termina al soltar.
		 */
		async function holdLock(take: (tx: Tx) => Promise<unknown>) {
			let release: () => void = () => {};
			let locked: () => void = () => {};
			const gate = new Promise<void>((resolve) => {
				release = resolve;
			});
			const held = new Promise<void>((resolve) => {
				locked = resolve;
			});
			const done = client.begin(async (tx) => {
				await take(tx);
				locked();
				await gate;
			});
			await held;
			return { release: () => release(), done };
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

		async function invitationRow(id: string) {
			const [row] = await db
				.select()
				.from(schema.communityInvitations)
				.where(eq(schema.communityInvitations.id, id));
			return row;
		}

		test("si el bloqueo de la cuenta se confirma primero, la aceptación da 404 y no crea membresía", async () => {
			const owner = await newUser("ana");
			const invited = await newUser("invitada");

			// Comunidad de destino, donde la invitada no es miembro.
			const target = await createCommunityRequest(db, {
				title: "Comunidad destino",
				description: "Descripción",
				visibility: "private",
				createdBy: owner,
			});
			await approveCommunity(db, target.id, platform);

			// Otra comunidad que administra la invitada: el bloqueo se para ahí.
			const managed = await createCommunityRequest(db, {
				title: "Comunidad gestionada",
				description: "Descripción",
				visibility: "private",
				createdBy: invited,
			});
			await approveCommunity(db, managed.id, platform);

			const invitation = await createCommunityInvitation(db, {
				communityId: target.id,
				email: `${invited}@ejemplo.test`,
				invitedBy: owner,
			});

			// Bloquea la fila de la comunidad gestionada: el bloqueo de la
			// cuenta actualiza la fila de la cuenta y se queda esperando aquí,
			// sin confirmar.
			const holder = await holdLock(
				(tx) =>
					tx`SELECT id FROM communities WHERE id = ${managed.id} FOR UPDATE`,
			);
			const blocking = setUserBlocked(
				db,
				invited,
				true,
				"prueba",
				platform,
			).catch((error: unknown) => error);
			await waitForLockWaiter("%communities%");

			// La aceptación arranca con el bloqueo todavía sin confirmar.
			let settled = false;
			const acceptance = respondToCommunityInvitation(
				db,
				invited,
				{ token: invitation.token },
				"accept",
			).then(
				(value) => {
					settled = true;
					return { value };
				},
				(error: unknown) => {
					settled = true;
					return { error };
				},
			);

			// Con el arreglo la aceptación espera al bloqueo asesor del
			// bloqueo de la cuenta; sin él, termina enseguida. Se suelta la
			// comunidad cuando ya no hay duda de cuál de las dos cosas pasa.
			for (let i = 0; i < 400 && !settled; i++) {
				const rows = await client`
					SELECT count(*)::int AS n FROM pg_stat_activity
					WHERE wait_event_type = 'Lock' AND wait_event = 'advisory'`;
				if (Number(rows[0]?.n ?? 0) > 0) break;
				await sleep(25);
			}
			holder.release();
			await holder.done;
			await blocking;
			const outcome = await acceptance;

			expect(outcome).toMatchObject({
				error: { name: "CommunityError", status: 404 },
			});
			expect(await invitationRow(invitation.id)).toMatchObject({
				status: "pending",
				email: `${invited}@ejemplo.test`,
				tokenHash: expect.any(String),
			});
			expect(await getCommunityMembership(db, target.id, invited)).toBeNull();
		}, 60_000);

		test("una cuenta incoherente (banned con isActive) tampoco acepta la invitación (#715)", async () => {
			const owner = await newUser("propietaria-incoherente");
			const invited = await newUser("incoherente");
			// Estado que podía dejar el alta administrativa de Better Auth:
			// bloqueada en `banned` pero todavía `is_active = true` (#715).
			await client`UPDATE "user" SET banned = true WHERE id = ${invited}`;

			const target = await createCommunityRequest(db, {
				title: "Comunidad destino",
				description: "Descripción",
				visibility: "private",
				createdBy: owner,
			});
			await approveCommunity(db, target.id, platform);
			const invitation = await createCommunityInvitation(db, {
				communityId: target.id,
				email: `${invited}@ejemplo.test`,
				invitedBy: owner,
			});

			await expect(
				respondToCommunityInvitation(
					db,
					invited,
					{ token: invitation.token },
					"accept",
				),
			).rejects.toMatchObject({ status: 404 });
			expect(await invitationRow(invitation.id)).toMatchObject({
				status: "pending",
			});
			expect(await getCommunityMembership(db, target.id, invited)).toBeNull();
		}, 60_000);

		test("si la comunidad pasa a privada antes del bloqueo, el miembro no crea la invitación (#747)", async () => {
			const owner = await newUser("duena");
			const member = await newUser("socia");

			const target = await createCommunityRequest(db, {
				title: "Comunidad que se cierra",
				description: "Descripción",
				visibility: "public",
				createdBy: owner,
			});
			await approveCommunity(db, target.id, platform);
			await addCommunityMember(db, target.id, member, "member", owner);

			// Otra transacción sujeta la fila de la comunidad y, aún con ella
			// tomada, la vuelve privada. La invitación no puede colarse entre la
			// comprobación de la ruta y la del repositorio.
			let release: () => void = () => {};
			let locked: () => void = () => {};
			const gate = new Promise<void>((resolve) => {
				release = resolve;
			});
			const held = new Promise<void>((resolve) => {
				locked = resolve;
			});
			const holder = client.begin(async (tx) => {
				await tx`SELECT id FROM communities WHERE id = ${target.id} FOR UPDATE`;
				locked();
				await gate;
				await tx`UPDATE communities SET visibility = 'private' WHERE id = ${target.id}`;
			});
			await held;

			const invitation = createCommunityInvitation(db, {
				communityId: target.id,
				email: "nueva@ejemplo.test",
				invitedBy: member,
			}).then(
				(value) => ({ value }),
				(error: unknown) => ({ error }),
			);
			await waitForLockWaiter("%communities%");
			release();
			await holder;
			const outcome = await invitation;

			// Sin el arreglo la invitación se crea con la visibilidad antigua.
			expect(outcome).toMatchObject({
				error: { name: "CommunityError", status: 403 },
			});
			const invitations = await db
				.select()
				.from(schema.communityInvitations)
				.where(eq(schema.communityInvitations.communityId, target.id));
			expect(invitations).toEqual([]);
			const events = await db
				.select()
				.from(schema.activityEvents)
				.where(
					sql`${schema.activityEvents.type} = 'community_invitation_sent' AND ${schema.activityEvents.metadata}->>'communityId' = ${target.id}`,
				);
			expect(events).toEqual([]);
		}, 60_000);
	},
);
