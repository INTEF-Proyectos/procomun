import { parseArgs } from "node:util";
import { describeDbError } from "@procomun/db/db-errors";
import type { DrizzleDB } from "@procomun/db/repository";
import { createUserWithCredentials } from "@procomun/db/repository";
import { hashPassword } from "better-auth/crypto";

const VALID_ROLES = ["admin", "curator", "editor", "author", "reader"];

export async function userCreate(args: string[]) {
	const { values } = parseArgs({
		args,
		options: {
			email: { type: "string" },
			name: { type: "string" },
			password: { type: "string" },
			role: { type: "string", default: "author" },
		},
		strict: true,
	});

	if (!values.email || !values.name || !values.password) {
		console.error(
			"Uso: user:create --email <email> --name <nombre> --role <rol> --password <contraseña>",
		);
		console.error(`Roles válidos: ${VALID_ROLES.join(", ")}`);
		process.exit(1);
	}

	const role = values.role ?? "author";
	if (!VALID_ROLES.includes(role)) {
		console.error(
			`Rol inválido: ${role}. Roles válidos: ${VALID_ROLES.join(", ")}`,
		);
		process.exit(1);
	}

	// Same database as the API: PostgreSQL with DATABASE_URL, PGlite without it.
	const { getDb, waitForDb } = await import("../../../api/src/db.ts");
	await waitForDb();
	const passwordHash = await hashPassword(values.password);
	const { email, name } = values;

	try {
		// Both inserts or none: a user without credentials could not log in.
		const created = await getDb().db.transaction((tx) =>
			createUserWithCredentials(tx as unknown as DrizzleDB, {
				email,
				name,
				role,
				passwordHash,
			}),
		);
		console.log(`Usuario creado:`);
		console.log(`  ID:    ${created?.id}`);
		console.log(`  Email: ${created?.email}`);
		console.log(`  Nombre: ${created?.name}`);
		console.log(`  Rol:   ${created?.role}`);
	} catch (err) {
		if (describeDbError(err)?.code === "duplicate_email") {
			console.error(`Error: ya existe un usuario con email ${email}`);
			process.exit(1);
		}
		throw err;
	}
}
