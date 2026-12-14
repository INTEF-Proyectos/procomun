/**
 * Carreras del importador de comunidades (#495, revisión de #693): publicar
 * mientras se bloquea al único administrador y aplicar una resolución mientras
 * se revoca. PGlite serializa las transacciones en una sola conexión y no puede
 * reproducirlas: hace falta PostgreSQL real.
 *
 *   docker compose up -d db
 *   TEST_DATABASE_URL=postgres://procomun:procomun@localhost:5432/procomun \
 *     bun test packages/db/src/repository/legacy-communities-race.integration.test.ts
 *
 * Sin TEST_DATABASE_URL se salta. Crea una base propia y la borra al acabar.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres, { type TransactionSql } from "postgres";
import {
	type LegacyCommunityJson,
	mapLegacyCommunity,
} from "../legacy-import/community.ts";
import { ensureLegacyImportSystemUser } from "../legacy-import/system-user.ts";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import { listPublishedCommunitiesWithoutActiveAdmin } from "./community-members.ts";
import {
	importLegacyCommunity,
	registerCommunityLegacyResolution,
	revokeCommunityLegacyResolution,
} from "./legacy-communities.ts";
import type { DrizzleDB } from "./shared.ts";
import { setUserBlocked } from "./users.ts";

const baseUrl = process.env.TEST_DATABASE_URL;

type Sql = ReturnType<typeof postgres>;
type Tx = TransactionSql;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!baseUrl)(
	"carreras del importador de comunidades (#693)",
	() => {
		const dbName = `legacy_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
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
			await ensureLegacyImportSystemUser(db);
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
				email: `${id.replace(/[^a-zA-Z0-9]/g, "")}@ejemplo.test`,
				name: id,
				role,
				emailVerified: true,
			});
			return id;
		}

		function mapped(overrides: Partial<LegacyCommunityJson> = {}) {
			const result = mapLegacyCommunity({
				id: 900,
				label: "Comunidad sintética",
				type: "community",
				published: 1,
				description: "<p>Descripción</p>",
				idElasticSearch: "EsSintetico900",
				miembros: "-",
				admins: "-",
				odes: "-",
				posts: "-",
				urlDrupal: ["/comunidades/900"],
				metadata: { labelsStr: [] },
				...overrides,
			});
			if (!result.mapped) throw new Error(result.blockingErrors.join("; "));
			return result.mapped;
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

		async function getCommunity(id: string) {
			const [row] = await db
				.select()
				.from(schema.communities)
				.where(eq(schema.communities.id, id));
			return row;
		}

		async function memberRows(communityId: string) {
			return db
				.select({
					userId: schema.communityMembers.userId,
					role: schema.communityMembers.role,
				})
				.from(schema.communityMembers)
				.where(eq(schema.communityMembers.communityId, communityId));
		}

		test("publicar no deja la comunidad sin administrador activo si se bloquea a la vez", async () => {
			const uid = "10";
			const account = `legacy-procomun:user:${uid}`;
			const email = `${account.replace(/[^a-zA-Z0-9]/g, "")}@ejemplo.test`;
			await newUser(account);
			const community = mapped({ published: 1, admins: { [uid]: email } });

			// Bloquea el INSERT de la membresía: la importación queda a medias,
			// ya dentro de su transacción.
			const holder = await holdLock(
				(tx) => tx`LOCK TABLE community_members IN SHARE ROW EXCLUSIVE MODE`,
			);
			const importing = importLegacyCommunity(db, community, {
				dryRun: false,
			}).catch((error: unknown) => error);
			await waitForLockWaiter("%community_members%");

			const blocking = setUserBlocked(
				db,
				account,
				true,
				"prueba",
				platform,
			).catch((error: unknown) => error);
			// Sin el arreglo, el bloqueo termina enseguida; con él espera a la
			// importación. En los dos casos, 600 ms bastan para saber cuál es.
			await Promise.race([blocking, sleep(600)]);
			holder.release();
			await holder.done;
			const [imported, blocked] = await Promise.all([importing, blocking]);
			expect(blocked).toBeUndefined();
			expect(imported).not.toBeInstanceOf(Error);

			const id = (imported as { communityId: string | null }).communityId;
			expect(id).toEqual(expect.any(String));
			expect((await getCommunity(id as string))?.status).not.toBe("published");
			const orphans = await listPublishedCommunitiesWithoutActiveAdmin(db);
			expect(orphans.map((row) => row.id)).not.toContain(id);
		}, 60_000);

		test("una resolución revocada antes de escribir la relación no asigna el rol", async () => {
			const uid = "70";
			const account = `legacy-procomun:user:${uid}`;
			await newUser(account);
			const other = await newUser(
				`cuenta-b-${crypto.randomUUID().slice(0, 8)}`,
			);
			const [otherRow] = await db
				.select({ email: schema.user.email })
				.from(schema.user)
				.where(eq(schema.user.id, other));
			const community = mapped({
				id: 901,
				idElasticSearch: "EsSintetico901",
				published: 1,
				admins: { [uid]: otherRow?.email ?? "" },
			});
			const first = await importLegacyCommunity(db, community, {
				dryRun: false,
			});
			expect(first.pending[0]?.reason).toBe("identity_conflict");
			const id = first.communityId as string;
			const resolution = await registerCommunityLegacyResolution(db, {
				communityId: id,
				kind: "admin",
				legacyId: account,
				userId: account,
				resolvedBy: platform,
			});

			// Bloquea la fila de la comunidad: la importación se queda esperando
			// dentro de su transacción, después de cargar la resolución vigente.
			const holder = await holdLock(
				(tx) => tx`SELECT id FROM communities WHERE id = ${id} FOR UPDATE`,
			);
			const importing = importLegacyCommunity(db, community, {
				dryRun: false,
			}).catch((error: unknown) => error);
			await waitForLockWaiter('%from "communities"%');

			await revokeCommunityLegacyResolution(db, {
				resolutionId: resolution.id,
				revokedBy: platform,
			});
			holder.release();
			await holder.done;
			const result = await importing;
			expect(result).not.toBeInstanceOf(Error);

			const imported = result as Awaited<
				ReturnType<typeof importLegacyCommunity>
			>;
			expect(imported.pending.map((item) => item.reason)).toContain(
				"identity_conflict",
			);
			expect(imported.appliedByResolution).toEqual([]);
			expect(await memberRows(id)).toEqual([]);
			const [relation] = await db
				.select()
				.from(schema.communityLegacyRelations)
				.where(eq(schema.communityLegacyRelations.communityId, id));
			expect(relation).toMatchObject({
				status: "pending",
				reason: "identity_conflict",
			});
		}, 60_000);

		test("una baja confirmada antes de escribir no crea la membresía ni la marca aplicada (#738)", async () => {
			const uid = "80";
			const account = `legacy-procomun:user:${uid}`;
			const email = `${account.replace(/[^a-zA-Z0-9]/g, "")}@ejemplo.test`;
			await newUser(account);
			const community = mapped({
				id: 902,
				idElasticSearch: "EsSintetico902",
				published: 1,
				admins: { [uid]: email },
			});

			// Retén el bloqueo asesor: la importación ya ha cargado la cuenta
			// activa y se queda esperando al empezar su transacción.
			const holder = await holdLock(
				(tx) =>
					tx`SELECT pg_advisory_xact_lock(hashtext('procomun:community-admin-guard'))`,
			);
			const importing = importLegacyCommunity(db, community, {
				dryRun: false,
			}).catch((error: unknown) => error);
			await waitForLockWaiter("%community-admin-guard%");

			// La baja se confirma antes de que la importación adquiera el bloqueo.
			await client`UPDATE "user" SET is_active = false WHERE id = ${account}`;
			holder.release();
			await holder.done;
			const result = await importing;
			expect(result).not.toBeInstanceOf(Error);
			const imported = result as Awaited<
				ReturnType<typeof importLegacyCommunity>
			>;
			const id = imported.communityId as string;
			expect((await getCommunity(id))?.status).toBe("draft");
			expect(await memberRows(id)).toEqual([]);
			expect(imported.relations.admin.applied).toBe(0);
			expect(imported.pending).toContainEqual(
				expect.objectContaining({ kind: "admin", reason: "inactive_user" }),
			);
			const relations = await db
				.select()
				.from(schema.communityLegacyRelations)
				.where(eq(schema.communityLegacyRelations.communityId, id));
			expect(relations).toHaveLength(1);
			expect(relations[0]).toMatchObject({
				status: "pending",
				reason: "inactive_user",
			});
		}, 60_000);

		test("con dos administradores, la baja de uno no le da membresía y el otro mantiene la comunidad publicada (#738)", async () => {
			const accountA = "legacy-procomun:user:81";
			const accountB = "legacy-procomun:user:82";
			const emailA = "legacy81@ejemplo.test";
			const emailB = "legacy82@ejemplo.test";
			await newUser(accountA);
			await newUser(accountB);
			const community = mapped({
				id: 903,
				idElasticSearch: "EsSintetico903",
				published: 1,
				admins: { "81": emailA, "82": emailB },
			});

			const holder = await holdLock(
				(tx) =>
					tx`SELECT pg_advisory_xact_lock(hashtext('procomun:community-admin-guard'))`,
			);
			const importing = importLegacyCommunity(db, community, {
				dryRun: false,
			}).catch((error: unknown) => error);
			await waitForLockWaiter("%community-admin-guard%");
			await client`UPDATE "user" SET is_active = false WHERE id = ${accountA}`;
			holder.release();
			await holder.done;
			const result = await importing;
			expect(result).not.toBeInstanceOf(Error);
			const imported = result as Awaited<
				ReturnType<typeof importLegacyCommunity>
			>;
			const id = imported.communityId as string;
			expect((await getCommunity(id))?.status).toBe("published");
			expect(await memberRows(id)).toEqual([
				{ userId: accountB, role: "admin" },
			]);
			expect(imported.pending.map((item) => item.reason)).toContain(
				"inactive_user",
			);
		}, 60_000);

		test("una relación pendiente por baja se reintenta en una importación posterior (#738)", async () => {
			const uid = "83";
			const account = `legacy-procomun:user:${uid}`;
			const email = `${account.replace(/[^a-zA-Z0-9]/g, "")}@ejemplo.test`;
			await newUser(account);
			const community = mapped({
				id: 904,
				idElasticSearch: "EsSintetico904",
				published: 1,
				admins: { [uid]: email },
			});

			const holder = await holdLock(
				(tx) =>
					tx`SELECT pg_advisory_xact_lock(hashtext('procomun:community-admin-guard'))`,
			);
			const first = importLegacyCommunity(db, community, {
				dryRun: false,
			}).catch((error: unknown) => error);
			await waitForLockWaiter("%community-admin-guard%");
			await client`UPDATE "user" SET is_active = false WHERE id = ${account}`;
			holder.release();
			await holder.done;
			const firstResult = await first;
			expect(firstResult).not.toBeInstanceOf(Error);
			const id = (firstResult as { communityId: string | null })
				.communityId as string;

			// Otra pasada con la cuenta todavía inactiva no duplica ni aplica.
			const second = await importLegacyCommunity(db, community, {
				dryRun: false,
			});
			expect(second.pending.map((item) => item.reason)).toContain(
				"inactive_user",
			);
			expect(await memberRows(id)).toEqual([]);

			// Reactivada la cuenta, la relación pendiente se aplica.
			await client`UPDATE "user" SET is_active = true WHERE id = ${account}`;
			const third = await importLegacyCommunity(db, community, {
				dryRun: false,
			});
			expect(third.relations.admin).toMatchObject({ applied: 1, pending: 0 });
			expect(await memberRows(id)).toEqual([
				{ userId: account, role: "admin" },
			]);
			expect((await getCommunity(id))?.status).toBe("draft");
		}, 60_000);

		test("dos importaciones simultáneas de la misma comunidad no chocan (#738)", async () => {
			const uid = "84";
			const account = `legacy-procomun:user:${uid}`;
			const email = `${account.replace(/[^a-zA-Z0-9]/g, "")}@ejemplo.test`;
			await newUser(account);
			const community = mapped({
				id: 905,
				idElasticSearch: "EsSintetico905",
				published: 1,
				admins: { [uid]: email },
			});

			const [first, second] = await Promise.all([
				importLegacyCommunity(db, community, { dryRun: false }),
				importLegacyCommunity(db, community, { dryRun: false }),
			]);
			expect([first.outcome, second.outcome].sort()).toEqual([
				"created",
				"unchanged",
			]);

			const rows = await db
				.select()
				.from(schema.communities)
				.where(eq(schema.communities.externalId, community.externalId));
			expect(rows).toHaveLength(1);
			expect(await memberRows(rows[0]?.id as string)).toEqual([
				{ userId: account, role: "admin" },
			]);
			const relations = await db
				.select()
				.from(schema.communityLegacyRelations)
				.where(
					eq(
						schema.communityLegacyRelations.communityId,
						rows[0]?.id as string,
					),
				);
			expect(relations).toHaveLength(1);
			expect(relations[0]).toMatchObject({ status: "applied" });
		}, 60_000);
	},
);
