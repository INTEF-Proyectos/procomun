import { describe, expect, test } from "bun:test";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Resource, SessionUser } from "../../lib/api-client.ts";
import { url } from "../../lib/paths.ts";
import {
	ADMIN_RESOURCE_STATUS_FILTERS,
	AdminResourcesSection,
	buildAdminResourceColumns,
	buildAdminResourceListParams,
	EMPTY_ADMIN_RESOURCE_FILTERS,
	summarizeBulkDelete,
	summarizeBulkStatus,
} from "./AdminResourcesSection.tsx";

function resource(
	partial: Pick<Resource, "id" | "slug" | "title" | "editorialStatus"> &
		Partial<Resource>,
): Resource {
	return {
		description: "",
		language: "es",
		license: "cc-by",
		resourceType: "document",
		keywords: null,
		author: "Ana Autora",
		publisher: null,
		createdBy: null,
		createdByName: "Ana Autora",
		createdAt: "2026-03-01T00:00:00.000Z",
		updatedAt: "2026-04-02T00:00:00.000Z",
		deletedAt: null,
		...partial,
	};
}

function user(id: string, role: string): SessionUser {
	return { id, role, email: `${id}@example.org`, name: id };
}

const curator = user("curator-1", "curator");

function renderColumn(
	who: SessionUser,
	item: Resource,
	key: "title" | "actions" | "createdAt" | "status",
): string {
	const columns = buildAdminResourceColumns({
		user: who,
		busyAction: false,
		onDelete: () => undefined,
	});
	const column = columns.find((entry) => entry.key === key);
	if (!column) throw new Error(`falta la columna ${key}`);
	return renderToStaticMarkup(column.render(item) as ReactElement);
}

test("la columna de tipo muestra el nombre del catálogo (#655)", () => {
	const column = buildAdminResourceColumns({
		user: curator,
		onDelete: () => undefined,
	}).find(({ key }) => key === "type");
	const type = (resourceType: string | null) =>
		renderToStaticMarkup(
			column?.render({ resourceType } as Resource) as ReactElement,
		);
	expect(type("guia-docente")).toContain(">Guía docente<");
	expect(type("tipo-desconocido")).toContain(">tipo-desconocido<");
	for (const blank of [null, "", "  ", "\t\n"]) {
		expect(type(blank)).toBe(
			'<span class="type-badge type-badge--default">Sin tipo</span>',
		);
	}
});

describe("AdminResourcesSection — recursos archivados (#303)", () => {
	test("STATUS_FILTERS incluye el estado archived", () => {
		const values = ADMIN_RESOURCE_STATUS_FILTERS.map((f) => f.value);
		expect(values).toContain("archived");
		expect(
			ADMIN_RESOURCE_STATUS_FILTERS.find((f) => f.value === "archived")?.label,
		).toBe("Archivado");
	});

	test("el shell inicial expone la tarjeta Archivados y el filtro Archivado", () => {
		const html = renderToStaticMarkup(<AdminResourcesSection />);

		expect(html).toContain("Archivados");
		expect(html).toContain("Archivado");
		expect(html).toContain("admin-stat-icon--archived");
		expect(html).toMatch(/status=archived|value.*archived|Archivado/);
	});
});

describe("AdminResourcesSection — el curator abre el listado (#399)", () => {
	const inReview = resource({
		id: "res-review-001",
		slug: "en-revision",
		title: "Pendiente de revision",
		editorialStatus: "review",
	});
	const published = resource({
		id: "res-published-001",
		slug: "recurso-publicado",
		title: "Recurso publicado",
		editorialStatus: "published",
	});

	test("en revisión el título y la acción van al editor y se conserva eliminar", () => {
		const editHref = url(`editar?id=${inReview.id}`);
		const titleHtml = renderColumn(curator, inReview, "title");
		const actionsHtml = renderColumn(curator, inReview, "actions");

		expect(titleHtml).toContain(`href="${editHref}"`);
		expect(titleHtml).toContain(inReview.title);
		expect(actionsHtml).toContain(`href="${editHref}"`);
		expect(actionsHtml).toContain(`aria-label="Editar ${inReview.title}"`);
		expect(actionsHtml).toContain(`aria-label="Eliminar ${inReview.title}"`);
		expect(actionsHtml).toContain("<button");
		expect(actionsHtml).not.toContain("Solo lectura");
	});

	test("si no puede editar, el título y Solo lectura enlazan a la ficha y no hay span mudo", () => {
		for (const status of ["published", "draft", "archived"] as const) {
			const item = resource({
				id: `res-${status}`,
				slug: `slug-${status}`,
				title: `Titulo ${status}`,
				editorialStatus: status,
			});
			const viewHref = url(`recurso?slug=${item.slug}`);
			const titleHtml = renderColumn(curator, item, "title");
			const actionsHtml = renderColumn(curator, item, "actions");

			expect(actionsHtml).not.toMatch(/<span[^>]*>Solo lectura<\/span>/);
			expect(actionsHtml).toContain(`href="${viewHref}"`);
			expect(actionsHtml).toContain(">Solo lectura</a>");
			expect(actionsHtml).toContain(`aria-label="Solo lectura: ${item.title}"`);
			expect(titleHtml).toContain(`href="${viewHref}"`);
			expect(titleHtml).toContain(item.title);
			expect(titleHtml).not.toContain("editar?id=");
			expect(actionsHtml).not.toContain("editar?id=");
			expect(actionsHtml).not.toContain("Eliminar");
			expect(actionsHtml).not.toContain("<button");
		}
	});

	test("el curator edita lo que ha creado o curado, como canManageResource", () => {
		const own = resource({
			id: "res-own",
			slug: "propio",
			title: "Borrador propio",
			editorialStatus: "draft",
			createdBy: curator.id,
		});
		const curated = resource({
			id: "res-curated",
			slug: "curado",
			title: "Publicado que curó",
			editorialStatus: "published",
			assignedCuratorId: curator.id,
		});
		for (const item of [own, curated]) {
			const editHref = url(`editar?id=${item.id}`);
			expect(renderColumn(curator, item, "title")).toContain(
				`href="${editHref}"`,
			);
			const actionsHtml = renderColumn(curator, item, "actions");
			expect(actionsHtml).toContain(`aria-label="Editar ${item.title}"`);
			expect(actionsHtml).not.toContain("Solo lectura");
		}

		const otherCurator = resource({
			id: "res-other",
			slug: "de-otro",
			title: "Curado por otro",
			editorialStatus: "published",
			createdBy: "author-1",
			assignedCuratorId: "curator-2",
		});
		expect(renderColumn(curator, otherCurator, "actions")).toContain(
			">Solo lectura</a>",
		);
	});

	// #496 (2026-12-22): any curator can send it back to draft from its page.
	test("en correcciones pedidas por otro curator se abre para revisar, sin eliminar", () => {
		const item = resource({
			id: "res-changes",
			slug: "con-correcciones",
			title: "Con correcciones",
			editorialStatus: "changes_requested",
			createdBy: "author-1",
			assignedCuratorId: "curator-2",
		});
		const reviewHref = `href="${url(`editar?id=${item.id}`)}"`;
		const actionsHtml = renderColumn(curator, item, "actions");

		expect(renderColumn(curator, item, "title")).toContain(reviewHref);
		expect(actionsHtml).toContain(reviewHref);
		expect(actionsHtml).toContain(`aria-label="Revisar ${item.title}"`);
		expect(actionsHtml).not.toContain("<button");
		expect(actionsHtml).not.toContain("Editar");

		expect(renderColumn(user("editor-9", "editor"), item, "actions")).toContain(
			">Solo lectura</a>",
		);
	});

	test("un admin conserva editar y eliminar un recurso publicado", () => {
		const editHref = url(`editar?id=${published.id}`);
		const titleHtml = renderColumn(
			user("admin-1", "admin"),
			published,
			"title",
		);
		const actionsHtml = renderColumn(
			user("admin-1", "admin"),
			published,
			"actions",
		);

		expect(titleHtml).toContain(`href="${editHref}"`);
		expect(titleHtml).not.toContain("recurso?slug=");
		expect(actionsHtml).toContain(`href="${editHref}"`);
		expect(actionsHtml).toContain(`aria-label="Editar ${published.title}"`);
		expect(actionsHtml).toContain(`aria-label="Eliminar ${published.title}"`);
		expect(actionsHtml).not.toContain("Solo lectura");
	});
});

describe("AdminResourcesSection — filtros y acciones del panel (#718)", () => {
	test("buildAdminResourceListParams traduce los filtros y recorta la búsqueda", () => {
		const params = buildAdminResourceListParams(
			{
				search: "  fracciones  ",
				status: "review",
				validation: "validated",
				resourceType: "video",
				language: "es",
				license: "cc-by",
				authorEmail: "  ana@example.org ",
				createdFrom: "2026-01-01",
				createdTo: "2026-01-31",
			},
			2,
			10,
		);

		expect(params).toEqual({
			q: "fracciones",
			status: "review",
			validation: "validated",
			resourceType: "video",
			language: "es",
			license: "cc-by",
			authorEmail: "ana@example.org",
			createdFrom: "2026-01-01",
			createdTo: "2026-01-31",
			limit: 10,
			offset: 10,
		});
	});

	test("los filtros vacíos no viajan a la API", () => {
		expect(
			buildAdminResourceListParams(EMPTY_ADMIN_RESOURCE_FILTERS, 1, 10),
		).toEqual({ limit: 10, offset: 0 });
	});

	test("la columna de estado distingue los publicados con el sello (#806)", () => {
		const status = (
			partial: Pick<Resource, "editorialStatus" | "validatedAt">,
		) =>
			renderColumn(
				curator,
				resource({ id: "sello", slug: "sello", title: "Sello", ...partial }),
				"status",
			);
		const validatedAt = "2026-05-01T00:00:00.000Z";
		expect(status({ editorialStatus: "published", validatedAt })).toContain(
			"Validado",
		);
		expect(
			status({ editorialStatus: "published", validatedAt: null }),
		).not.toContain("Validado");
		expect(status({ editorialStatus: "archived", validatedAt })).not.toContain(
			"Validado",
		);
	});

	test("el listado pinta la columna de fecha de creación", () => {
		const html = renderColumn(
			curator,
			resource({
				id: "res-created",
				slug: "creado",
				title: "Creado en marzo",
				editorialStatus: "published",
				createdAt: "2026-03-01T00:00:00.000Z",
			}),
			"createdAt",
		);

		expect(html).toContain("2026");
		expect(html).toContain("mar");
	});

	test("el curator publica desde revisión y despublica desde publicado", () => {
		const inReview = resource({
			id: "res-review",
			slug: "en-revision",
			title: "Pendiente",
			editorialStatus: "review",
		});
		const published = resource({
			id: "res-published",
			slug: "publicado",
			title: "Publicado",
			editorialStatus: "published",
			assignedCuratorId: curator.id,
		});

		const reviewHtml = renderColumn(curator, inReview, "actions");
		expect(reviewHtml).toContain(`aria-label="Publicar ${inReview.title}"`);
		expect(reviewHtml).not.toContain(
			`aria-label="Despublicar ${inReview.title}"`,
		);

		const publishedHtml = renderColumn(curator, published, "actions");
		expect(publishedHtml).toContain(
			`aria-label="Despublicar ${published.title}"`,
		);
		expect(publishedHtml).not.toContain(
			`aria-label="Publicar ${published.title}"`,
		);
	});

	test("un author no ve publicar en su propio borrador", () => {
		const author = user("author-1", "author");
		const ownDraft = resource({
			id: "res-draft",
			slug: "borrador",
			title: "Mi borrador",
			editorialStatus: "draft",
			createdBy: author.id,
		});

		const html = renderColumn(author, ownDraft, "actions");
		expect(html).not.toContain("Publicar");
		expect(html).toContain(`aria-label="Editar ${ownDraft.title}"`);
	});

	test("un editor publica un borrador completo", () => {
		const editor = user("editor-1", "editor");
		const draft = resource({
			id: "res-draft-2",
			slug: "borrador-2",
			title: "Borrador del editor",
			editorialStatus: "draft",
			createdBy: editor.id,
		});

		expect(renderColumn(editor, draft, "actions")).toContain(
			`aria-label="Publicar ${draft.title}"`,
		);
	});

	test("el shell del panel expone los filtros nuevos", () => {
		const html = renderToStaticMarkup(<AdminResourcesSection />);

		expect(html).toContain("Tipo de recurso");
		expect(html).toContain("Idioma");
		expect(html).toContain("Licencia");
		expect(html).toContain("Correo del autor");
		expect(html).toContain("Creado desde");
		expect(html).toContain("Creado hasta");
	});
});

describe("resumen de las operaciones masivas (#718)", () => {
	const titles = { r1: "Fracciones", r2: "Ecosistemas" };

	test("el cambio de estado nombra lo que falló y por qué", () => {
		const message = summarizeBulkStatus(
			{
				results: [
					{ id: "r1", ok: true, status: "published" },
					{ id: "r2", ok: false, error: "Permisos insuficientes" },
				],
				succeeded: 1,
				failed: 1,
			},
			"published",
			titles,
		);

		expect(message).toContain("1 recurso publicado");
		expect(message).toContain("«Ecosistemas»");
		expect(message).toContain("Permisos insuficientes");
		expect(message).not.toContain("«Fracciones»");
	});

	test("el borrado nombra lo que falló y por qué", () => {
		const message = summarizeBulkDelete(
			{
				results: [
					{ id: "r1", ok: true },
					{ id: "r2", ok: false, error: "Recurso no encontrado" },
				],
				succeeded: 1,
				failed: 1,
			},
			titles,
		);

		expect(message).toContain("1 recurso eliminado");
		expect(message).toContain("«Ecosistemas»");
		expect(message).toContain("Recurso no encontrado");
	});

	test("sin título conocido usa el id y resume los fallos de más", () => {
		const results = Array.from({ length: 7 }, (_, index) => ({
			id: `x-${index}`,
			ok: false,
			error: "Error",
		}));
		const message = summarizeBulkStatus(
			{ results, succeeded: 0, failed: 7 },
			"published",
			{},
		);

		expect(message).toContain("x-0");
		expect(message).toContain("y 2 más");
	});
});
