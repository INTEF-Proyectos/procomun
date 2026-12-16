import type { DrizzleDB } from "@procomun/db/repository";
import { expireCommunityInvitations } from "@procomun/db/repository";

/** Cada cuánto se repite el barrido cuando corre en bucle: 24 horas. */
export const INVITATION_SWEEP_INTERVAL_MS = 86_400_000;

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

/**
 * El barrido programado de los dos arranques (#716, R-3): la imagen
 * (`docker-entrypoint.sh`) y el entorno de pruebas (`reset-on-update.sh`)
 * ejecutan el mismo comando con `--loop`, así que la cadencia vive aquí y no
 * duplicada en cada script. Barre al arrancar y cada 24 h; un fallo se
 * registra y no corta el bucle.
 */
export async function runCommunitiesExpireInvitationsLoop(
	db: DrizzleDB,
	options: {
		log?: Pick<typeof console, "log" | "error">;
		intervalMs?: number;
		sleep?: (ms: number) => Promise<void>;
		signal?: AbortSignal;
	} = {},
) {
	const log = options.log ?? console;
	const intervalMs = options.intervalMs ?? INVITATION_SWEEP_INTERVAL_MS;
	const sleep =
		options.sleep ??
		((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
	while (!options.signal?.aborted) {
		try {
			await runCommunitiesExpireInvitations(db, log);
		} catch (error) {
			log.error("Error al caducar invitaciones", error);
		}
		if (options.signal?.aborted) break;
		await sleep(intervalMs);
	}
}

export async function communitiesExpireInvitations(args: string[]) {
	const unknown = args.filter((arg) => arg !== "--loop");
	if (unknown.length > 0) {
		throw new Error("Uso: communities:expire-invitations [--loop]");
	}
	const { getDb, waitForDb } = await import("../../../api/src/db.ts");
	await waitForDb();
	const { db } = getDb();
	if (args.includes("--loop")) {
		await runCommunitiesExpireInvitationsLoop(db);
	} else {
		await runCommunitiesExpireInvitations(db);
	}
}
