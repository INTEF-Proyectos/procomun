import type { DrizzleDB } from "@procomun/db/repository";
import { listPublishedCommunitiesWithoutActiveAdmin } from "@procomun/db/repository";

/**
 * Diagnóstico de la invariante de las comunidades (#493, ADR-0050): toda
 * comunidad publicada tiene al menos un administrador con la cuenta activa.
 * El servicio la mantiene en transacción; esto detecta lo que se haya escrito
 * directamente en la base. Falla (código 1) si encuentra alguna, para poder
 * usarlo en un cron o en una comprobación del despliegue. Solo IDs y títulos:
 * nunca nombres ni correos.
 */
export async function runCommunitiesCheck(
	db: DrizzleDB,
	log: Pick<typeof console, "log"> = console,
) {
	const withoutActiveAdmin =
		await listPublishedCommunitiesWithoutActiveAdmin(db);
	log.log(JSON.stringify({ withoutActiveAdmin }, null, 2));
	if (withoutActiveAdmin.length > 0) {
		const count = withoutActiveAdmin.length;
		throw new Error(
			`${count} comunidad${count === 1 ? "" : "es"} publicada${count === 1 ? "" : "s"} sin administrador activo`,
		);
	}
}

export async function communitiesCheck(args: string[]) {
	if (args.length > 0) throw new Error("Uso: communities:check");
	const { getDb, waitForDb } = await import("../../../api/src/db.ts");
	await waitForDb();
	await runCommunitiesCheck(getDb().db);
}
