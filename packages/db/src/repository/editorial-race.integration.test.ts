import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import {
	applyEditorialTransition,
	EditorialTransitionError,
	listEditorialEvents,
} from "./editorial.ts";
import {
	createResource,
	getResourceById,
	updateResource,
} from "./resources.ts";
import type { DrizzleDB } from "./shared.ts";

// Revisión de #729: la transición vuelve a comprobar los metadatos
// obligatorios con la fila bloqueada. Una edición simultánea que vacía el
// recurso no puede colarlo en revisión.

const url = process.env.TEST_DATABASE_URL;

type Sql = ReturnType<typeof postgres>;

async function withDatabase(
	fn: (db: DrizzleDB, client: Sql, gate: Sql) => Promise<void>,
) {
	const admin = postgres(url as string);
	const name = "editorial_" + crypto.randomUUID().replaceAll("-", "");
	const target = new URL(url as string);
	target.pathname = "/" + name;
	await admin.unsafe("CREATE DATABASE " + name);
	const client = postgres(target.toString(), { onnotice: () => {} });
	// Conexión aparte que sujeta la puerta: no compite por el pool.
	const gate = postgres(target.toString(), { max: 1, onnotice: () => {} });
	try {
		await createTables({ exec: (sql) => client.unsafe(sql) });
		const db = drizzle(client, { schema }) as unknown as DrizzleDB;
		await db.insert(schema.user).values([
			{ id: "autora", email: "a@example.test", name: "Ana", role: "author" },
			{ id: "cura", email: "c@example.test", name: "Cris", role: "curator" },
		]);
		await db.insert(schema.knowledgeAreas).values([
			{ id: "area-a", label: "Área A", blockId: "general", active: true },
			{ id: "area-b", label: "Área B", blockId: "general", active: true },
		]);
		await fn(db, client, gate);
	} finally {
		await gate.end();
		await client.end();
		await admin.unsafe("DROP DATABASE " + name);
		await admin.end();
	}
}

/** Espera a que una sesión de esta base cumpla `condition` (sin retardos fijos). */
async function waitForSession(db: DrizzleDB, condition: string) {
	for (let i = 0; i < 500; i++) {
		const rows = (await db.execute(
			sql.raw(
				`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND ${condition}`,
			),
		)) as Array<{ n: number }>;
		if (Number(rows[0]?.n ?? 0) > 0) return;
		await Bun.sleep(10);
	}
	throw new Error("La sesión no llegó a esperar: " + condition);
}

const GATE_KEY = 729496;

/**
 * Detiene la edición en `table` (después de escribir y con la fila del
 * recurso ya bloqueada por su UPDATE) hasta que la prueba suelte la puerta.
 */
async function pauseEditOn(client: Sql, table: string, when: string) {
	await client.unsafe(`
		CREATE FUNCTION pause_edit() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			PERFORM pg_advisory_xact_lock(${GATE_KEY});
			RETURN NULL;
		END;
		$$;
		CREATE TRIGGER pause_edit AFTER ${when} ON ${table}
		FOR EACH ROW EXECUTE FUNCTION pause_edit();
	`);
}

async function draft(db: DrizzleDB, areas: string[]) {
	const { id } = await createResource(db, {
		title: "Recurso",
		description: "Descripción completa",
		language: "es",
		license: "cc-by",
		resourceType: "documento",
		author: "Ana",
		createdBy: "autora",
		knowledgeAreaIds: areas,
	});
	return id;
}

/**
 * Edición y transición a la vez: la edición escribe y queda parada con la
 * fila bloqueada; la transición espera ese bloqueo; al soltar la puerta, la
 * edición confirma y la transición sigue con los datos ya cambiados.
 */
async function raceEditAndTransition(
	db: DrizzleDB,
	gate: Sql,
	edit: () => Promise<unknown>,
	transition: () => Promise<unknown>,
) {
	await gate`SELECT pg_advisory_lock(${GATE_KEY})`;
	const editing = edit();
	await waitForSession(
		db,
		"wait_event_type = 'Lock' AND wait_event = 'advisory'",
	);
	const moving = transition().then(
		(value) => ({ ok: true as const, value }),
		(error: unknown) => ({ ok: false as const, error }),
	);
	await waitForSession(
		db,
		"wait_event_type = 'Lock' AND wait_event <> 'advisory' AND query ILIKE '%for update%'",
	);
	await gate`SELECT pg_advisory_unlock(${GATE_KEY})`;
	await editing;
	return moving;
}

function errorFields(outcome: { ok: boolean; error?: unknown }) {
	expect(outcome.ok).toBe(false);
	expect(outcome.error).toBeInstanceOf(EditorialTransitionError);
	return (outcome.error as EditorialTransitionError).result.errors.map(
		(e) => e.field,
	);
}

test.skipIf(!url)(
	"quitar la última área mientras se envía a revisión no deja el recurso en revisión",
	async () => {
		await withDatabase(async (db, client, gate) => {
			const id = await draft(db, ["area-a"]);
			await pauseEditOn(client, "resource_knowledge_areas", "DELETE");
			const outcome = await raceEditAndTransition(
				db,
				gate,
				() => updateResource(db, id, { knowledgeAreaIds: [] }),
				() =>
					applyEditorialTransition(db, {
						resourceId: id,
						toStatus: "review",
						actor: { id: "autora", role: "author" },
					}),
			);
			expect(errorFields(outcome)).toEqual(["knowledgeAreaIds"]);
			const stored = await getResourceById(db, id);
			expect(stored?.editorialStatus).toBe("draft");
			expect(stored?.knowledgeAreas).toEqual([]);
			expect(await listEditorialEvents(db, id)).toEqual([]);
		});
	},
	30000,
);

test.skipIf(!url)(
	"vaciar un campo obligatorio mientras se aprueba no publica el recurso",
	async () => {
		await withDatabase(async (db, client, gate) => {
			const id = await draft(db, ["area-a"]);
			await applyEditorialTransition(db, {
				resourceId: id,
				toStatus: "review",
				actor: { id: "autora", role: "author" },
			});
			await client.unsafe(`
				CREATE FUNCTION pause_edit() RETURNS trigger LANGUAGE plpgsql AS $$
				BEGIN
					IF NEW.description = '' THEN
						PERFORM pg_advisory_xact_lock(${GATE_KEY});
					END IF;
					RETURN NULL;
				END;
				$$;
				CREATE TRIGGER pause_edit AFTER UPDATE ON resources
				FOR EACH ROW EXECUTE FUNCTION pause_edit();
			`);
			const outcome = await raceEditAndTransition(
				db,
				gate,
				() => updateResource(db, id, { description: "" }),
				() =>
					applyEditorialTransition(db, {
						resourceId: id,
						toStatus: "published",
						actor: { id: "cura", role: "curator" },
						checklist: {
							metadata: true,
							license: true,
							accessibility: true,
						},
					}),
			);
			expect(errorFields(outcome)).toContain("description");
			const stored = await getResourceById(db, id);
			expect(stored?.editorialStatus).toBe("review");
			expect(stored?.validatedAt).toBeNull();
			const events = await listEditorialEvents(db, id);
			expect(events.map((e) => e.toStatus)).toEqual(["review"]);
		});
	},
	30000,
);

test.skipIf(!url)(
	"cambiar de área sin vaciarlas no impide el envío a revisión",
	async () => {
		await withDatabase(async (db, client, gate) => {
			const id = await draft(db, ["area-a"]);
			await pauseEditOn(client, "resource_knowledge_areas", "DELETE");
			const outcome = await raceEditAndTransition(
				db,
				gate,
				() => updateResource(db, id, { knowledgeAreaIds: ["area-b"] }),
				() =>
					applyEditorialTransition(db, {
						resourceId: id,
						toStatus: "review",
						actor: { id: "autora", role: "author" },
					}),
			);
			expect(outcome.ok).toBe(true);
			const stored = await getResourceById(db, id);
			expect(stored?.editorialStatus).toBe("review");
			expect(stored?.knowledgeAreas?.map((a) => a.id)).toEqual(["area-b"]);
		});
	},
	30000,
);
