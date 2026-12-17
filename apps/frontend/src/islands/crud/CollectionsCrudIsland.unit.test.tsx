import { describe, expect, test } from "bun:test";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CollectionRecord } from "../../lib/api-client.ts";
import {
	buildCollectionColumns,
	CollectionsCrudIsland,
} from "./CollectionsCrudIsland.tsx";

function renderCell(node: ReactNode): string {
	return renderToStaticMarkup(node as ReactElement);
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

const editHref = (row: CollectionRecord) => `/editar-coleccion?id=${row.id}`;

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
			editHref,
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

	// #646: la edición deja de ser un modal y pasa a su página propia.
	test("el botón de editar enlaza a la página de edición de la colección", () => {
		const columns = buildCollectionColumns({
			editHref,
			onDelete: () => undefined,
		});
		const actions = columns.find((column) => column.id === "actions");
		const html = renderCell(actions?.cell(sample));
		expect(html).toContain('href="/editar-coleccion?id=col-1"');
		expect(html).toContain("Editar Coleccion de Matematicas");
		expect(html).toContain("admin-action-btn--edit");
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

	test("el listado muestra la visibilidad de cada colección (#613)", () => {
		const columns = buildCollectionColumns({
			editHref,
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
			editHref,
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

		expect(actionsHtml).toContain("Editar Coleccion de Matematicas");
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
});
