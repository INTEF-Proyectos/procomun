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
