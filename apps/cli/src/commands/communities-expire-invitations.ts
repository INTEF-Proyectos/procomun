import type { DrizzleDB } from "@procomun/db/repository";
import { expireCommunityInvitations } from "@procomun/db/repository";

/**
 * Caduca las invitaciones a comunidades pendientes cuyo plazo de 14 días ha
 * vencido (#493, F3, R-3): pasan a `expired` y pierden el correo y el hash
 * del token. La API ya las caduca al leerlas o usarlas; esto borra también
 * los correos de las que nadie vuelve a mirar. Pensado para un cron diario,
 * junto a la purga de #577. Solo imprime el recuento, nunca correos.
 */
export async function runCommunitiesExpireInvitations(
	db: DrizzleDB,
	log: Pick<typeof console, "log"> = console,
) {
	const expired = await expireCommunityInvitations(db);
	log.log(JSON.stringify({ expired }, null, 2));
}

export async function communitiesExpireInvitations(args: string[]) {
	if (args.length > 0) {
		throw new Error("Uso: communities:expire-invitations");
	}
	const { getDb, waitForDb } = await import("../../../api/src/db.ts");
	await waitForDb();
	await runCommunitiesExpireInvitations(getDb().db);
}
