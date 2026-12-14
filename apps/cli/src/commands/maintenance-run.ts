/**
 * Ejecución diaria del mantenimiento (#664). Pensado para un cron:
 *
 *   bun run cli maintenance:run
 *
 * Con `--dry-run` solo cuenta candidatos: no cambia estados, no borra nada y
 * no envía correos. La baja de cuentas sigue apagada hasta que un
 * administrador la active en el panel.
 */
export function parseMaintenanceRunArgs(args: string[]): { dryRun: boolean } {
	const unknown = args.filter((arg) => arg !== "--dry-run");
	if (unknown.length > 0) {
		throw new Error("Uso: maintenance:run [--dry-run]");
	}
	return { dryRun: args.includes("--dry-run") };
}

export async function maintenanceRun(args: string[]) {
	const { dryRun } = parseMaintenanceRunArgs(args);
	const [
		{ getDb, waitForDb },
		{ getEmailTransport },
		{ runMaintenancePolicy },
	] = await Promise.all([
		import("../../../api/src/db.ts"),
		import("../../../api/src/email/transport.ts"),
		import("../../../api/src/maintenance/service.ts"),
	]);
	await waitForDb();
	const report = await runMaintenancePolicy({
		db: getDb().db,
		email: getEmailTransport(),
		dryRun,
	});
	console.log(JSON.stringify(report, null, 2));
}
