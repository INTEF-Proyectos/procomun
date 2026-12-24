import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import {
	createFaqEntry,
	deleteFaqEntry,
	listFaqEntries,
	reorderFaqEntries,
	updateFaqEntry,
} from "./faq.ts";
import type { DrizzleDB } from "./shared.ts";

describe("repositorio de preguntas frecuentes (#807)", () => {
	const client = new PGlite();
	const db = drizzle(client, { schema }) as unknown as DrizzleDB;
	const ready = createTables(client);

	const add = (question: string, published = true) =>
		createFaqEntry(db, { question, answer: "Respuesta", published });
	const questions = async (opts?: { publishedOnly?: boolean }) =>
		(await listFaqEntries(db, opts)).map((entry) => entry.question);

	beforeEach(async () => {
		await ready;
		await client.exec("DELETE FROM faq_entries");
	});
	afterAll(() => client.close());

	test("cada pregunta nueva va al final, también tras borrar una", async () => {
		await add("A");
		const b = await add("B");
		await add("C");
		await deleteFaqEntry(db, b.id);
		await add("D");
		expect(await questions()).toEqual(["A", "C", "D"]);
	});

	test("publishedOnly deja fuera las ocultas y conserva el orden", async () => {
		await add("A");
		await add("B", false);
		await add("C");
		expect(await questions({ publishedOnly: true })).toEqual(["A", "C"]);
	});

	test("editar solo cambia lo recibido y no mueve la pregunta", async () => {
		const a = await add("A");
		await add("B");
		const saved = await updateFaqEntry(db, a.id, { published: false });
		expect(saved).toMatchObject({
			question: "A",
			answer: "Respuesta",
			published: false,
			position: a.position,
		});
		expect(await updateFaqEntry(db, "no-existe", { question: "X" })).toBeNull();
	});

	test("borrar dice si la pregunta existía", async () => {
		const a = await add("A");
		expect(await deleteFaqEntry(db, a.id)).toBe(true);
		expect(await deleteFaqEntry(db, a.id)).toBe(false);
	});

	test("reordenar exige la lista completa y si no coincide no cambia nada", async () => {
		const a = await add("A");
		const b = await add("B", false);
		const c = await add("C");
		const sorted = await reorderFaqEntries(db, [c.id, a.id, b.id]);
		expect(sorted?.map((entry) => entry.question)).toEqual(["C", "A", "B"]);

		for (const stale of [
			[a.id, b.id],
			[a.id, b.id, "borrada"],
			[a.id, b.id, c.id, "de-más"],
			[a.id, b.id, b.id],
		]) {
			expect(await reorderFaqEntries(db, stale)).toBeNull();
		}
		expect(await questions()).toEqual(["C", "A", "B"]);
	});
});
