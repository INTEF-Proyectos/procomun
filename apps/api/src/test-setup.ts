/**
 * Preload para tests: fuerza PGlite en memoria para no contaminar
 * la base de datos de desarrollo (local-data/).
 */
process.env.PGLITE_DIR = "memory://";

// Arrancar PGlite desde cero cuesta de 1,3 a 7 s por proceso, y las pruebas
// de mutación lanzan un proceso por mutante: se carga una instantánea del
// esquema (#694, ADR-0054).
import { ensureSchemaSnapshot } from "./test-pglite-snapshot.ts";

process.env.PGLITE_SNAPSHOT ??= await ensureSchemaSnapshot();

import { getDb, waitForDb } from "./db.ts";

await waitForDb();

// Crear usuarios de test que los tests referencian como mock users
const { db } = getDb();
const { user } = await import("@procomun/db/schema");

const testUsers = [
	{ id: "1", email: "test-admin@test.com", name: "Test Admin", role: "admin" },
	{ id: "system", email: "system@test.com", name: "System", role: "admin" },
];

for (const u of testUsers) {
	try {
		await db.insert(user).values({
			id: u.id,
			email: u.email,
			emailVerified: true,
			name: u.name,
			role: u.role,
			isActive: true,
			createdAt: new Date(),
			updatedAt: new Date(),
		});
	} catch {
		// Already exists — ignore
	}
}
