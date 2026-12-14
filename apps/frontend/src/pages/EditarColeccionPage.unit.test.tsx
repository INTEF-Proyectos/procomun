import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type {
	CollectionRecord,
	CollectionResourceRecord,
	Resource,
	SessionUser,
} from "../lib/api-client.ts";
import {
	EMPTY_COLLECTION_FORM,
	EMPTY_COLLECTION_METADATA,
} from "../lib/collection-editor.ts";
import {
	type CollectionEditorProps,
	CollectionEditView,
} from "./EditarColeccionPage.tsx";

const collection: CollectionRecord = {
	id: "col-1",
	slug: "coleccion-de-matematicas",
	title: "Colección de Matemáticas",
	description: "Materiales para el aula de matemáticas.",
	coverImageUrl: "https://example.org/portada.jpg",
	editorialStatus: "draft",
	visibility: "public",
	curatorId: "user-1",
	curatorName: "Ana Curadora",
	isOrdered: 1,
	resourceCount: 1,
};

const owner: SessionUser = {
	id: "user-1",
	email: "ana@example.org",
	name: "Ana Curadora",
	role: "author",
};

const curator: SessionUser = { ...owner, id: "cur-1", role: "curator" };

const linked: CollectionResourceRecord = {
	resourceId: "res-1",
	position: 1,
	title: "Fracciones",
	slug: "fracciones",
	description: "Introducción a las fracciones",
	resourceType: "documento",
	language: "es",
	license: "cc-by",
	author: "Ana Curadora",
	editorialStatus: "published",
};

const candidate = {
	id: "res-2",
	title: "Decimales",
	description: "Introducción a los decimales",
	resourceType: "documento",
} as Resource;

function render(overrides: Partial<CollectionEditorProps> = {}): string {
	const props: CollectionEditorProps = {
		collection,
		user: owner,
		form: {
			...EMPTY_COLLECTION_FORM,
			title: collection.title,
			description: collection.description,
			coverImageUrl: collection.coverImageUrl ?? "",
			visibility: "public",
			isOrdered: true,
		},
		setForm: () => undefined,
		metadata: EMPTY_COLLECTION_METADATA,
		setMetadata: () => undefined,
		catalog: null,
		resources: [linked],
		resourceSearch: "",
		onResourceSearchChange: () => undefined,
		resourceResults: [candidate],
		resourceFeedback: { message: "", variant: "neutral" },
		busyAction: null,
		errorMessage: "",
		successMessage: "",
		onBack: () => undefined,
		onSubmit: () => undefined,
		onSearchResources: () => undefined,
		onAddResource: () => undefined,
		onRemoveResource: () => undefined,
		onReorder: () => undefined,
	};
	return renderToStaticMarkup(<CollectionEditView {...props} {...overrides} />);
}

describe("EditarColeccionPage (#646)", () => {
	test("organiza la edición en secciones, como la página de recurso", () => {
		const html = render();
		expect(html).toContain("Editar colección");
		expect(html).toContain("Datos de la colección");
		expect(html).toContain("Clasificación");
		expect(html).toContain("Recursos de la colección");
		expect(html).toContain("Acciones");
		expect(html).toContain("Publicación");
		expect(html).toContain("edit-grid");
		expect(html).toContain("edit-main");
		expect(html).toContain("edit-sidebar");
	});

	test("parte de los valores guardados y reutiliza los campos de metadatos", () => {
		const html = render();
		expect(html).toContain('value="Colección de Matemáticas"');
		expect(html).toContain("Materiales para el aula de matemáticas.");
		expect(html).toContain('value="https://example.org/portada.jpg"');
		expect(html).toContain('id="collection-edit-language"');
		expect(html).toContain('id="collection-edit-keywords"');
		expect(html).toContain('id="collection-edit-knowledgeAreaIds"');
		expect(html).toContain('id="collection-edit-add-category"');
	});

	test("el propietario sin rol de curación no cambia visibilidad ni estado editorial", () => {
		const html = render();
		expect(html).toMatch(/<fieldset[^>]*disabled=""/);
		expect(html).not.toContain('id="collection-edit-status"');
		expect(html).toContain("Enviar a revisión");
	});

	test("una colección privada no se puede enviar a revisión", () => {
		const html = render({
			collection: { ...collection, visibility: "private" },
			form: { ...EMPTY_COLLECTION_FORM, visibility: "private" },
		});
		expect(html).not.toContain("Enviar a revisión");
	});

	test("el curator cambia el estado editorial y la visibilidad", () => {
		const html = render({ user: curator });
		expect(html).toContain('id="collection-edit-status"');
		expect(html).not.toMatch(/<fieldset[^>]*disabled=""/);
	});

	test("lista los recursos enlazados y los candidatos con sus acciones", () => {
		const html = render();
		expect(html).toContain("Fracciones");
		expect(html).toContain("Decimales");
		expect(html).toContain("Subir");
		expect(html).toContain("Bajar");
		expect(html).toContain("Quitar");
		expect(html).toContain("Añadir");
		expect(html).toContain('id="collection-edit-ordered"');
	});

	test("muestra los avisos de error y de éxito", () => {
		const html = render({
			errorMessage: "No se pudo guardar",
			successMessage: "Cambios guardados",
		});
		expect(html).toContain("No se pudo guardar");
		expect(html).toContain("Cambios guardados");
	});
});
