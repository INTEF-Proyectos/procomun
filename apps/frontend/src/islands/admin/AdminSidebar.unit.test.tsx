import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AdminSidebar } from "./AdminSidebar.tsx";

describe("AdminSidebar", () => {
	test("expone ayuda contextual para perfiles editoriales", () => {
		const html = renderToStaticMarkup(
			<AdminSidebar
				activeSection="dashboard"
				onSectionChange={() => undefined}
				userRole="author"
				userName="Autora"
			/>,
		);

		expect(html).toContain("Ayuda");
		expect(html).toContain("ayuda#publicar-recurso");
	});

	test("el administrador ve Informes y el curator no", () => {
		const adminHtml = renderToStaticMarkup(
			<AdminSidebar
				activeSection="dashboard"
				onSectionChange={() => undefined}
				userRole="admin"
				userName="Admin"
			/>,
		);
		expect(adminHtml).toContain("Informes");
		expect(adminHtml).toContain("Preguntas frecuentes");

		const curatorHtml = renderToStaticMarkup(
			<AdminSidebar
				activeSection="dashboard"
				onSectionChange={() => undefined}
				userRole="curator"
				userName="Curator"
			/>,
		);
		expect(curatorHtml).not.toContain("Informes");
		expect(curatorHtml).not.toContain("Preguntas frecuentes");
	});

	test("el botón del menú móvil controla el menú y nombra la sección actual (#817)", () => {
		const html = renderToStaticMarkup(
			<AdminSidebar
				activeSection="tags"
				onSectionChange={() => undefined}
				userRole="curator"
				userName="Curator"
			/>,
		);
		const toggle = html.match(/<button[^>]*admin-nav-toggle.*?<\/button>/)?.[0];

		expect(toggle).toContain('aria-expanded="false"');
		expect(toggle).toContain("Menú de administración");
		expect(toggle).toContain("Etiquetas");
		const menuId = toggle?.match(/aria-controls="([^"]+)"/)?.[1];
		expect(html).toContain(`<aside id="${menuId}"`);
		// Una sola lista para móvil y escritorio.
		expect(html.match(/<nav/g)).toHaveLength(1);
		expect(html.match(/aria-current="page"/g)).toHaveLength(1);
	});
});
