import { describe, expect, test } from "bun:test";
import { moveFaqEntry } from "./faq.ts";

describe("moveFaqEntry (#807)", () => {
	const entries = ["a", "b", "c"].map((id) => ({ id }));

	test("sube o baja un puesto sin tocar la lista original", () => {
		expect(moveFaqEntry(entries, "b", "up")).toEqual(["b", "a", "c"]);
		expect(moveFaqEntry(entries, "b", "down")).toEqual(["a", "c", "b"]);
		expect(entries.map(({ id }) => id)).toEqual(["a", "b", "c"]);
	});

	test("devuelve null si no se puede mover", () => {
		expect(moveFaqEntry(entries, "a", "up")).toBeNull();
		expect(moveFaqEntry(entries, "c", "down")).toBeNull();
		expect(moveFaqEntry(entries, "x", "down")).toBeNull();
	});
});
