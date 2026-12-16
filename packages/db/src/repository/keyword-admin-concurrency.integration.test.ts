/**
 * Carreras de la gestión del catálogo de palabras clave (#721): alta,
 * renombrado, retirada, borrado y fusión frente a las asociaciones de
 * recursos, colecciones y comunidades. PGlite serializa las transacciones en
 * una sola conexión y no puede reproducirlas: hace falta PostgreSQL real.
 *
 *   docker run -d --rm -p 55432:5432 -e POSTGRES_PASSWORD=pg postgres:17-alpine
 *   TEST_DATABASE_URL=postgres://postgres:pg@localhost:55432/postgres \
 *     bun test packages/db/src/repository/keyword-admin-concurrency.integration.test.ts
 *
 * Sin TEST_DATABASE_URL se salta. Crea una base propia y la borra al acabar.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import { updateCollection } from "./collections.ts";
import {
	createCatalogKeyword,
	deleteCatalogKeyword,
	mergeCatalogKeywords,
	setResourceCatalogKeywords,
	updateCatalogKeyword,
} from "./keyword-catalog.ts";
import { createResource } from "./resources.ts";
import type { DrizzleDB } from "./shared.ts";

const baseUrl = process.env.TEST_DATABASE_URL;

type Sql = ReturnType<typeof postgres>;

async function waitForActivity(
	db: DrizzleDB,
	condition: string,
	label: string,
) {
	for (let i = 0; i < 300; i++) {
		const rows = (await db.execute(
			sql.raw(
				`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND ${condition}`,
			),
		)) as Array<{ n: number }>;
		if (Number(rows[0]?.n ?? 0) > 0) return;
		await Bun.sleep(10);
	}
	throw new Error(`No llegó a esperar: ${label}`);
}

describe.skipIf(!baseUrl)("carreras de la gestión del catálogo (#721)", () => {
	const dbName = `keyword_admin_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
	let admin: Sql;
	let client: Sql;
	let db: DrizzleDB;
	let databaseUrl: string;

	beforeAll(async () => {
		admin = postgres(baseUrl as string, { max: 1 });
		await admin.unsafe(`CREATE DATABASE ${dbName}`);
		const url = new URL(baseUrl as string);
		url.pathname = `/${dbName}`;
		databaseUrl = url.toString();
		client = postgres(databaseUrl, { max: 8, onnotice: () => {} });
		await createTables({ exec: (s) => client.unsafe(s) });
		db = drizzle(client, { schema }) as unknown as DrizzleDB;
		await db
			.insert(schema.user)
			.values({ id: "a", email: "a@example.test", name: "Ana" });
	}, 60_000);

	afterAll(async () => {
		await client.end();
		await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
		await admin.end();
	});

	async function newResource(title: string) {
		const { id } = await createResource(db, {
			title,
			description: "desc",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			createdBy: "a",
		});
		return id;
	}

	async function newKeyword(label: string, aliases: string[] = []) {
		const result = await createCatalogKeyword(db, {
			label,
			aliases,
			createdBy: "a",
		});
		if (result.status !== "created") throw new Error(`Sin término: ${label}`);
		return result.keyword;
	}

	async function withGate<T>(
		key: number,
		fn: (gate: Sql) => Promise<T>,
	): Promise<T> {
		const gate = postgres(databaseUrl, { max: 1, onnotice: () => {} });
		await gate.unsafe(`SELECT pg_advisory_lock(${key})`);
		try {
			return await fn(gate);
		} finally {
			await gate.unsafe(`SELECT pg_advisory_unlock(${key})`).catch(() => {});
			await gate.end();
		}
	}

	function triggerFunction(name: string, body: string) {
		return `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ ${body} $$;`;
	}

	test("borrar una palabra clave no rompe una asociación que ya se estaba creando", async () => {
		const resourceId = await newResource("Recurso que asocia a la vez");
		const keyword = await newKeyword("carrera de borrado integrada");

		await withGate(948373, async (gate) => {
			await client.unsafe(`
				${triggerFunction(
					"pause_keyword_delete",
					`BEGIN
						IF OLD.id = '${keyword.id}' THEN
							PERFORM pg_advisory_xact_lock(948373);
						END IF;
						RETURN OLD;
					END;`,
				)}
				CREATE TRIGGER pause_keyword_delete BEFORE DELETE ON tags
				FOR EACH ROW EXECUTE FUNCTION pause_keyword_delete();
			`);
			try {
				const deleting = deleteCatalogKeyword(db, keyword.id);
				await waitForActivity(db, "wait_event = 'advisory'", "el borrado");
				const saving = setResourceCatalogKeywords(db, resourceId, [
					keyword.id,
				]).catch((error: unknown) => error);
				await waitForActivity(
					db,
					"query ILIKE '%for no key update%'",
					"el guardado",
				);
				await gate.unsafe("SELECT pg_advisory_unlock(948373)");

				const deleteResult = await deleting;
				const saveResult = await saving;
				// O la asociación se crea (y entonces el borrado no borró), o el
				// guardado falla con un 400 explicado. Nunca un error de clave
				// foránea (23503) sin traducir.
				if (deleteResult.status === "deleted") {
					expect(
						saveResult instanceof Error &&
							(saveResult as Error & { status?: number }).status,
					).toBe(400);
				} else {
					expect(saveResult).not.toBeInstanceOf(Error);
				}
			} finally {
				await client.unsafe(
					"DROP TRIGGER IF EXISTS pause_keyword_delete ON tags; DROP FUNCTION IF EXISTS pause_keyword_delete();",
				);
			}
		});
	}, 60_000);

	test("una asociación que espera a la fusión no queda colgada del sinónimo", async () => {
		const resourceId = await newResource(
			"Recurso que asocia durante la fusión",
		);
		const source = await newKeyword("fusión origen integrada");
		const target = await newKeyword("fusión destino integrada");

		await withGate(948374, async (gate) => {
			await client.unsafe(`
				${triggerFunction(
					"pause_keyword_merge",
					`BEGIN
						IF NEW.id = '${source.id}' AND OLD.canonical_tag_id IS NULL
							AND NEW.canonical_tag_id IS NOT NULL THEN
							PERFORM pg_advisory_xact_lock(948374);
						END IF;
						RETURN NEW;
					END;`,
				)}
				CREATE TRIGGER pause_keyword_merge BEFORE UPDATE ON tags
				FOR EACH ROW EXECUTE FUNCTION pause_keyword_merge();
			`);
			try {
				const merging = mergeCatalogKeywords(db, source.id, target.id).catch(
					(error: unknown) => error,
				);
				await waitForActivity(db, "wait_event = 'advisory'", "la fusión");
				const saving = setResourceCatalogKeywords(db, resourceId, [
					source.id,
				]).catch((error: unknown) => error);
				await waitForActivity(
					db,
					"query ILIKE '%for no key update%'",
					"el guardado",
				);
				await gate.unsafe("SELECT pg_advisory_unlock(948374)");
				await merging;
				await saving;
			} finally {
				await client.unsafe(
					"DROP TRIGGER IF EXISTS pause_keyword_merge ON tags; DROP FUNCTION IF EXISTS pause_keyword_merge();",
				);
			}
		});

		const links = await db
			.select({ tagId: schema.resourceTags.tagId })
			.from(schema.resourceTags)
			.where(eq(schema.resourceTags.resourceId, resourceId));
		// Nunca un enlace al término oculto: o se movió al destino o se rechazó.
		expect(links.map((row) => row.tagId)).not.toContain(source.id);
	}, 60_000);

	test("una asociación de colección que espera a la fusión no queda colgada del sinónimo", async () => {
		const collectionId = crypto.randomUUID();
		await db.insert(schema.collections).values({
			id: collectionId,
			slug: collectionId,
			title: "Colección que asocia durante la fusión",
			description: "desc",
			curatorId: "a",
		});
		const source = await newKeyword("colección fusión origen");
		const target = await newKeyword("colección fusión destino");

		await withGate(948375, async (gate) => {
			await client.unsafe(`
				${triggerFunction(
					"pause_collection_merge",
					`BEGIN
						IF NEW.id = '${source.id}' AND OLD.canonical_tag_id IS NULL
							AND NEW.canonical_tag_id IS NOT NULL THEN
							PERFORM pg_advisory_xact_lock(948375);
						END IF;
						RETURN NEW;
					END;`,
				)}
				CREATE TRIGGER pause_collection_merge BEFORE UPDATE ON tags
				FOR EACH ROW EXECUTE FUNCTION pause_collection_merge();
			`);
			try {
				const merging = mergeCatalogKeywords(db, source.id, target.id).catch(
					(error: unknown) => error,
				);
				await waitForActivity(db, "wait_event = 'advisory'", "la fusión");
				const saving = updateCollection(db, collectionId, {
					keywordIds: [source.id],
				}).catch((error: unknown) => error);
				await waitForActivity(
					db,
					"query ILIKE '%for no key update%'",
					"el guardado de la colección",
				);
				await gate.unsafe("SELECT pg_advisory_unlock(948375)");
				await merging;
				const saveResult = await saving;
				expect(
					saveResult instanceof Error &&
						(saveResult as Error & { status?: number }).status,
				).toBe(400);
			} finally {
				await client.unsafe(
					"DROP TRIGGER IF EXISTS pause_collection_merge ON tags; DROP FUNCTION IF EXISTS pause_collection_merge();",
				);
			}
		});
		const links = await db
			.select()
			.from(schema.collectionKeywords)
			.where(eq(schema.collectionKeywords.collectionId, collectionId));
		expect(links).toEqual([]);
	}, 60_000);

	test("dos altas simultáneas de la misma palabra clave no duplican el término", async () => {
		const label = `alta simultánea ${crypto.randomUUID().slice(0, 8)}`;
		await withGate(948376, async (gate) => {
			await client.unsafe(`
				${triggerFunction(
					"pause_keyword_insert",
					`BEGIN
						IF NEW.label = '${label}' THEN
							PERFORM pg_advisory_xact_lock(948376);
						END IF;
						RETURN NEW;
					END;`,
				)}
				CREATE TRIGGER pause_keyword_insert BEFORE INSERT ON tags
				FOR EACH ROW EXECUTE FUNCTION pause_keyword_insert();
			`);
			try {
				const first = createCatalogKeyword(db, { label, createdBy: "a" });
				await waitForActivity(db, "wait_event = 'advisory'", "el alta");
				const second = createCatalogKeyword(db, { label, createdBy: "a" });
				await Bun.sleep(50);
				await gate.unsafe("SELECT pg_advisory_unlock(948376)");
				const results = await Promise.all([first, second]);
				expect(results.map((result) => result.status).sort()).toEqual([
					"created",
					"duplicate",
				]);
			} finally {
				await client.unsafe(
					"DROP TRIGGER IF EXISTS pause_keyword_insert ON tags; DROP FUNCTION IF EXISTS pause_keyword_insert();",
				);
			}
		});
		const rows = await db
			.select()
			.from(schema.tags)
			.where(eq(schema.tags.label, label));
		expect(rows).toHaveLength(1);
	}, 60_000);

	test("dos altas simultáneas con el mismo slug pero distinta denominación crean las dos", async () => {
		const suffix = crypto.randomUUID().slice(0, 6);
		const labelA = `raza uno ${suffix}`;
		const labelB = `raza-uno ${suffix}`;
		await withGate(948377, async (gate) => {
			await client.unsafe(`
				${triggerFunction(
					"pause_keyword_insert_slug",
					`BEGIN
						IF NEW.label = '${labelA}' THEN
							PERFORM pg_advisory_xact_lock(948377);
						END IF;
						RETURN NEW;
					END;`,
				)}
				CREATE TRIGGER pause_keyword_insert_slug BEFORE INSERT ON tags
				FOR EACH ROW EXECUTE FUNCTION pause_keyword_insert_slug();
			`);
			try {
				const first = createCatalogKeyword(db, {
					label: labelA,
					createdBy: "a",
				});
				await waitForActivity(db, "wait_event = 'advisory'", "el alta");
				const second = createCatalogKeyword(db, {
					label: labelB,
					createdBy: "a",
				});
				await Bun.sleep(50);
				await gate.unsafe("SELECT pg_advisory_unlock(948377)");
				const results = await Promise.allSettled([first, second]);
				for (const result of results) {
					if (result.status === "rejected") throw result.reason;
					expect(result.value.status).toBe("created");
				}
			} finally {
				await client.unsafe(
					"DROP TRIGGER IF EXISTS pause_keyword_insert_slug ON tags; DROP FUNCTION IF EXISTS pause_keyword_insert_slug();",
				);
			}
		});
	}, 60_000);

	test("dos renombrados simultáneos a la misma denominación no lanzan un error de índice único", async () => {
		const first = await newKeyword(
			`renombrar uno ${crypto.randomUUID().slice(0, 6)}`,
		);
		const second = await newKeyword(
			`renombrar dos ${crypto.randomUUID().slice(0, 6)}`,
		);
		const shared = `renombrar común ${crypto.randomUUID().slice(0, 6)}`;

		await withGate(948378, async (gate) => {
			await client.unsafe(`
				${triggerFunction(
					"pause_keyword_rename",
					`BEGIN
						IF NEW.id = '${first.id}' AND NEW.label = '${shared}' THEN
							PERFORM pg_advisory_xact_lock(948378);
						END IF;
						RETURN NEW;
					END;`,
				)}
				CREATE TRIGGER pause_keyword_rename BEFORE UPDATE ON tags
				FOR EACH ROW EXECUTE FUNCTION pause_keyword_rename();
			`);
			try {
				const one = updateCatalogKeyword(db, first.id, { label: shared });
				await waitForActivity(db, "wait_event = 'advisory'", "el renombrado");
				const two = updateCatalogKeyword(db, second.id, {
					label: shared,
				}).catch((error: unknown) => ({ status: "error" as const, error }));
				await Bun.sleep(100);
				await gate.unsafe("SELECT pg_advisory_unlock(948378)");
				const [oneResult, twoResult] = await Promise.all([one, two]);
				// Una gana y la otra detecta el duplicado; ninguna se queda con
				// un error de índice único sin traducir.
				expect([oneResult.status, twoResult.status].sort()).toEqual([
					"duplicate",
					"updated",
				]);
			} finally {
				await client.unsafe(
					"DROP TRIGGER IF EXISTS pause_keyword_rename ON tags; DROP FUNCTION IF EXISTS pause_keyword_rename();",
				);
			}
		});
	}, 60_000);

	test("retirar mientras se guarda la palabra clave no la reintroduce", async () => {
		const resourceId = await newResource("Recurso que guarda a la vez");
		const keyword = await newKeyword(
			`retirar en carrera ${crypto.randomUUID().slice(0, 8)}`,
		);

		await withGate(948379, async (gate) => {
			await client.unsafe(`
				${triggerFunction(
					"pause_keyword_retire",
					`BEGIN
						IF NEW.id = '${keyword.id}' AND OLD.retired_at IS NULL
							AND NEW.retired_at IS NOT NULL THEN
							PERFORM pg_advisory_xact_lock(948379);
						END IF;
						RETURN NEW;
					END;`,
				)}
				CREATE TRIGGER pause_keyword_retire BEFORE UPDATE ON tags
				FOR EACH ROW EXECUTE FUNCTION pause_keyword_retire();
			`);
			try {
				const retiring = updateCatalogKeyword(db, keyword.id, {
					retired: true,
				});
				await waitForActivity(db, "wait_event = 'advisory'", "la retirada");
				const saving = setResourceCatalogKeywords(db, resourceId, [
					keyword.id,
				]).catch((error: unknown) => error);
				await waitForActivity(
					db,
					"query ILIKE '%for no key update%'",
					"el guardado",
				);
				await gate.unsafe("SELECT pg_advisory_unlock(948379)");
				await retiring;
				const saveResult = await saving;
				expect(
					saveResult instanceof Error &&
						(saveResult as Error & { status?: number }).status,
				).toBe(400);
			} finally {
				await client.unsafe(
					"DROP TRIGGER IF EXISTS pause_keyword_retire ON tags; DROP FUNCTION IF EXISTS pause_keyword_retire();",
				);
			}
		});
		const links = await db
			.select()
			.from(schema.resourceTags)
			.where(eq(schema.resourceTags.resourceId, resourceId));
		expect(links).toEqual([]);
	}, 60_000);

	test("un enlace confirmado durante la fusión no se borra sin moverlo al destino", async () => {
		const resourceA = await newResource("Recurso ya enlazado al origen");
		const resourceB = await newResource("Recurso que asocia durante la fusión");
		const source = await newKeyword("fusión con enlace origen");
		const target = await newKeyword("fusión con enlace destino");
		// A ya tiene el término de origen: la fusión moverá ese enlace y el
		// disparador puede pausarla justo en el alta del enlace al destino.
		await setResourceCatalogKeywords(db, resourceA, [source.id]);

		let saveResult: { ok: true } | { ok: false; error: unknown } | undefined;
		await withGate(948380, async (gate) => {
			await client.unsafe(`
				${triggerFunction(
					"pause_merge_link",
					`BEGIN
						IF NEW.tag_id = '${target.id}' AND NEW.resource_id = '${resourceA}' THEN
							PERFORM pg_advisory_xact_lock(948380);
						END IF;
						RETURN NEW;
					END;`,
				)}
				CREATE TRIGGER pause_merge_link BEFORE INSERT ON resource_tags
				FOR EACH ROW EXECUTE FUNCTION pause_merge_link();
			`);
			try {
				const merging = mergeCatalogKeywords(db, source.id, target.id);
				await waitForActivity(db, "wait_event = 'advisory'", "la fusión");
				// B guarda y confirma un enlace al término de origen mientras la
				// fusión está pausada. Con la coordinación de bloqueos espera a
				// que la fusión acabe; sin ella se confirma y la fusión lo borra.
				const saving = setResourceCatalogKeywords(db, resourceB, [
					source.id,
				]).then(
					() => ({ ok: true as const }),
					(error: unknown) => ({ ok: false as const, error }),
				);
				await Bun.sleep(300);
				await gate.unsafe("SELECT pg_advisory_unlock(948380)");
				await merging;
				saveResult = await saving;
			} finally {
				await client.unsafe(
					"DROP TRIGGER IF EXISTS pause_merge_link ON resource_tags; DROP FUNCTION IF EXISTS pause_merge_link();",
				);
			}
		});

		const linksB = await db
			.select({ tagId: schema.resourceTags.tagId })
			.from(schema.resourceTags)
			.where(eq(schema.resourceTags.resourceId, resourceB));
		if (saveResult?.ok) {
			// Si el guardado confirma, el enlace tiene que sobrevivir con la
			// canónica: mover al destino, no borrarlo.
			expect(linksB.map((row) => row.tagId)).toEqual([target.id]);
		} else {
			// O bien recibe un conflicto explícito antes de confirmar.
			expect((saveResult?.error as { status?: number })?.status).toBe(400);
			expect(linksB).toEqual([]);
		}
	}, 60_000);

	test("renombrar y reactivar a la vez no deja activo un término con el nombre de un área", async () => {
		const suffix = crypto.randomUUID().slice(0, 8);
		const areaLabel = `Área de prueba ${suffix}`;
		await db.insert(schema.knowledgeAreas).values({
			id: `area-${suffix}`,
			label: areaLabel,
			blockId: "general",
			active: true,
		});
		const keyword = await newKeyword(`término retirado ${suffix}`);
		expect(
			await updateCatalogKeyword(db, keyword.id, { retired: true }),
		).toMatchObject({ status: "updated" });

		await withGate(948381, async (gate) => {
			await client.unsafe(`
				${triggerFunction(
					"pause_keyword_area_rename",
					`BEGIN
						IF NEW.id = '${keyword.id}' AND NEW.label = '${areaLabel}' THEN
							PERFORM pg_advisory_xact_lock(948381);
						END IF;
						RETURN NEW;
					END;`,
				)}
				CREATE TRIGGER pause_keyword_area_rename AFTER UPDATE ON tags
				FOR EACH ROW EXECUTE FUNCTION pause_keyword_area_rename();
			`);
			try {
				// La sesión que renombra ya ha validado (el término sigue
				// retirado) y se queda pausada con la fila bloqueada. La otra
				// reactiva: debe validar el estado resultante, no el previo.
				const renaming = updateCatalogKeyword(db, keyword.id, {
					label: areaLabel,
				});
				await waitForActivity(db, "wait_event = 'advisory'", "el renombrado");
				const reactivating = updateCatalogKeyword(db, keyword.id, {
					retired: false,
				});
				await Bun.sleep(300);
				await gate.unsafe("SELECT pg_advisory_unlock(948381)");
				await Promise.all([renaming, reactivating]);
			} finally {
				await client.unsafe(
					"DROP TRIGGER IF EXISTS pause_keyword_area_rename ON tags; DROP FUNCTION IF EXISTS pause_keyword_area_rename();",
				);
			}
		});

		const [row] = await db
			.select({ label: schema.tags.label, retiredAt: schema.tags.retiredAt })
			.from(schema.tags)
			.where(eq(schema.tags.id, keyword.id));
		// Las dos escrituras nunca pueden dejar un término activo con el nombre
		// de un área activa: o sigue retirado o conservó su antigua denominación.
		expect(row?.retiredAt !== null || row?.label !== areaLabel).toBe(true);
	}, 60_000);
});
