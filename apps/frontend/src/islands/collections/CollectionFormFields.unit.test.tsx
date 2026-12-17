import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { EMPTY_COLLECTION_METADATA } from "../../lib/collection-editor.ts";
import {
	CollectionMetadataFields,
	CollectionVisibilityField,
} from "./CollectionFormFields.tsx";

/** Etiqueta `<input>` del radio con ese valor, para mirar sus atributos. */
function radio(html: string, value: string): string {
	return (
		html.match(new RegExp(`<input[^>]*value="${value}"[^>]*/>`))?.[0] ?? ""
	);
}

describe("CollectionVisibilityField (#613)", () => {
	test("sin permiso, el dueño de una pública la ve deshabilitada en «Pública» y con nota", () => {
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

	test("con permiso, el equipo editorial la cambia y no hay nota", () => {
		const html = renderToStaticMarkup(
			<CollectionVisibilityField
				idPrefix="collection-edit"
				value="private"
				canChange
				onChange={() => undefined}
			/>,
		);
		expect(radio(html, "private")).toContain('checked=""');
		expect(html).not.toMatch(/<fieldset[^>]*disabled=""/);
		expect(html).not.toContain("visibility-note");
	});
});

describe("CollectionMetadataFields (#614, #646)", () => {
	test("reúne idioma, palabras clave, áreas y contexto educativo", () => {
		const html = renderToStaticMarkup(
			<CollectionMetadataFields
				idPrefix="collection-edit"
				metadata={EMPTY_COLLECTION_METADATA}
				setMetadata={() => undefined}
				catalog={null}
			/>,
		);
		expect(html).toContain("<legend>Detalles técnicos</legend>");
		expect(html).toContain('id="collection-edit-language"');
		expect(html).toContain("Sin indicar");
		expect(html).toContain("Palabras clave");
		expect(html).toContain("Áreas de conocimiento");
		expect(html).toContain("Una colección puede asociarse a varias categorías");
	});

	test("la leyenda se adapta a la sección de la página de edición", () => {
		const html = renderToStaticMarkup(
			<CollectionMetadataFields
				idPrefix="collection-edit"
				legend="Clasificación"
				metadata={EMPTY_COLLECTION_METADATA}
				setMetadata={() => undefined}
				catalog={null}
			/>,
		);
		expect(html).toContain("<legend>Clasificación</legend>");
	});
});
