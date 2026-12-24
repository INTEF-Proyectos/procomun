import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AdminFaqSection, FaqEntryList } from "./AdminFaqSection.tsx";

const noop = () => undefined;

function render(entries: Parameters<typeof FaqEntryList>[0]["entries"]) {
	return renderToStaticMarkup(
		<FaqEntryList
			entries={entries}
			onMove={noop}
			onToggle={noop}
			onEdit={noop}
			onDelete={noop}
		/>,
	);
}

describe("AdminFaqSection (#807)", () => {
	const entries = [
		{ id: "a", question: "¿A?", answer: "<b>Uno</b>\nDos", published: true },
		{ id: "b", question: "¿B?", answer: "Tres", published: false },
	];

	test("cada acción nombra la pregunta a la que afecta", () => {
		const html = render(entries);
		for (const label of [
			"Subir «¿B?»",
			"Bajar «¿A?»",
			"Ocultar «¿A?»",
			"Publicar «¿B?»",
			"Editar «¿A?»",
			"Eliminar «¿B?»",
		]) {
			expect(html).toContain(`aria-label="${label}"`);
		}
		expect(html).toContain("Publicada");
		expect(html).toContain("Oculta");
	});

	test("la primera no sube y la última no baja", () => {
		const html = render(entries);
		const button = (id: string) =>
			html.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`))?.[0] ?? "";
		expect(button("faq-up-a")).toContain("disabled");
		expect(button("faq-down-a")).not.toContain("disabled");
		expect(button("faq-up-b")).not.toContain("disabled");
		expect(button("faq-down-b")).toContain("disabled");
	});

	test("la respuesta se pinta como texto", () => {
		expect(render(entries)).toContain("&lt;b&gt;Uno&lt;/b&gt;\nDos");
	});

	test("sin preguntas explica qué verá quien entre en la Ayuda", () => {
		expect(render([])).toContain("Todavía no hay preguntas frecuentes");
	});

	test("mientras carga hay región de estado y no se puede crear", () => {
		const html = renderToStaticMarkup(<AdminFaqSection />);
		expect(html).toContain("Preguntas frecuentes");
		expect(html).toContain('role="status"');
		expect(html).toMatch(/<button[^>]*id="faq-new"[^>]*disabled/);
	});
});
