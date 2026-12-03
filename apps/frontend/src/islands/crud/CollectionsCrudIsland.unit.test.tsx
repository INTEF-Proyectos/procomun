import { describe, expect, test } from "bun:test";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type {
	CatalogKeyword,
	CollectionRecord,
	Resource,
} from "../../lib/api-client.ts";
import {
	buildCollectionColumns,
	CollectionsCrudIsland,
	CollectionVisibilityField,
	changedFields,
	createErrorMessage,
	editPayload,
	mergeResourceCandidates,
	metadataPayload,
} from "./CollectionsCrudIsland.tsx";

function renderCell(node: ReactNode): string {
	return renderToStaticMarkup(node as ReactElement);
}

/** Etiqueta `<input>` del radio con ese valor, para mirar sus atributos. */
function radio(html: string, value: string): string {
	return (
		html.match(new RegExp(`<input[^>]*value="${value}"[^>]*/>`))?.[0] ?? ""
	);
}

const sample: CollectionRecord = {
	id: "col-1",
	slug: "coleccion-de-matematicas",
	title: "Coleccion de Matematicas",
	description:
		"Una descripcion bastante larga que no deberia forzar el ancho de la tabla en escritorio y se trunca con elipsis",
	coverImageUrl:
		"https://cdn.example.com/very/long/path/to/cover/image/matematicas-portada.jpg",
	editorialStatus: "published",
	visibility: "public",
	curatorId: "user-1",
	isOrdered: 0,
	resourceCount: 12,
	curatorName: "Ana Curadora",
	createdAt: new Date("2026-01-01"),
	updatedAt: new Date("2026-06-01"),
};

describe("CollectionsCrudIsland", () => {
	test("renderiza el shell inicial de colecciones", () => {
		const html = renderToStaticMarkup(<CollectionsCrudIsland />);

		expect(html).toContain("Nueva coleccion");
		expect(html).toContain("Cargando");
		expect(html).toContain("Título o descripción");
		expect(html).toContain("Crear coleccion");
		expect(html).toContain("No hay colecciones para los filtros actuales.");
		expect(html).toContain("admin-inline-form");
		expect(html).toContain("admin-table");
	});

	test("el propietario sin colecciones ve un aviso en lugar de «filtros actuales» (revisión de #624)", () => {
		const html = renderToStaticMarkup(
			<CollectionsCrudIsland user={{ id: "user-1", role: "author" }} />,
		);
		expect(html).toContain("Todavía no tienes colecciones.");
		// #613: el aviso ya no habla solo de los itinerarios importados.
		expect(html).toContain("Crea una");
		expect(html).not.toContain("No hay colecciones para los filtros actuales.");
	});

	// #613: el alta ya es para todos; el borrado, solo de las privadas propias.
	test("quien no es curator crea colecciones y solo borra sus privadas", () => {
		const user = { id: "user-1", role: "editor" };
		const html = renderToStaticMarkup(<CollectionsCrudIsland user={user} />);
		expect(html).toContain("Nueva coleccion");
		const columns = buildCollectionColumns({
			busyLoadEdit: false,
			onEdit: () => undefined,
			onDelete: () => undefined,
			user,
		});
		const actions = columns.find((column) => column.id === "actions");
		expect(renderCell(actions?.cell(sample))).toContain("Editar");
		expect(renderCell(actions?.cell(sample))).not.toContain("Eliminar");
		expect(
			renderCell(actions?.cell({ ...sample, curatorId: "otro" })),
		).not.toContain("Editar");
		expect(
			renderCell(actions?.cell({ ...sample, visibility: "private" })),
		).toContain("Eliminar");
	});

	test("el reader ve el campo «Visibilidad» deshabilitado en «Privada», con su nota (#613)", () => {
		const html = renderToStaticMarkup(
			<CollectionsCrudIsland user={{ id: "lector", role: "reader" }} />,
		);
		expect(html).toContain("Nueva coleccion");
		expect(html).toContain("<legend>Visibilidad</legend>");
		expect(html).toContain(
			"Solo el equipo editorial puede hacer pública una colección",
		);
		expect(html).toMatch(
			/<fieldset[^>]*aria-describedby="collection-create-visibility-note"[^>]*disabled=""/,
		);
		expect(radio(html, "private")).toContain('checked=""');
	});

	test("el curator elige la visibilidad en el alta (#613)", () => {
		const html = renderToStaticMarkup(
			<CollectionsCrudIsland user={{ id: "cur", role: "curator" }} />,
		);
		expect(html).toContain("<legend>Visibilidad</legend>");
		expect(html).not.toMatch(/<fieldset[^>]*disabled=""/);
		expect(html).not.toContain(
			"Solo el equipo editorial puede hacer pública una colección",
		);
	});

	test("en la edición, el dueño de una pública la ve deshabilitada en «Pública» (#613)", () => {
		const html = renderToStaticMarkup(
			<CollectionVisibilityField
				idPrefix="collection-edit"
				value="public"
				canChange={false}
				onChange={() => undefined}
			/>,
		);
		expect(radio(html, "public")).toContain('checked=""');
		expect(html).toMatch(/<fieldset[^>]*disabled=""/);
		expect(html).toContain('id="collection-edit-visibility-note"');
		expect(html).toContain("Privada");
		expect(html).toContain("Pública");
	});

	test("el listado muestra la visibilidad de cada colección (#613)", () => {
		const columns = buildCollectionColumns({
			busyLoadEdit: false,
			onEdit: () => undefined,
			onDelete: () => undefined,
		});
		const visibility = columns.find((column) => column.id === "visibility");
		expect(renderCell(visibility?.cell(sample))).toContain("Pública");
		expect(
			renderCell(visibility?.cell({ ...sample, visibility: "private" })),
		).toContain("Privada");
	});

	test("celdas compactas: tipografía, truncado accesible y acciones con aria-label (#304)", () => {
		const columns = buildCollectionColumns({
			busyLoadEdit: false,
			onEdit: () => undefined,
			onDelete: () => undefined,
		});

		const byId = Object.fromEntries(columns.map((c) => [c.id, c]));
		const titleHtml = renderCell(byId.title?.cell(sample));
		const descHtml = renderCell(byId.description?.cell(sample));
		const coverHtml = renderCell(byId.cover?.cell(sample));
		const actionsHtml = renderCell(byId.actions?.cell(sample));

		expect(titleHtml).toContain("admin-collection-title");
		expect(titleHtml).toContain("admin-collection-meta");
		expect(titleHtml).toContain("Coleccion de Matematicas");
		expect(titleHtml).toContain("Ana Curadora");

		expect(descHtml).toContain("admin-collection-ellipsis");
		expect(descHtml).toContain('title="');
		expect(descHtml).toContain(sample.description);

		expect(coverHtml).toContain("admin-collection-cover");
		expect(coverHtml).toContain("Con portada");
		// URL completa solo en title (accesible), no como texto visible de celda
		expect(coverHtml).toContain(`title="${sample.coverImageUrl}"`);
		expect(coverHtml).toMatch(/>Con portada</);

		expect(actionsHtml).toContain(
			'aria-label="Editar Coleccion de Matematicas"',
		);
		expect(actionsHtml).toContain(
			'aria-label="Eliminar Coleccion de Matematicas"',
		);
		expect(actionsHtml).toContain("admin-action-btn--edit");
		expect(actionsHtml).toContain("admin-action-btn--delete");
		expect(byId.description?.className).toContain(
			"admin-collection-cell--clamp",
		);
		expect(byId.cover?.className).toContain("admin-collection-cell--clamp");
	});

	test("el alta muestra los controles de catalogación (#614)", () => {
		const html = renderToStaticMarkup(<CollectionsCrudIsland />);

		expect(html).toContain('id="collection-create-language"');
		expect(html).toContain("Detalles técnicos");
		// La ayuda es la de colecciones, no la regla de publicación de recursos.
		expect(html).toContain("Una colección puede asociarse");
		expect(html).not.toContain("enviar a revisión o publicar");
	});

	test("metadataPayload envía los metadatos del alta (#614)", () => {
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

	test("createErrorMessage muestra el motivo que da la API (#614)", () => {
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

	test("al cambiar solo el título, el PATCH no lleva los demás campos (#623)", () => {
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
