import type { DrizzleDB } from "@procomun/db/repository";
import { user } from "@procomun/db/schema";
import { asc } from "drizzle-orm";

export async function runUserList(
	db: DrizzleDB,
	log: Pick<typeof console, "log"> = console,
) {
	const users = await db
		.select({
			email: user.email,
			name: user.name,
			role: user.role,
			isActive: user.isActive,
		})
		.from(user)
		.orderBy(asc(user.email));
	if (users.length === 0) {
		log.log("No hay usuarios registrados.");
		return;
	}

	log.log(`${users.length} usuario(s):\n`);
	for (const u of users) {
		const active = u.isActive ? "activo" : "inactivo";
		log.log(`  ${u.email} — ${u.name} [${u.role}] (${active})`);
	}
}

/** Same database as the API: PostgreSQL with DATABASE_URL, PGlite without it. */
export async function userList() {
	const { getDb, waitForDb } = await import("../../../api/src/db.ts");
	await waitForDb();
	await runUserList(getDb().db);
}
