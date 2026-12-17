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
	collectionBackTarget,
	collectionLoadOutcome,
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
		resourcesStatus: "ready",
		onRetryResources: () => undefined,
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

	test("un fallo al cargar los recursos se avisa y ofrece reintentar", () => {
		const html = render({ resourcesStatus: "error", resources: [] });
		expect(html).toContain(
			"No se han podido cargar los recursos de la colección.",
		);
		expect(html).toContain("Reintentar");
		expect(html).not.toContain(
			"La colección todavía no tiene recursos asociados.",
		);
	});

	test("una respuesta correcta sin recursos sí anuncia la colección vacía", () => {
		const html = render({ resourcesStatus: "ready", resources: [] });
		expect(html).toContain("La colección todavía no tiene recursos asociados.");
		expect(html).not.toContain("Reintentar");
	});

	test("un fallo al refrescar conserva los recursos ya cargados", () => {
		// Tras reordenar correctamente, la recarga puede fallar: los datos
		// anteriores siguen en memoria y no deben desaparecer (#646).
		const html = render({ resourcesStatus: "error", resources: [linked] });
		expect(html).toContain("Fracciones");
		expect(html).toContain(
			"No se ha podido actualizar la lista de recursos. Se muestran los datos anteriores.",
		);
		expect(html).toContain("Reintentar");
		expect(html).not.toContain(
			"La colección todavía no tiene recursos asociados.",
		);
	});

	test("mientras cargan los recursos no se anuncia la colección como vacía", () => {
		const html = render({ resourcesStatus: "loading", resources: [] });
		expect(html).not.toContain(
			"La colección todavía no tiene recursos asociados.",
		);
	});

	test("una portada modificada que no es URL se marca con su mensaje", () => {
		const html = render({
			form: {
				...EMPTY_COLLECTION_FORM,
				title: collection.title,
				description: collection.description,
				coverImageUrl: "esto no es una URL",
			},
		});
		expect(html).toContain('id="collection-edit-cover-error"');
		expect(html).toContain(
			"La portada tiene que ser una dirección http(s) o una ruta de la plataforma.",
		);
		expect(html).toContain('aria-invalid="true"');
		expect(html).toContain('aria-describedby="collection-edit-cover-error"');
	});

	test("la portada guardada o vacía no se marca", () => {
		expect(render()).not.toContain("collection-edit-cover-error");
		expect(
			render({
				collection: { ...collection, coverImageUrl: null },
				form: { ...EMPTY_COLLECTION_FORM, coverImageUrl: "" },
			}),
		).not.toContain("collection-edit-cover-error");
	});

	test("el estado editorial queda bloqueado mientras se guarda", () => {
		const selectTag = (html: string) =>
			html.match(/<select[^>]*id="collection-edit-status"[^>]*>/)?.[0] ?? "";
		expect(selectTag(render({ user: curator, busyAction: "edit" }))).toContain(
			"disabled",
		);
		expect(selectTag(render({ user: curator }))).not.toContain("disabled");
	});
});

describe("collectionLoadOutcome (#646)", () => {
	const base = {
		sessionFailed: false,
		user: owner,
		collectionFailed: false,
		collection,
	};

	test("un fallo temporal al cargar la colección no se confunde con permisos", () => {
		expect(
			collectionLoadOutcome({
				...base,
				collectionFailed: true,
				collection: null,
			}),
		).toEqual({ state: "load-error" });
	});

	test("una colección inexistente o sin permiso sigue siendo notfound", () => {
		expect(collectionLoadOutcome({ ...base, collection: null })).toEqual({
			state: "notfound",
		});
		expect(
			collectionLoadOutcome({ ...base, user: { ...owner, id: "otra" } }),
		).toEqual({ state: "notfound" });
	});

	test("un fallo de sesión es temporal, no falta de sesión", () => {
		expect(
			collectionLoadOutcome({ ...base, sessionFailed: true, user: null }),
		).toEqual({ state: "load-error" });
	});

	test("sin sesión pide iniciar sesión", () => {
		expect(collectionLoadOutcome({ ...base, user: null })).toEqual({
			state: "auth",
		});
	});

	test("con sesión y colección gestionable está listo", () => {
		expect(collectionLoadOutcome(base)).toEqual({
			state: "ready",
			user: owner,
			collection,
		});
	});
});

describe("collectionBackTarget (#646)", () => {
	const origin = "https://procomun.example";

	test("una navegación dentro de la aplicación vuelve atrás", () => {
		expect(
			collectionBackTarget({ origin, historyState: { idx: 3 }, referrer: "" }),
		).toBe("history");
	});

	test("una pestaña nueva abierta directamente va al listado", () => {
		expect(
			collectionBackTarget({
				origin,
				historyState: { idx: 0 },
				referrer: "",
				navigationIndex: 1,
				navigationEntries: [
					{ url: "about:blank" },
					{ url: `${origin}/editar-coleccion?id=c1` },
				],
			}),
		).toBe("collections");
	});

	test("una pestaña nueva desde Procomún va al listado aunque el referente sea del sitio", () => {
		// La pestaña nueva tiene un solo registro en el historial: el editor.
		// El referente apunta a la página de origen, pero no hay a dónde volver.
		expect(
			collectionBackTarget({
				origin,
				historyState: { idx: 0 },
				referrer: `${origin}/perfil?tab=collections`,
				navigationIndex: 0,
				navigationEntries: [{ url: `${origin}/editar-coleccion?id=c1` }],
			}),
		).toBe("collections");
	});

	test("sin Navigation API, una pestaña nueva sin historial va al listado", () => {
		// Fallback seguro: history.length === 1 no deja dudas de que no hay
		// entrada anterior, aunque el referente sea de Procomún.
		expect(
			collectionBackTarget({
				origin,
				historyState: null,
				referrer: `${origin}/perfil?tab=collections`,
				historyLength: 1,
			}),
		).toBe("collections");
		expect(
			collectionBackTarget({
				origin,
				historyState: null,
				referrer: `${origin}/perfil?tab=collections`,
				historyLength: 2,
			}),
		).toBe("history");
	});

	test("tras una carga completa vuelve si la entrada anterior es de Procomún", () => {
		expect(
			collectionBackTarget({
				origin,
				historyState: { idx: 0 },
				referrer: `${origin}/perfil?tab=collections`,
				navigationIndex: 2,
				navigationEntries: [
					{ url: `${origin}/` },
					{ url: `${origin}/perfil?tab=collections` },
					{ url: `${origin}/editar-coleccion?id=c1` },
				],
			}),
		).toBe("history");
	});

	test("sin Navigation API usa el referente: externo o vacío va al listado", () => {
		expect(
			collectionBackTarget({ origin, historyState: null, referrer: "" }),
		).toBe("collections");
		expect(
			collectionBackTarget({
				origin,
				historyState: null,
				referrer: "https://example.org/otra-pagina",
			}),
		).toBe("collections");
		expect(
			collectionBackTarget({
				origin,
				historyState: null,
				referrer: `${origin}/colecciones`,
			}),
		).toBe("history");
	});
});
