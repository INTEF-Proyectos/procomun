import { describe, expect, test } from "bun:test";
import type {
	CatalogKeyword,
	CollectionRecord,
	Resource,
} from "./api-client.ts";
import {
	changedFields,
	collectionEditPath,
	collectionFormFromRecord,
	collectionMetadataFromRecord,
	coverImageUrlInvalid,
	createErrorMessage,
	editPayload,
	mergeResourceCandidates,
	metadataPayload,
	visibilityOf,
} from "./collection-editor.ts";

describe("metadataPayload (#614)", () => {
	test("envía los metadatos del alta", () => {
		expect(
			metadataPayload({
				language: "",
				keywords: [],
				areas: [],
				educational: [],
			}),
		).toEqual({
			language: null,
			keywordIds: [],
			knowledgeAreaIds: [],
			educationalAreas: [],
		});
		expect(
			metadataPayload({
				language: "ca",
				keywords: [{ id: "k1", label: "Uno" } as CatalogKeyword],
				areas: ["matematicas"],
				educational: [],
			}),
		).toMatchObject({
			language: "ca",
			keywordIds: ["k1"],
			knowledgeAreaIds: ["matematicas"],
		});
	});
});

describe("createErrorMessage (#614)", () => {
	test("muestra el motivo que da la API", () => {
		expect(
			createErrorMessage({
				error: "Alguna palabra clave no pertenece al catálogo",
			}),
		).toBe("Alguna palabra clave no pertenece al catálogo");
		expect(
			createErrorMessage({
				error: "Validación fallida",
				details: [{ field: "title", message: "El título es obligatorio" }],
			}),
		).toBe("El título es obligatorio");
		expect(createErrorMessage({})).toBe("Error al crear la coleccion.");
		expect(createErrorMessage(new TypeError("Failed to fetch"))).toBe(
			"Error al crear la coleccion.",
		);
		expect(createErrorMessage(null)).toBe("Error al crear la coleccion.");
	});
});

describe("changedFields (#623)", () => {
	test("al cambiar solo el título, el PATCH no lleva los demás campos", () => {
		const loaded = {
			title: "Título",
			description: "Descripción",
			language: "es" as string | null,
			keywordIds: ["k1"],
			knowledgeAreaIds: ["a1"],
			educationalAreas: [{ categoryId: "c1", optionId: null }],
		};
		expect(changedFields(loaded, { ...loaded, title: "Otro título" })).toEqual({
			title: "Otro título",
		});
		// Vaciar un campo se envía de forma explícita.
		const cleared: typeof loaded = {
			...loaded,
			language: null,
			keywordIds: [],
		};
		expect(changedFields(loaded, cleared)).toEqual({
			language: null,
			keywordIds: [],
		});
	});
});

describe("editPayload (review de #661)", () => {
	const form = {
		title: "Título",
		description: "Descripción",
		coverImageUrl: "",
		editorialStatus: "draft",
		visibility: "public" as const,
		isOrdered: false,
	};
	const metadata = { language: "", keywords: [], areas: [], educational: [] };

	test("quien no puede cambiar la visibilidad no la envía nunca", () => {
		const payload = editPayload(form, metadata, false);
		expect("visibility" in payload).toBe(false);
		expect(payload.title).toBe("Título");
	});

	test("curator y admin sí la envían", () => {
		expect(editPayload(form, metadata, true).visibility).toBe("public");
	});

	test("la portada se recorta y vacía se envía como null", () => {
		expect(
			editPayload(
				{ ...form, coverImageUrl: " https://example.org/portada.jpg " },
				metadata,
				false,
			).coverImageUrl,
		).toBe("https://example.org/portada.jpg");
		expect(
			editPayload({ ...form, coverImageUrl: "   " }, metadata, false)
				.coverImageUrl,
		).toBeNull();
	});
});

describe("coverImageUrlInvalid (#726)", () => {
	const saved = "https://example.org/portada.jpg";

	test("acepta http(s) y rutas de la plataforma", () => {
		expect(coverImageUrlInvalid("https://example.org/otra.jpg", saved)).toBe(
			false,
		);
		expect(coverImageUrlInvalid("http://example.org/otra.jpg", saved)).toBe(
			false,
		);
		expect(coverImageUrlInvalid("/uploads/portada.png", saved)).toBe(false);
	});

	test("un texto que no es URL se rechaza", () => {
		expect(coverImageUrlInvalid("esto no es una URL", saved)).toBe(true);
		expect(coverImageUrlInvalid("javascript:alert(1)", saved)).toBe(true);
		expect(coverImageUrlInvalid("//example.org/portada.jpg", saved)).toBe(true);
	});

	test("vaciar la portada es válido", () => {
		expect(coverImageUrlInvalid("", saved)).toBe(false);
		expect(coverImageUrlInvalid("   ", saved)).toBe(false);
	});

	test("el valor guardado no se revalida si no se toca", () => {
		// Una portada antigua con un formato que hoy no se acepta sigue
		// guardándose mientras nadie la modifique.
		const legacy = "portada.jpg";
		expect(coverImageUrlInvalid(legacy, legacy)).toBe(false);
		expect(coverImageUrlInvalid(`${legacy} `, legacy)).toBe(false);
	});
});

describe("mergeResourceCandidates (#575)", () => {
	const resource = (id: string) => ({ id, title: id }) as unknown as Resource;

	test("quita duplicados y excluidos", () => {
		const merged = mergeResourceCandidates(
			[
				[resource("a"), resource("b"), resource("enlazado")],
				[resource("b"), resource("c"), resource("d")],
			],
			new Set(["enlazado"]),
		);
		expect(merged.map((item) => item.id)).toEqual(["a", "b", "c", "d"]);
	});

	test("ocho resultados propios no ocultan el del catálogo público (#624)", () => {
		const own = Array.from({ length: 8 }, (_, i) => resource(`propio-${i}`));
		const merged = mergeResourceCandidates(
			[own, [resource("publico")]],
			new Set(),
		);
		expect(merged).toHaveLength(9);
		expect(merged.at(-1)?.id).toBe("publico");
	});

	test("vale con una sola lista cuando la otra búsqueda falla", () => {
		expect(
			mergeResourceCandidates([[resource("a")]], new Set()).map(
				(item) => item.id,
			),
		).toEqual(["a"]);
	});
});

describe("visibilityOf (#613)", () => {
	test("la que no dice nada se trata como privada", () => {
		expect(visibilityOf({ visibility: "public" })).toBe("public");
		expect(visibilityOf({ visibility: "private" })).toBe("private");
		expect(visibilityOf({})).toBe("private");
	});
});

describe("del registro al formulario de edición (#646)", () => {
	const row: CollectionRecord = {
		id: "col-1",
		slug: "coleccion",
		title: "Colección",
		description: "Descripción",
		coverImageUrl: "https://example.org/portada.jpg",
		editorialStatus: "review",
		visibility: "public",
		curatorId: "user-1",
		isOrdered: 1,
		language: "ca",
		catalogKeywords: [{ id: "k1", slug: "uno", label: "Uno" }],
		knowledgeAreas: [{ id: "a1", label: "Área", blockId: "b1", active: true }],
		educationalAreas: [{ categoryId: "primaria", optionId: null }],
	};

	test("el formulario parte de lo guardado", () => {
		expect(collectionFormFromRecord(row)).toEqual({
			title: "Colección",
			description: "Descripción",
			coverImageUrl: "https://example.org/portada.jpg",
			editorialStatus: "review",
			visibility: "public",
			isOrdered: true,
		});
	});

	test("la portada vacía y el orden ausente se normalizan", () => {
		expect(
			collectionFormFromRecord({
				...row,
				coverImageUrl: null,
				isOrdered: undefined,
				visibility: undefined,
			}),
		).toMatchObject({
			coverImageUrl: "",
			isOrdered: false,
			visibility: "private",
		});
	});

	test("los metadatos se convierten a las selecciones del editor", () => {
		expect(collectionMetadataFromRecord(row)).toEqual({
			language: "ca",
			keywords: [{ id: "k1", slug: "uno", label: "Uno" }],
			areas: ["a1"],
			educational: [{ categoryId: "primaria", optionIds: [] }],
		});
	});

	test("una colección sin metadatos parte vacía", () => {
		expect(
			collectionMetadataFromRecord({
				language: null,
				catalogKeywords: undefined,
				knowledgeAreas: undefined,
				educationalAreas: undefined,
			}),
		).toEqual({
			language: "",
			keywords: [],
			areas: [],
			educational: [],
		});
	});
});

describe("collectionEditPath", () => {
	test("lleva a la página propia de edición con el id de la colección", () => {
		expect(collectionEditPath("col-1")).toBe("/editar-coleccion?id=col-1");
	});
});
