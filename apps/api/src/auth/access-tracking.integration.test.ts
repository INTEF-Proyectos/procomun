import { beforeAll, describe, expect, test } from "bun:test";
import * as repo from "@procomun/db/repository";
import { user } from "@procomun/db/schema";
import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { getDb, waitForDb } from "../db.ts";
import { auth } from "./config.ts";

/*
 * Último acceso autenticado (#717): se guarda en `user.last_login_at`, su
 * propio campo, al crear la sesión. No se toca en cada petición.
 */
const PASSWORD = "Acceso-2026!";
const ORIGIN = "http://localhost:4321";

function signIn(email: string) {
	return auth.handler(
		new Request(`${ORIGIN}/api/auth/sign-in/email`, {
			method: "POST",
			headers: { "content-type": "application/json", origin: ORIGIN },
			body: JSON.stringify({ email, password: PASSWORD }),
		}),
	);
}

describe("último acceso autenticado", () => {
	beforeAll(async () => {
		await waitForDb();
	});

	test("el inicio de sesión guarda la fecha en last_login_at", async () => {
		const email = `acceso-${crypto.randomUUID()}@example.test`;
		const created = await repo.createUserWithCredentials(getDb().db, {
			email,
			name: "Usuaria de acceso",
			role: "author",
			passwordHash: await hashPassword(PASSWORD),
		});
		if (!created) throw new Error("no se pudo crear la cuenta");

		const [before] = await getDb()
			.db.select({ lastLoginAt: user.lastLoginAt })
			.from(user)
			.where(eq(user.id, created.id));
		expect(before?.lastLoginAt).toBeNull();

		const started = Date.now();
		const login = await signIn(email);
		expect(login.status).toBe(200);

		const [after] = await getDb()
			.db.select({ lastLoginAt: user.lastLoginAt })
			.from(user)
			.where(eq(user.id, created.id));
		expect(after?.lastLoginAt).toBeInstanceOf(Date);
		expect(after?.lastLoginAt?.getTime()).toBeGreaterThanOrEqual(started);
	});
});
