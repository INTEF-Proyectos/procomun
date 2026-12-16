import { sql } from "drizzle-orm";
import { platformSettings } from "../schema/settings.ts";
import type { DrizzleDB } from "./shared.ts";

/**
 * Clave del bloqueo consultivo de transacción que serializa los guardados de
 * ajustes. Un valor fijo compartido por todos los procesos: los guardados del
 * aviso y de los umbrales no se pisan entre sí.
 */
const SETTINGS_LOCK_KEY = "procomun:platform-settings";

/**
 * Error de validación de un guardado de ajustes: la ruta lo traduce a un 400.
 * Los errores de la base de datos no se envuelven aquí y siguen subiendo.
 */
export class SettingsValidationError extends Error {
	constructor(message: string, cause?: unknown) {
		super(message, { cause });
		this.name = "SettingsValidationError";
	}
}

export async function getAllSettings(
	db: DrizzleDB,
): Promise<Record<string, string>> {
	const rows = await db.select().from(platformSettings);
	const result: Record<string, string> = {};
	for (const row of rows) {
		result[row.key] = row.value;
	}
	return result;
}

/**
 * Escritura de bajo nivel, clave a clave. Para guardar desde la API usa
 * `updateSettings`: es la que agrupa lectura, validación y escritura en una
 * transacción serializada y evita mezclas y actualizaciones perdidas (#724).
 */
export async function upsertSettings(
	db: DrizzleDB,
	entries: { key: string; value: string }[],
): Promise<void> {
	const now = new Date();
	for (const entry of entries) {
		await db
			.insert(platformSettings)
			.values({ key: entry.key, value: entry.value, updatedAt: now })
			.onConflictDoUpdate({
				target: platformSettings.key,
				set: { value: entry.value, updatedAt: now },
			});
	}
}

/**
 * Aplica un conjunto de ajustes de forma atómica: bloquea los guardados de
 * ajustes, relee lo guardado, mezcla lo recibido, lo valida y lo escribe, todo
 * dentro de la misma transacción.
 *
 * - Las lecturas públicas no toman el bloqueo: con las claves escritas en una
 *   sola transacción, MVCC les da el estado anterior entero o el nuevo entero,
 *   nunca una mezcla.
 * - Dos guardados concurrentes se serializan: el segundo valida sobre lo que
 *   dejó el primero, así que dos cambios válidos por separado no pueden
 *   combinarse en uno inválido ni perder escrituras del otro.
 */
export async function updateSettings(
	db: DrizzleDB,
	entries: { key: string; value: string }[],
	validate?: (merged: Record<string, string>) => void,
): Promise<Record<string, string>> {
	return db.transaction(async (tx: DrizzleDB) => {
		await tx.execute(
			sql`select pg_advisory_xact_lock(hashtext(${SETTINGS_LOCK_KEY}))`,
		);
		const merged = await getAllSettings(tx);
		for (const entry of entries) {
			merged[entry.key] = entry.value;
		}
		try {
			validate?.(merged);
		} catch (error) {
			throw new SettingsValidationError(
				error instanceof Error ? error.message : "Configuración no válida",
				error,
			);
		}
		await upsertSettings(tx, entries);
		return getAllSettings(tx);
	});
}
