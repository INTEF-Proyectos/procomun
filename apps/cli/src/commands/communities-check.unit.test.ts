import { afterAll, beforeAll, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import * as repo from "@procomun/db/repository";
import * as schema from "@procomun/db/schema";
import { createTables } from "@procomun/db/setup";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { communitiesCheck, runCommunitiesCheck } from "./communities-check.ts";

let pglite: PGlite;
let db: repo.DrizzleDB;

beforeAll(async () => {
	pglite = new PGlite();
	await createTables(pglite);
	db = drizzle(pglite, { schema }) as unknown as repo.DrizzleDB;
	for (const id of ["ana", "plataforma"]) {
		await db.insert(schema.user).values({
			id,
			email: `${id}@ejemplo.test`,
			name: id,
			role: id === "plataforma" ? "admin" : "reader",
			emailVerified: true,
		});
	}
}, 60_000);

afterAll(async () => {
	await pglite.close();
});

function capture() {
	const lines: string[] = [];
	return { lines, log: { log: (line: string) => lines.push(line) } };
}

test("communities:check sale bien si toda publicada tiene administrador activo (#493)", async () => {
	const { id } = await repo.createCommunityRequest(db, {
		title: "Con administración",
		description: "D",
		visibility: "public",
		createdBy: "ana",
	});
	await repo.approveCommunity(db, id, "plataforma");
	const { lines, log } = capture();
	await runCommunitiesCheck(db, log);
	expect(JSON.parse(lines.join("\n"))).toEqual({ withoutActiveAdmin: [] });
});

test("communities:check falla y lista las publicadas sin administrador activo, sin datos personales", async () => {
	const [community] = await db
		.select({ id: schema.communities.id, slug: schema.communities.slug })
		.from(schema.communities);
	// Escritura directa que se salta el servicio: es lo que vigila.
	await db
		.update(schema.user)
		.set({ isActive: false })
		.where(eq(schema.user.id, "ana"));
	const { lines, log } = capture();
	await expect(runCommunitiesCheck(db, log)).rejects.toThrow(
		/1 comunidad publicada sin administrador activo/,
	);
	const report = JSON.parse(lines.join("\n"));
	expect(report.withoutActiveAdmin).toEqual([
		{ id: community?.id, slug: community?.slug, title: "Con administración" },
	]);
	expect(lines.join("\n")).not.toContain("@");
});

test("communities:check detecta a la administradora bloqueada aunque is_active siga en true (#715)", async () => {
	const [community] = await db
		.select({ id: schema.communities.id, slug: schema.communities.slug })
		.from(schema.communities);
	// Escritura directa con los flags incoherentes que puede dejar el alta
	// administrativa de Better Auth: bloqueada, pero aún con is_active.
	await db
		.update(schema.user)
		.set({ isActive: true, banned: true })
		.where(eq(schema.user.id, "ana"));
	const { lines, log } = capture();
	await expect(runCommunitiesCheck(db, log)).rejects.toThrow(
		/1 comunidad publicada sin administrador activo/,
	);
	const report = JSON.parse(lines.join("\n"));
	expect(report.withoutActiveAdmin).toEqual([
		{ id: community?.id, slug: community?.slug, title: "Con administración" },
	]);
});

test("communities:check no admite argumentos", async () => {
	await expect(communitiesCheck(["--fix"])).rejects.toThrow(
		"Uso: communities:check",
	);
});
