import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import { createElpxProject } from "./elpx-projects.ts";
import {
	publishResourceVersion,
	restoreResourceVersion,
} from "./resource-versions.ts";
import { createResource } from "./resources.ts";
import type { DrizzleDB } from "./shared.ts";
import { listResourceTags, setResourceTagsByLabels } from "./tags.ts";

const url = process.env.TEST_DATABASE_URL;

async function withDatabase(fn: (db: DrizzleDB) => Promise<void>) {
	const admin = postgres(url as string);
	const name = "tags_" + crypto.randomUUID().replaceAll("-", "");
	const target = new URL(url as string);
	target.pathname = "/" + name;
	await admin.unsafe("CREATE DATABASE " + name);
	const client = postgres(target.toString(), { onnotice: () => {} });
	try {
		await createTables({ exec: (sql) => client.unsafe(sql) });
		const db = drizzle(client, { schema }) as unknown as DrizzleDB;
		await db
			.insert(schema.user)
			.values({ id: "a", email: "a@example.test", name: "Ana" });
		await fn(db);
	} finally {
		await client.end();
		await admin.unsafe("DROP DATABASE " + name);
		await admin.end();
	}
}

function newResource(db: DrizzleDB, title: string) {
	return createResource(db, {
		title,
		description: "desc",
		language: "es",
		license: "cc-by",
		resourceType: "documento",
		createdBy: "a",
	});
}

test.skipIf(!url)(
	"dos recursos que comparten etiquetas en orden inverso no se interbloquean (#709)",
	async () => {
		await withDatabase(async (db) => {
			const { id: r1 } = await newResource(db, "Uno");
			const { id: r2 } = await newResource(db, "Dos");
			const { id: seed } = await newResource(db, "Semilla");
			const rounds = 20;
			const labels = Array.from({ length: rounds }, (_, i) => [
				`a${i}`,
				`b${i}`,
			]);
			// Las etiquetas ya existen: solo compiten los recálculos de contadores.
			await setResourceTagsByLabels(db, seed, labels.flat());
			for (const [a, b] of labels) {
				await Promise.all([
					setResourceTagsByLabels(db, r1, [a as string, b as string]),
					setResourceTagsByLabels(db, r2, [b as string, a as string]),
				]);
			}
			const counts = await db
				.select({ label: schema.tags.label, n: schema.tags.usageCount })
				.from(schema.tags);
			const last = labels.at(-1) as string[];
			// Las etiquetas del catálogo sembrado no intervienen.
			const own = counts.filter((row) => /^[ab]\d+$/.test(row.label));
			expect(own).toHaveLength(rounds * 2);
			for (const row of own) {
				expect(row.n).toBe(last.includes(row.label) ? 3 : 1);
			}
		});
	},
	60000,
);

test.skipIf(!url)(
	"crear las mismas etiquetas nuevas desde dos recursos no se interbloquea (#711)",
	async () => {
		await withDatabase(async (db) => {
			const { id: r1 } = await newResource(db, "Uno");
			const { id: r2 } = await newResource(db, "Dos");
			const rounds = 30;
			const pairs = Array.from({ length: rounds }, (_, i) => [
				`n${i}a`,
				`n${i}b`,
			]);
			// Sin sembrar: cada ronda crea las dos etiquetas a la vez desde dos
			// conexiones, en orden inverso. Antes del arreglo, las inserciones
			// cruzadas en el índice único de slug provocaban un interbloqueo.
			for (const [a, b] of pairs) {
				const results = await Promise.allSettled([
					setResourceTagsByLabels(db, r1, [a as string, b as string]),
					setResourceTagsByLabels(db, r2, [b as string, a as string]),
				]);
				const rejected = results.find((r) => r.status === "rejected");
				if (rejected?.status === "rejected") throw rejected.reason;
			}

			const rows = await db
				.select({
					id: schema.tags.id,
					label: schema.tags.label,
					usageCount: schema.tags.usageCount,
				})
				.from(schema.tags);
			const own = rows.filter((row) => /^n\d+[ab]$/.test(row.label));
			// Cada etiqueta se creó una sola vez.
			expect(own).toHaveLength(rounds * 2);
			expect(new Set(own.map((row) => row.label)).size).toBe(rounds * 2);

			const last = pairs.at(-1) as string[];
			for (const row of own) {
				const links = await db
					.select({ n: sql<number>`count(*)::int` })
					.from(schema.resourceTags)
					.where(sql`${schema.resourceTags.tagId} = ${row.id}`);
				const expected = last.includes(row.label) ? 2 : 0;
				expect(Number(links[0]?.n ?? 0)).toBe(expected);
				expect(row.usageCount).toBe(expected);
			}
		});
	},
	120000,
);

test.skipIf(!url)(
	"restaurar y editar etiquetas bloquean primero el recurso (#709)",
	async () => {
		const admin = postgres(url as string);
		const name = "tags_" + crypto.randomUUID().replaceAll("-", "");
		const target = new URL(url as string);
		target.pathname = "/" + name;
		await admin.unsafe("CREATE DATABASE " + name);
		const client = postgres(target.toString(), { onnotice: () => {} });
		try {
			await createTables({ exec: (sql) => client.unsafe(sql) });
			const db = drizzle(client, { schema }) as unknown as DrizzleDB;
			await db
				.insert(schema.user)
				.values({ id: "a", email: "a@example.test", name: "Ana" });
			const { id: resourceId } = await createResource(db, {
				title: "Prueba",
				description: "desc",
				language: "es",
				license: "cc-by",
				resourceType: "documento",
				createdBy: "a",
			});
			const project = await createElpxProject(db, {
				resourceId,
				hash: "a".repeat(64),
				extractPath: "/test",
				originalFilename: "test.elpx",
				elpxMetadata: null,
			});
			const version = await publishResourceVersion(db, {
				resourceId,
				elpxProjectId: project.id,
				createdBy: "a",
			});
			await setResourceTagsByLabels(db, resourceId, ["previa"]);
			let edit: Promise<unknown> | undefined;
			try {
				await db.transaction(async (tx: DrizzleDB) => {
					await tx.execute(
						sql`SELECT id FROM resources WHERE id=${resourceId} FOR UPDATE`,
					);
					edit = setResourceTagsByLabels(db, resourceId, ["nueva"]);
					void edit.catch(() => {});
					// Esperar a que la segunda conexión se bloquee, sin depender de un retardo fijo.
					for (let i = 0; i < 200; i++) {
						const rows = await tx.execute(
							sql`SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid()=ANY(pg_blocking_pids(pid))`,
						);
						if (Array.isArray(rows) && rows.length) break;
						if (i === 199) throw new Error("La edición no esperó el bloqueo");
						await Bun.sleep(10);
					}
					await restoreResourceVersion(tx, {
						resourceId,
						versionId: version.id,
						createdBy: "a",
					});
				});
			} finally {
				await edit;
			}
			expect(
				(await listResourceTags(db, resourceId)).map((t) => t.label),
			).toEqual(["nueva"]);
		} finally {
			await client.end();
			await admin.unsafe("DROP DATABASE " + name);
			await admin.end();
		}
	},
	60000,
);
