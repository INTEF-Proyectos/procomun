import { expect, test } from "bun:test";
import { eq, inArray, sql } from "drizzle-orm";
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
import {
	deleteTag,
	ensureTag,
	listResourceTags,
	mergeTags,
	setResourceTagsByLabels,
} from "./tags.ts";

const url = process.env.TEST_DATABASE_URL;

type Sql = ReturnType<typeof postgres>;

async function withDatabase(
	fn: (db: DrizzleDB, client: Sql, databaseUrl: string) => Promise<void>,
) {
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
		await fn(db, client, target.toString());
	} finally {
		await client.end();
		await admin.unsafe("DROP DATABASE " + name);
		await admin.end();
	}
}

/**
 * Espera a que aparezca en `pg_stat_activity` una sesión de esta base que
 * cumpla `condition`. Evita depender de un retardo fijo para saber cuándo una
 * operación en segundo plano está bloqueada.
 */
async function waitForLock(db: DrizzleDB, condition: string) {
	for (let i = 0; i < 300; i++) {
		const rows = (await db.execute(
			sql.raw(
				`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND ${condition}`,
			),
		)) as Array<{ n: number }>;
		if (Number(rows[0]?.n ?? 0) > 0) return;
		await Bun.sleep(10);
	}
	throw new Error("La operación no llegó a esperar el bloqueo");
}

/**
 * Puerta controlada para la revalidación tras los bloqueos: el disparador
 * detiene la fusión justo después de marcar `sourceId` como sinónimo, cuando
 * ya tiene bloqueadas las filas de origen y destino. La prueba libera `key`.
 */
async function pauseMergeAfterSourceUpdate(
	client: Sql,
	sourceId: string,
	key: number,
) {
	await client.unsafe(`
		CREATE FUNCTION pause_merge_revalidate() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			IF NEW.id = '${sourceId}' AND OLD.canonical_tag_id IS NULL
				AND NEW.canonical_tag_id IS NOT NULL THEN
				PERFORM pg_advisory_xact_lock(${key});
			END IF;
			RETURN NEW;
		END;
		$$;
		CREATE TRIGGER pause_merge_revalidate BEFORE UPDATE ON tags
		FOR EACH ROW EXECUTE FUNCTION pause_merge_revalidate();
	`);
}

/** Espera a que el guardado quede bloqueado en su SELECT … FOR NO KEY UPDATE. */
function waitForBlockedTagLock(db: DrizzleDB) {
	return waitForLock(
		db,
		"wait_event_type = 'Lock' AND query ILIKE '%for no key update%'",
	);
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
	"fusionar etiquetas mientras se guardan las de un recurso no se interbloquea (#711)",
	async () => {
		await withDatabase(async (db, client, databaseUrl) => {
			const { id: resourceId } = await newResource(db, "Recurso en carrera");
			const first = await ensureTag(db, "carrera a");
			const second = await ensureTag(db, "carrera b");
			const [low, high] =
				first.id < second.id ? [first, second] : [second, first];

			// Puerta controlada: el disparador detiene la fusión justo después
			// de modificar el origen, cuando ya tiene su bloqueo. Sin el
			// arreglo, la edición (orden ascendente de id) bloquea el destino
			// menor y espera el origen mayor que tiene la fusión; al continuar,
			// la fusión recalcula el destino y espera a la edición: 40P01.
			const gate = postgres(databaseUrl, { max: 1, onnotice: () => {} });
			await gate.unsafe("SELECT pg_advisory_lock(948271)");
			try {
				await client.unsafe(`
					CREATE FUNCTION pause_merge() RETURNS trigger LANGUAGE plpgsql AS $$
					BEGIN
						IF NEW.id = '${high.id}' AND OLD.canonical_tag_id IS NULL
							AND NEW.canonical_tag_id IS NOT NULL THEN
							PERFORM pg_advisory_xact_lock(948271);
						END IF;
						RETURN NEW;
					END;
					$$;
					CREATE TRIGGER pause_merge BEFORE UPDATE ON tags
					FOR EACH ROW EXECUTE FUNCTION pause_merge();
				`);

				const merge = mergeTags(db, high.id, low.id).catch(
					(error: unknown) => error,
				);
				await waitForLock(db, "wait_event = 'advisory'");
				const edit = setResourceTagsByLabels(db, resourceId, [
					low.label,
					high.label,
				]).catch((error: unknown) => error);
				await waitForLock(db, "query ILIKE '%for no key update%'");
				await gate.unsafe("SELECT pg_advisory_unlock(948271)");

				const [mergeResult, editResult] = await Promise.all([merge, edit]);
				expect(mergeResult).not.toBeInstanceOf(Error);
				expect(editResult).not.toBeInstanceOf(Error);
			} finally {
				await gate.end();
			}

			// Los contadores denormalizados coinciden con los enlaces reales.
			const rows = await db
				.select({ id: schema.tags.id, usageCount: schema.tags.usageCount })
				.from(schema.tags)
				.where(inArray(schema.tags.id, [low.id, high.id]));
			expect(rows).toHaveLength(2);
			for (const row of rows) {
				const [links] = await db
					.select({ n: sql<number>`count(*)::int` })
					.from(schema.resourceTags)
					.where(eq(schema.resourceTags.tagId, row.id));
				expect(row.usageCount).toBe(Number(links?.n ?? 0));
			}
		});
	},
	60000,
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

test.skipIf(!url)(
	"fusionar el origen ya enlazado al recurso que se edita no se interbloquea (#711)",
	async () => {
		await withDatabase(async (db, client, databaseUrl) => {
			const { id: resourceId } = await newResource(db, "Recurso enlazado");
			const first = await ensureTag(db, "enlazado a");
			const second = await ensureTag(db, "enlazado b");
			const [low, high] =
				first.id < second.id ? [first, second] : [second, first];
			// El recurso ya lleva el término que se fusiona: al mover el enlace,
			// la clave foránea de resource_tags pide el recurso bloqueado.
			await setResourceTagsByLabels(db, resourceId, [high.label]);

			const gate = postgres(databaseUrl, { max: 1, onnotice: () => {} });
			await gate.unsafe("SELECT pg_advisory_lock(948272)");
			try {
				await client.unsafe(`
					CREATE FUNCTION pause_merge_link() RETURNS trigger LANGUAGE plpgsql AS $$
					BEGIN
						IF NEW.tag_id = '${low.id}' THEN
							PERFORM pg_advisory_xact_lock(948272);
						END IF;
						RETURN NEW;
					END;
					$$;
					CREATE TRIGGER pause_merge_link BEFORE INSERT ON resource_tags
					FOR EACH ROW EXECUTE FUNCTION pause_merge_link();
				`);

				const merge = mergeTags(db, high.id, low.id).catch(
					(error: unknown) => error,
				);
				await waitForLock(db, "wait_event = 'advisory'");
				const edit = setResourceTagsByLabels(db, resourceId, [
					low.label,
					high.label,
				]).catch((error: unknown) => error);
				await waitForLock(db, "query ILIKE '%for no key update%'");
				await gate.unsafe("SELECT pg_advisory_unlock(948272)");

				const [mergeResult, editResult] = await Promise.all([merge, edit]);
				expect(mergeResult).not.toBeInstanceOf(Error);
				expect(editResult).not.toBeInstanceOf(Error);
			} finally {
				await gate.end();
			}

			const rows = await db
				.select({ id: schema.tags.id, usageCount: schema.tags.usageCount })
				.from(schema.tags)
				.where(inArray(schema.tags.id, [low.id, high.id]));
			expect(rows).toHaveLength(2);
			for (const row of rows) {
				const [links] = await db
					.select({ n: sql<number>`count(*)::int` })
					.from(schema.resourceTags)
					.where(eq(schema.resourceTags.tagId, row.id));
				expect(row.usageCount).toBe(Number(links?.n ?? 0));
			}
		});
	},
	60000,
);

test.skipIf(!url)(
	"vaciar las etiquetas mientras se fusiona la enlazada no conserva la de destino (#711)",
	async () => {
		await withDatabase(async (db, client, databaseUrl) => {
			const { id: resourceId } = await newResource(db, "Recurso a vaciar");
			const first = await ensureTag(db, "vaciar a");
			const second = await ensureTag(db, "vaciar b");
			const [low, high] =
				first.id < second.id ? [first, second] : [second, first];
			// El recurso lleva la etiqueta de origen, que la fusión moverá al destino.
			await setResourceTagsByLabels(db, resourceId, [high.label]);

			const gate = postgres(databaseUrl, { max: 1, onnotice: () => {} });
			await gate.unsafe("SELECT pg_advisory_lock(948273)");
			try {
				await pauseMergeAfterSourceUpdate(client, high.id, 948273);
				const merge = mergeTags(db, high.id, low.id).catch(
					(error: unknown) => error,
				);
				await waitForLock(db, "wait_event = 'advisory'");
				// Lista vacía: el guardado quiere quitar la etiqueta que la fusión
				// está moviendo al destino.
				const save = setResourceTagsByLabels(db, resourceId, []).catch(
					(error: unknown) => error,
				);
				await waitForBlockedTagLock(db);
				await gate.unsafe("SELECT pg_advisory_unlock(948273)");

				const [mergeResult, saveResult] = await Promise.all([merge, save]);
				expect(mergeResult).not.toBeInstanceOf(Error);
				expect(saveResult).not.toBeInstanceOf(Error);
			} finally {
				await gate.end();
			}

			// El guardado pidió una lista vacía: no debe quedar ni el destino.
			expect(
				(await listResourceTags(db, resourceId)).map((tag) => tag.label),
			).toEqual([]);
		});
	},
	60000,
);

test.skipIf(!url)(
	"añadir una etiqueta mientras se fusiona enlaza la canónica, no el sinónimo (#711)",
	async () => {
		await withDatabase(async (db, client, databaseUrl) => {
			const { id: resourceId } = await newResource(db, "Recurso que añade");
			const first = await ensureTag(db, "canónica a");
			const second = await ensureTag(db, "canónica b");
			const [low, high] =
				first.id < second.id ? [first, second] : [second, first];

			const gate = postgres(databaseUrl, { max: 1, onnotice: () => {} });
			await gate.unsafe("SELECT pg_advisory_lock(948274)");
			try {
				await pauseMergeAfterSourceUpdate(client, high.id, 948274);
				const merge = mergeTags(db, high.id, low.id).catch(
					(error: unknown) => error,
				);
				await waitForLock(db, "wait_event = 'advisory'");
				// Al resolver la etiqueta pedida, todavía es la canónica; la fusión
				// la convierte en sinónima mientras el guardado espera el bloqueo.
				const save = setResourceTagsByLabels(db, resourceId, [
					high.label,
				]).catch((error: unknown) => error);
				await waitForBlockedTagLock(db);
				await gate.unsafe("SELECT pg_advisory_unlock(948274)");

				const [mergeResult, saveResult] = await Promise.all([merge, save]);
				expect(mergeResult).not.toBeInstanceOf(Error);
				expect(saveResult).not.toBeInstanceOf(Error);
			} finally {
				await gate.end();
			}

			expect(
				(await listResourceTags(db, resourceId)).map((tag) => tag.label),
			).toEqual([low.label]);
			const synonymLinks = await db
				.select({ resourceId: schema.resourceTags.resourceId })
				.from(schema.resourceTags)
				.where(eq(schema.resourceTags.tagId, high.id));
			expect(synonymLinks).toHaveLength(0);
		});
	},
	60000,
);

test.skipIf(!url)(
	"fusionar y borrar una etiqueta con un sinónimo anterior no se interbloquea (#756)",
	async () => {
		await withDatabase(async (db, client, databaseUrl) => {
			const first = await ensureTag(db, "etiqueta alfa");
			const second = await ensureTag(db, "etiqueta beta");
			const third = await ensureTag(db, "etiqueta gamma");
			const ordered: [typeof first, typeof second, typeof third] = [
				first,
				second,
				third,
			];
			ordered.sort((a, b) => a.id.localeCompare(b.id));
			const [synonym, source, target] = ordered;
			await mergeTags(db, synonym.id, source.id);
			const { id: resourceId } = await newResource(db, "Recurso etiquetado");
			await setResourceTagsByLabels(db, resourceId, [source.label]);

			const key = 711991;
			const gate = postgres(databaseUrl, { max: 1 });
			let merge: ReturnType<typeof mergeTags> | undefined;
			let deletion: ReturnType<typeof deleteTag> | undefined;
			try {
				await gate.unsafe(`SELECT pg_advisory_lock(${key})`);
				await pauseMergeAfterSourceUpdate(client, source.id, key);
				merge = mergeTags(db, source.id, target.id);
				void merge.catch(() => {});
				await waitForLock(db, "wait_event = 'advisory'");
				deletion = deleteTag(db, source.id);
				void deletion.catch(() => {});
				await waitForBlockedTagLock(db);
			} finally {
				await gate.end();
				await Promise.all([merge, deletion]);
			}

			const linked = await listResourceTags(db, resourceId);
			expect(linked.map(({ id }) => id)).toEqual([target.id]);
			const [remainingSynonym] = await db
				.select({ canonicalTagId: schema.tags.canonicalTagId })
				.from(schema.tags)
				.where(eq(schema.tags.id, synonym.id));
			expect(remainingSynonym?.canonicalTagId).toBe(target.id);
			const [deleted] = await db
				.select({ id: schema.tags.id })
				.from(schema.tags)
				.where(eq(schema.tags.id, source.id));
			expect(deleted).toBeUndefined();
		});
	},
	60_000,
);

/**
 * Tres o cuatro etiquetas ordenadas por id, con la menor como sinónimo de la
 * segunda: el sinónimo ordena antes que su canónica, como en el informe (#756).
 */
async function tagsWithEarlierSynonym(db: DrizzleDB, prefix: string, n = 3) {
	const created = [];
	for (let i = 0; i < n; i++)
		created.push(await ensureTag(db, `${prefix} ${i}`));
	created.sort((a, b) => a.id.localeCompare(b.id));
	const [synonym, source, ...rest] = created as [
		(typeof created)[number],
		(typeof created)[number],
		...(typeof created)[number][],
	];
	await mergeTags(db, synonym.id, source.id);
	return { synonym, source, rest };
}

/**
 * Detiene el borrado de `tagId` cuando ya tiene bloqueadas la etiqueta y sus
 * sinónimos: al desvincular el primer sinónimo, antes de borrar la fila.
 */
async function pauseDeleteAtSynonymRelease(
	client: Sql,
	tagId: string,
	key: number,
) {
	await client.unsafe(`
		CREATE FUNCTION pause_delete() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			IF OLD.canonical_tag_id = '${tagId}' AND NEW.canonical_tag_id IS NULL THEN
				PERFORM pg_advisory_xact_lock(${key});
			END IF;
			RETURN NEW;
		END;
		$$;
		CREATE TRIGGER pause_delete BEFORE UPDATE ON tags
		FOR EACH ROW EXECUTE FUNCTION pause_delete();
	`);
}

/** Detiene la fusión cuyo origen es `tagId` (genérico, distinto nombre de función). */
async function pauseMergeOf(client: Sql, tagId: string, key: number) {
	await client.unsafe(`
		CREATE FUNCTION pause_merge_of() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			IF NEW.id = '${tagId}' AND OLD.canonical_tag_id IS NULL
				AND NEW.canonical_tag_id IS NOT NULL THEN
				PERFORM pg_advisory_xact_lock(${key});
			END IF;
			RETURN NEW;
		END;
		$$;
		CREATE TRIGGER pause_merge_of BEFORE UPDATE ON tags
		FOR EACH ROW EXECUTE FUNCTION pause_merge_of();
	`);
}

/**
 * Lanza `first`, espera a que se detenga en la puerta, lanza `second`, espera
 * a que quede bloqueado en el SELECT … FOR NO KEY UPDATE y libera la puerta.
 * Devuelve el resultado o el error de cada una, sin que ninguno escape.
 */
async function raceWithGate(
	db: DrizzleDB,
	databaseUrl: string,
	key: number,
	first: () => Promise<unknown>,
	second: () => Promise<unknown>,
): Promise<[unknown, unknown]> {
	const gate = postgres(databaseUrl, { max: 1, onnotice: () => {} });
	let a: Promise<unknown> | undefined;
	let b: Promise<unknown> | undefined;
	try {
		await gate.unsafe(`SELECT pg_advisory_lock(${key})`);
		a = first().catch((error: unknown) => error);
		await waitForLock(db, "wait_event = 'advisory'");
		b = second().catch((error: unknown) => error);
		await waitForBlockedTagLock(db);
		await gate.unsafe(`SELECT pg_advisory_unlock(${key})`);
	} finally {
		await gate.end();
	}
	return Promise.all([a, b]) as Promise<[unknown, unknown]>;
}

function expectNoDeadlock(...results: unknown[]) {
	for (const result of results) {
		const text = `${(result as { code?: string })?.code ?? ""} ${String(
			(result as { cause?: unknown })?.cause ?? result,
		)}`;
		expect(text).not.toContain("40P01");
		expect(text).not.toContain("deadlock");
	}
}

async function canonicalOf(db: DrizzleDB, id: string) {
	const [row] = await db
		.select({ canonicalTagId: schema.tags.canonicalTagId })
		.from(schema.tags)
		.where(eq(schema.tags.id, id));
	return row ? row.canonicalTagId : undefined;
}

async function expectUsageMatchesLinks(db: DrizzleDB) {
	const rows = await db
		.select({ id: schema.tags.id, usageCount: schema.tags.usageCount })
		.from(schema.tags)
		.where(sql`${schema.tags.canonicalTagId} IS NULL`);
	for (const row of rows) {
		const [links] = await db
			.select({ n: sql<number>`count(*)::int` })
			.from(schema.resourceTags)
			.where(eq(schema.resourceTags.tagId, row.id));
		expect(row.usageCount).toBe(Number(links?.n ?? 0));
	}
}

test.skipIf(!url)(
	"borrar una etiqueta con sinónimo mientras se fusiona: la fusión da conflicto, sin 40P01 (#756)",
	async () => {
		await withDatabase(async (db, client, databaseUrl) => {
			const { synonym, source, rest } = await tagsWithEarlierSynonym(
				db,
				"borrado primero",
			);
			const target = rest[0] as (typeof rest)[number];
			const { id: r1 } = await newResource(db, "Recurso del origen");
			const { id: r2 } = await newResource(db, "Recurso del destino");
			await setResourceTagsByLabels(db, r1, [source.label]);
			await setResourceTagsByLabels(db, r2, [target.label]);

			// El borrado retiene el sinónimo y el origen; la fusión llega después
			// y espera el sinónimo. Cuando el borrado confirma, la fusión ya no
			// tiene origen: es un conflicto, no un «no encontrado».
			await pauseDeleteAtSynonymRelease(client, source.id, 975601);
			const [deletion, merge] = await raceWithGate(
				db,
				databaseUrl,
				975601,
				() => deleteTag(db, source.id),
				() => mergeTags(db, source.id, target.id),
			);
			expectNoDeadlock(deletion, merge);
			expect(deletion).not.toBeInstanceOf(Error);
			expect(merge).toBeInstanceOf(Error);
			expect((merge as Error).name).toBe("TagConflictError");

			expect(await canonicalOf(db, source.id)).toBeUndefined();
			expect(await canonicalOf(db, synonym.id)).toBeNull();
			expect(await canonicalOf(db, target.id)).toBeNull();
			expect(await listResourceTags(db, r1)).toEqual([]);
			expect((await listResourceTags(db, r2)).map(({ id }) => id)).toEqual([
				target.id,
			]);
			await expectUsageMatchesLinks(db);
		});
	},
	60_000,
);

test.skipIf(!url)(
	"dos fusiones del mismo origen a la vez: la segunda da conflicto y no repunta el sinónimo (#756)",
	async () => {
		await withDatabase(async (db, client, databaseUrl) => {
			const { synonym, source, rest } = await tagsWithEarlierSynonym(
				db,
				"doble fusion",
				4,
			);
			const [target, other] = rest as [
				(typeof rest)[number],
				(typeof rest)[number],
			];
			const { id: resourceId } = await newResource(db, "Recurso doble");
			await setResourceTagsByLabels(db, resourceId, [source.label]);

			await pauseMergeOf(client, source.id, 975602);
			const [first, second] = await raceWithGate(
				db,
				databaseUrl,
				975602,
				() => mergeTags(db, source.id, target.id),
				() => mergeTags(db, source.id, other.id),
			);
			expectNoDeadlock(first, second);
			expect(first).not.toBeInstanceOf(Error);
			expect((second as Error).name).toBe("TagConflictError");

			// El origen y su sinónimo apuntan adonde fueron sus enlaces.
			expect(await canonicalOf(db, source.id)).toBe(target.id);
			expect(await canonicalOf(db, synonym.id)).toBe(target.id);
			expect(
				(await listResourceTags(db, resourceId)).map(({ id }) => id),
			).toEqual([target.id]);
			await expectUsageMatchesLinks(db);
		});
	},
	60_000,
);

test.skipIf(!url)(
	"fusionar hacia un destino que otra fusión convierte en sinónimo da conflicto (#756)",
	async () => {
		await withDatabase(async (db, client, databaseUrl) => {
			const { synonym, source, rest } = await tagsWithEarlierSynonym(
				db,
				"destino movido",
				4,
			);
			const [target, other] = rest as [
				(typeof rest)[number],
				(typeof rest)[number],
			];
			const { id: resourceId } = await newResource(db, "Recurso intacto");
			await setResourceTagsByLabels(db, resourceId, [source.label]);

			await pauseMergeOf(client, target.id, 975603);
			const [first, second] = await raceWithGate(
				db,
				databaseUrl,
				975603,
				() => mergeTags(db, target.id, other.id),
				() => mergeTags(db, source.id, target.id),
			);
			expectNoDeadlock(first, second);
			expect(first).not.toBeInstanceOf(Error);
			expect((second as Error).name).toBe("TagConflictError");

			// La segunda fusión no tocó nada.
			expect(await canonicalOf(db, target.id)).toBe(other.id);
			expect(await canonicalOf(db, source.id)).toBeNull();
			expect(await canonicalOf(db, synonym.id)).toBe(source.id);
			expect(
				(await listResourceTags(db, resourceId)).map(({ id }) => id),
			).toEqual([source.id]);
			await expectUsageMatchesLinks(db);
		});
	},
	60_000,
);

test.skipIf(!url)(
	"borrar el destino mientras se fusiona hacia él no se interbloquea y libera los sinónimos (#756)",
	async () => {
		await withDatabase(async (db, client, databaseUrl) => {
			const { synonym, source, rest } = await tagsWithEarlierSynonym(
				db,
				"destino borrado",
			);
			const target = rest[0] as (typeof rest)[number];
			const { id: resourceId } = await newResource(db, "Recurso movido");
			await setResourceTagsByLabels(db, resourceId, [source.label]);

			await pauseMergeOf(client, source.id, 975604);
			const [merge, deletion] = await raceWithGate(
				db,
				databaseUrl,
				975604,
				() => mergeTags(db, source.id, target.id),
				() => deleteTag(db, target.id),
			);
			expectNoDeadlock(merge, deletion);
			expect(merge).not.toBeInstanceOf(Error);
			expect(deletion).not.toBeInstanceOf(Error);

			// El borrado vio los sinónimos que dejó la fusión y los desvinculó:
			// no queda ninguno apuntando a una etiqueta que ya no existe.
			expect(await canonicalOf(db, target.id)).toBeUndefined();
			expect(await canonicalOf(db, source.id)).toBeNull();
			expect(await canonicalOf(db, synonym.id)).toBeNull();
			expect(await listResourceTags(db, resourceId)).toEqual([]);
			await expectUsageMatchesLinks(db);
		});
	},
	60_000,
);
