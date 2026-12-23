import { expect, mock, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import * as schema from "@procomun/db/schema";
import { createTables } from "@procomun/db/setup";
import { drizzle } from "drizzle-orm/pglite";
import { runUserList } from "./user-list.ts";

test("user:list distingue una base sin cuentas y las cuentas activas e inactivas", async () => {
	const pglite = new PGlite();
	try {
		await createTables(pglite);
		const db = drizzle(pglite, { schema }) as never;
		const log = mock((_line: string) => {});
		await runUserList(db, { log });
		expect(log.mock.calls).toEqual([["No hay usuarios registrados."]]);

		log.mockClear();
		await pglite.exec(`INSERT INTO "user" (id,email,name,role,is_active) VALUES
('b','bea@example.test','Bea','author',false),
('a','ana@example.test','Ana','curator',true)`);
		await runUserList(db, { log });
		expect(log.mock.calls).toEqual([
			["2 usuario(s):\n"],
			["  ana@example.test — Ana [curator] (activo)"],
			["  bea@example.test — Bea [author] (inactivo)"],
		]);
	} finally {
		await pglite.close();
	}
}, 30000);
