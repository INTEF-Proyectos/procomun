import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AdminKeywordsSection } from "./AdminKeywordsSection.tsx";
import { AdminSidebar } from "./AdminSidebar.tsx";

describe("AdminKeywordsSection (#721)", () => {
	test("renderiza el panel con filtros etiquetados", () => {
		const html = renderToStaticMarkup(<AdminKeywordsSection />);
		expect(html).toContain("Palabras clave");
		expect(html).toContain('for="keywords-search"');
		expect(html).toContain('for="keywords-status-filter"');
		expect(html).toContain("admin-table");
		expect(html).toContain("Cargando");
	});

	test("el menú lo muestra a curator y no a author", () => {
		const curator = renderToStaticMarkup(
			<AdminSidebar
				activeSection="dashboard"
				onSectionChange={() => {}}
				userRole="curator"
				userName="Curator"
			/>,
		);
		expect(curator).toContain("Palabras clave");

		const author = renderToStaticMarkup(
			<AdminSidebar
				activeSection="dashboard"
				onSectionChange={() => {}}
				userRole="author"
				userName="Author"
			/>,
		);
		expect(author).not.toContain("Palabras clave");
	});
});
