import { afterAll, beforeAll, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import * as repo from "@procomun/db/repository";
import * as schema from "@procomun/db/schema";
import { createTables } from "@procomun/db/setup";
import { drizzle } from "drizzle-orm/pglite";
import { printHelp } from "../index.ts";
import {
	communitiesExpireInvitations,
	runCommunitiesExpireInvitations,
} from "./communities-expire-invitations.ts";

let pglite: PGlite;
let db: repo.DrizzleDB;
let communityId: string;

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
	const created = await repo.createCommunityRequest(db, {
		title: "Comunidad",
		description: "D",
		visibility: "private",
		createdBy: "ana",
	});
	await repo.approveCommunity(db, created.id, "plataforma");
	communityId = created.id;
}, 60_000);

afterAll(async () => {
	await pglite.close();
});

function capture() {
	const lines: string[] = [];
	return { lines, log: { log: (line: string) => lines.push(line) } };
}

test("communities:expire-invitations cierra las vencidas sin correo ni hash y deja las vigentes (#493, R-3)", async () => {
	const overdue = await repo.createCommunityInvitation(db, {
		communityId,
		email: "vencida@ejemplo.test",
		invitedBy: "ana",
	});
	const current = await repo.createCommunityInvitation(db, {
		communityId,
		email: "vigente@ejemplo.test",
		invitedBy: "ana",
	});
	const { eq } = await import("drizzle-orm");
	await db
		.update(schema.communityInvitations)
		.set({ expiresAt: new Date(Date.now() - 1000) })
		.where(eq(schema.communityInvitations.id, overdue.id));

	const { lines, log } = capture();
	await runCommunitiesExpireInvitations(db, log);
	expect(JSON.parse(lines.join("\n"))).toEqual({ expired: 1 });
	expect(lines.join("\n")).not.toContain("@");

	const rows = await db.select().from(schema.communityInvitations);
	const byId = new Map(rows.map((row) => [row.id, row]));
	expect(byId.get(overdue.id)).toMatchObject({
		status: "expired",
		email: null,
		tokenHash: null,
	});
	expect(byId.get(current.id)?.status).toBe("pending");

	const again = capture();
	await runCommunitiesExpireInvitations(db, again.log);
	expect(JSON.parse(again.lines.join("\n"))).toEqual({ expired: 0 });
});

test("communities:expire-invitations no admite argumentos y sale en la ayuda", async () => {
	await expect(communitiesExpireInvitations(["--all"])).rejects.toThrow(
		"Uso: communities:expire-invitations",
	);
	const { lines, log } = capture();
	printHelp(log);
	expect(lines.join("\n")).toContain("communities:expire-invitations");
});
