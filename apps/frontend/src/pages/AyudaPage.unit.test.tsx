import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import AyudaPage, { FaqAnswers } from "./AyudaPage.tsx";

describe("AyudaPage (#807)", () => {
	test("el apartado y su enlace del índice están desde el primer momento", () => {
		const html = renderToStaticMarkup(
			<MemoryRouter>
				<AyudaPage />
			</MemoryRouter>,
		);
		expect(html).toContain('id="faq"');
		expect(html).toContain('href="#faq"');
		expect(html).toContain("Cargando las preguntas frecuentes");
	});

	test("pinta las preguntas en orden y como texto, con sus saltos de línea", () => {
		const html = renderToStaticMarkup(
			<FaqAnswers
				faq={[
					{ id: "b", question: "¿B?", answer: "<i>Uno</i>\nDos" },
					{ id: "a", question: "¿A?", answer: "Tres" },
				]}
			/>,
		);
		expect(html).toContain("&lt;i&gt;Uno&lt;/i&gt;\nDos");
		expect(html.indexOf("¿B?")).toBeLessThan(html.indexOf("¿A?"));
	});

	test("avisa si no hay ninguna publicada o si falla la carga", () => {
		expect(renderToStaticMarkup(<FaqAnswers faq={[]} />)).toContain(
			"Ahora mismo no hay preguntas frecuentes publicadas",
		);
		expect(renderToStaticMarkup(<FaqAnswers faq="error" />)).toContain(
			"No se han podido cargar las preguntas frecuentes",
		);
	});
});
