import { expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { userList } from "./user-list.ts";

test("user:list distingue un directorio vacío y las cuentas activas e inactivas", async () => {
	const previous = process.env.PGLITE_DIR;
	const dir = await mkdtemp(join(tmpdir(), "user-list-"));
	const log = spyOn(console, "log").mockImplementation(() => {});
	try {
		process.env.PGLITE_DIR = dir;
		await userList();
		expect(log).toHaveBeenCalledWith("No hay usuarios registrados.");
		log.mockClear();
		const db = new PGlite(dir);
		try {
			await db.exec(`INSERT INTO "user" (id,email,name,role,is_active) VALUES
('a','ana@example.test','Ana','curator',true),
('b','bea@example.test','Bea','author',false)`);
		} finally {
			await db.close();
		}
		await userList();
		expect(log).toHaveBeenCalledTimes(3);
		expect(log).toHaveBeenCalledWith(expect.stringContaining("2 usuario(s)"));
		expect(log).toHaveBeenCalledWith(
			expect.stringContaining("ana@example.test — Ana [curator] (activo)"),
		);
		expect(log).toHaveBeenCalledWith(
			expect.stringContaining("bea@example.test — Bea [author] (inactivo)"),
		);
	} finally {
		log.mockRestore();
		if (previous === undefined) delete process.env.PGLITE_DIR;
		else process.env.PGLITE_DIR = previous;
		await rm(dir, { recursive: true, force: true });
	}
}, 30000);
