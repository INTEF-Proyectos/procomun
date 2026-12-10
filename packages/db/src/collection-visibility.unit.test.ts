import { describe, expect, test } from "bun:test";
import {
	canManageCollection,
	canSetCollectionVisibility,
	collectionDeleteError,
	collectionStatusChangeError,
	collectionVisibilityChangeError,
	isPublicCollection,
	validateCollection,
} from "./validation.ts";

// #613: colecciones privadas para cualquier usuario (ADR-0008, adenda
// 2026-12-01).
const ROLES = ["reader", "author", "editor", "curator", "admin"] as const;
const NON_CURATORS = ["reader", "author", "editor"] as const;

describe("isPublicCollection (#613)", () => {
	test("solo es pública si es pública y está publicada", () => {
		expect(
			isPublicCollection({
				visibility: "public",
				editorialStatus: "published",
			}),
		).toBe(true);
		expect(
			isPublicCollection({
				visibility: "private",
				editorialStatus: "published",
			}),
		).toBe(false);
		for (const editorialStatus of ["draft", "review", "archived"]) {
			expect(
				isPublicCollection({ visibility: "public", editorialStatus }),
			).toBe(false);
		}
		expect(isPublicCollection({ editorialStatus: "published" })).toBe(false);
	});
});

describe("canManageCollection con visibilidad (#613)", () => {
	test("el dueño gestiona la suya sea cual sea su rol, reader incluido", () => {
		for (const role of ROLES) {
			for (const visibility of ["private", "public"]) {
				expect(
					canManageCollection(
						{ id: "dueno", role },
						{ curatorId: "dueno", visibility, editorialStatus: "draft" },
					),
				).toBe(true);
			}
		}
	});

	test("el curator no gestiona una privada ajena en ningún estado", () => {
		for (const editorialStatus of [
			"draft",
			"review",
			"published",
			"archived",
		]) {
			expect(
				canManageCollection(
					{ id: "curator", role: "curator" },
					{ curatorId: "otro", visibility: "private", editorialStatus },
				),
			).toBe(false);
		}
	});

	test("el curator sigue gestionando las públicas ajenas que no son borrador", () => {
		expect(
			canManageCollection(
				{ id: "curator", role: "curator" },
				{ curatorId: "otro", visibility: "public", editorialStatus: "review" },
			),
		).toBe(true);
		expect(
			canManageCollection(
				{ id: "curator", role: "curator" },
				{ curatorId: "otro", visibility: "public", editorialStatus: "draft" },
			),
		).toBe(false);
	});

	test("el admin gestiona también las privadas ajenas", () => {
		expect(
			canManageCollection(
				{ id: "admin", role: "admin" },
				{ curatorId: "otro", visibility: "private", editorialStatus: "draft" },
			),
		).toBe(true);
	});

	test("quien no es curator no gestiona la ajena, aunque sea pública", () => {
		for (const role of NON_CURATORS) {
			expect(
				canManageCollection(
					{ id: "yo", role },
					{
						curatorId: "otro",
						visibility: "public",
						editorialStatus: "published",
					},
				),
			).toBe(false);
		}
	});
});

describe("canSetCollectionVisibility y collectionVisibilityChangeError (#613)", () => {
	test("solo curator y admin ponen la visibilidad", () => {
		for (const role of NON_CURATORS) {
			expect(canSetCollectionVisibility({ role })).toBe(false);
		}
		expect(canSetCollectionVisibility({ role: "curator" })).toBe(true);
		expect(canSetCollectionVisibility({ role: "admin" })).toBe(true);
	});

	test("quien no es curator no la cambia; mandar el mismo valor no es un cambio", () => {
		for (const role of NON_CURATORS) {
			expect(
				collectionVisibilityChangeError({ role }, "private", "public"),
			).toBeString();
			expect(
				collectionVisibilityChangeError({ role }, "public", "private"),
			).toBeString();
			expect(
				collectionVisibilityChangeError({ role }, "private", "private"),
			).toBeNull();
			expect(
				collectionVisibilityChangeError({ role }, "public", undefined),
			).toBeNull();
		}
		expect(
			collectionVisibilityChangeError({ role: "curator" }, "private", "public"),
		).toBeNull();
	});
});

describe("collectionDeleteError (#613)", () => {
	test("quien no es curator borra sus privadas, no sus públicas", () => {
		for (const role of NON_CURATORS) {
			expect(
				collectionDeleteError({ role }, { visibility: "private" }),
			).toBeNull();
			expect(
				collectionDeleteError({ role }, { visibility: "public" }),
			).toBeString();
		}
	});

	test("curator y admin borran lo que gestionan", () => {
		for (const role of ["curator", "admin"]) {
			for (const visibility of ["private", "public"]) {
				expect(collectionDeleteError({ role }, { visibility })).toBeNull();
			}
		}
	});
});

describe("collectionStatusChangeError con visibilidad (#613)", () => {
	test("quien no es curator no manda a revisión una privada", () => {
		for (const role of NON_CURATORS) {
			expect(
				collectionStatusChangeError({ role }, "draft", "review", "private"),
			).toBeString();
			// #575: la pública sí.
			expect(
				collectionStatusChangeError({ role }, "draft", "review", "public"),
			).toBeNull();
		}
		expect(
			collectionStatusChangeError(
				{ role: "curator" },
				"draft",
				"review",
				"private",
			),
		).toBeNull();
	});
});

describe("validateCollection con visibilidad (#613)", () => {
	test("rechaza un valor de visibilidad inventado", () => {
		const base = { title: "T", description: "D" };
		expect(validateCollection({ ...base, visibility: "public" }).valid).toBe(
			true,
		);
		const invalid = validateCollection({ ...base, visibility: "secreta" });
		expect(invalid.valid).toBe(false);
		expect(invalid.errors[0]?.field).toBe("visibility");
	});
});
