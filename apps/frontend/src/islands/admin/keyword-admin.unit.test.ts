import { describe, expect, test } from "bun:test";
import type { AdminCatalogKeyword } from "../../lib/api-client.ts";
import {
	filterAdminKeywords,
	keywordDeleteBlocked,
	keywordDeleteMessage,
	keywordErrorMessage,
} from "./keyword-admin.ts";

const geometry: AdminCatalogKeyword = {
	id: "geometria",
	slug: "geometria",
	label: "Geometría",
	aliases: ["ángulos", "figuras"],
	retired: false,
	resources: 2,
	collections: 1,
	communities: 0,
	synonyms: 0,
};

const history: AdminCatalogKeyword = {
	...geometry,
	id: "historia",
	label: "Historia",
	aliases: [],
	retired: true,
	resources: 0,
	collections: 0,
};

const free: AdminCatalogKeyword = {
	...geometry,
	id: "temporal",
	label: "Temporal",
	aliases: ["borrador"],
	resources: 0,
	collections: 0,
};

describe("gestión del catálogo de palabras clave (#721)", () => {
	test("filtra por texto (denominación o alias) y estado, sin tildes", () => {
		const all = [geometry, history, free];
		expect(filterAdminKeywords(all, { q: "angulos", status: "all" })).toEqual([
			geometry,
		]);
		expect(filterAdminKeywords(all, { q: "", status: "retired" })).toEqual([
			history,
		]);
		expect(
			filterAdminKeywords(all, { q: "temporal", status: "active" }),
		).toEqual([free]);
		expect(filterAdminKeywords(all, { q: "zzz", status: "all" })).toEqual([]);
	});

	test("no se borra un término con asociaciones o sinónimos", () => {
		expect(keywordDeleteBlocked(geometry)).toBe(true);
		expect(keywordDeleteBlocked(history)).toBe(false);
		expect(keywordDeleteBlocked({ ...free, synonyms: 1 })).toBe(true);
		// Una comunidad también conserva la asociación: bloquea el borrado.
		expect(keywordDeleteBlocked({ ...free, communities: 1 })).toBe(true);
	});

	test("el mensaje de borrado explica cómo conservar el historial", () => {
		expect(keywordDeleteMessage(geometry)).toContain("2 recursos");
		expect(keywordDeleteMessage(geometry)).toContain("fusion");
		expect(keywordDeleteMessage({ ...free, communities: 1 })).toContain(
			"1 comunidades",
		);
		expect(keywordDeleteMessage(free)).toContain("¿Seguro");
	});

	test("extrae el error del servidor", () => {
		expect(keywordErrorMessage({ error: "Duplicada" }, "fallback")).toBe(
			"Duplicada",
		);
		expect(keywordErrorMessage(new Error("x"), "fallback")).toBe("fallback");
	});
});
