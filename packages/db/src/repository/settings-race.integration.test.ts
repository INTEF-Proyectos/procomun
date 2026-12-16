/**
 * Carreras del guardado de ajustes y avisos de portada (#724): una lectura
 * pública durante el guardado y dos guardados concurrentes. PGlite serializa
 * las transacciones en una sola conexión y no puede reproducirlas: hace falta
 * PostgreSQL real.
 *
 *   docker compose up -d db
 *   TEST_DATABASE_URL=postgres://procomun:procomun@localhost:5432/procomun \
 *     bun test packages/db/src/repository/settings-race.integration.test.ts
 *
 * Sin TEST_DATABASE_URL se salta. Crea una base propia y la borra al acabar.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { assertAnnouncementConsistency } from "../../../../apps/api/src/announcements.ts";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import { getAllSettings, updateSettings, upsertSettings } from "./settings.ts";
import type { DrizzleDB } from "./shared.ts";

const baseUrl = process.env.TEST_DATABASE_URL;

type Sql = ReturnType<typeof postgres>;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function entries(values: Record<string, string>) {
	return Object.entries(values).map(([key, value]) => ({ key, value }));
}

function announcementOf(settings: Record<string, string>) {
	return {
		enabled: settings.announcement_enabled ?? "",
		title: settings.announcement_title ?? "",
		message: settings.announcement_message ?? "",
		variant: settings.announcement_variant ?? "",
	};
}

describe.skipIf(!baseUrl)(
	"guardado de ajustes y avisos concurrente (#724)",
	() => {
		const dbName = `settings_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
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

		/**
		 * Bloquea la fila del mensaje del aviso hasta que se llame a `release`.
		 * El guardado que la actualice se queda a mitad, que es justo la
		 * ventana donde se mezclaban las claves.
		 */
		async function lockMessageRow() {
			let release: () => void = () => {};
			let locked: () => void = () => {};
			const gate = new Promise<void>((resolve) => {
				release = resolve;
			});
			const held = new Promise<void>((resolve) => {
				locked = resolve;
			});
			const holder = client.begin(async (tx) => {
				await tx`SELECT 1 FROM platform_settings
					WHERE key = 'announcement_message' FOR UPDATE`;
				locked();
				await gate;
			});
			await held;
			return { release, holder };
		}

		/** Espera a que alguna consulta de este test esté esperando un bloqueo. */
		async function waitForLockWait() {
			for (let i = 0; i < 200; i++) {
				const rows = await client`
					SELECT count(*)::int AS n FROM pg_stat_activity
					WHERE datname = current_database()
						AND wait_event_type = 'Lock'
						AND query ILIKE '%platform_settings%'`;
				if (Number(rows[0]?.n ?? 0) > 0) return;
				await sleep(25);
			}
			throw new Error("El guardado no llegó a esperar el bloqueo");
		}

		test("una lectura pública concurrente ve el aviso anterior completo, nunca a medias", async () => {
			const previous = {
				announcement_enabled: "true",
				announcement_title: "Aviso antiguo",
				announcement_message: "Mensaje antiguo",
				announcement_variant: "info",
			};
			const next = {
				announcement_enabled: "true",
				announcement_title: "Aviso nuevo",
				announcement_message: "Mensaje nuevo",
				announcement_variant: "warning",
			};
			await upsertSettings(db, entries(previous));

			const { release, holder } = await lockMessageRow();
			const saving = updateSettings(
				db,
				entries(next),
				assertAnnouncementConsistency,
			);
			try {
				await waitForLockWait();

				// La lectura pública es un único SELECT: debe ver el aviso anterior
				// entero o el nuevo entero, nunca el título nuevo con lo demás viejo.
				const read = announcementOf(await getAllSettings(db));
				expect([previous, next].map(announcementOf)).toContainEqual(read);
			} finally {
				release();
				await holder;
			}
			await saving;
			expect(announcementOf(await getAllSettings(db))).toEqual(
				announcementOf(next),
			);
		}, 30_000);

		test("activar y vaciar el mensaje a la vez no deja el aviso activo e incompleto", async () => {
			await upsertSettings(
				db,
				entries({
					announcement_enabled: "false",
					announcement_title: "Aviso",
					announcement_message: "Mensaje",
					announcement_variant: "info",
				}),
			);

			const { release, holder } = await lockMessageRow();
			const settle = (promise: Promise<unknown>) =>
				promise.then(
					() => "ok" as const,
					(error: unknown) => error,
				);
			let results: Awaited<ReturnType<typeof settle>>[] = [];

			try {
				// Vaciar el mensaje se queda esperando la fila: ya ha leído el estado.
				const clearing = settle(
					updateSettings(
						db,
						entries({ announcement_message: "" }),
						assertAnnouncementConsistency,
					),
				);
				await waitForLockWait();
				// Activar llega después: con el guardado actual lee lo mismo que el
				// anterior y los dos cambios se aceptan por separado.
				const enabling = settle(
					updateSettings(
						db,
						entries({ announcement_enabled: "true" }),
						assertAnnouncementConsistency,
					),
				);
				await sleep(500);
				release();
				await holder;
				results = await Promise.all([clearing, enabling]);
			} finally {
				release();
				await holder.catch(() => {});
			}

			const final = announcementOf(await getAllSettings(db));
			if (final.enabled === "true") {
				expect(final.message.trim()).not.toBe("");
			}
			expect(results.filter((result) => result === "ok")).toHaveLength(1);
		}, 30_000);

		test("una actualización inválida conserva la configuración válida anterior", async () => {
			const valid = {
				announcement_enabled: "true",
				announcement_title: "Aviso válido",
				announcement_message: "Mensaje válido",
				announcement_variant: "warning",
			};
			await upsertSettings(db, entries(valid));

			await expect(
				updateSettings(
					db,
					entries({ announcement_title: "", announcement_message: "" }),
					assertAnnouncementConsistency,
				),
			).rejects.toThrow("Un aviso activo necesita título y mensaje");
			expect(announcementOf(await getAllSettings(db))).toEqual(
				announcementOf(valid),
			);

			// Fallo a mitad de escritura (la clave no cabe en varchar(100)): lo
			// ya escrito tampoco puede quedar guardado.
			await expect(
				updateSettings(
					db,
					[
						{ key: "announcement_title", value: "Cambio parcial" },
						{ key: "x".repeat(101), value: "no cabe" },
					],
					assertAnnouncementConsistency,
				),
			).rejects.toThrow();
			expect(announcementOf(await getAllSettings(db))).toEqual(
				announcementOf(valid),
			);
		}, 30_000);
	},
);
