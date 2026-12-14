import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AdminAnnouncementsSection } from "./AdminAnnouncementsSection.tsx";

describe("AdminAnnouncementsSection (#720)", () => {
	test("muestra el formulario del aviso con campos etiquetados", () => {
		const html = renderToStaticMarkup(<AdminAnnouncementsSection />);

		expect(html).toContain("Avisos de la página principal");
		expect(html).toContain('id="announcement-enabled"');
		expect(html).toContain('type="checkbox"');
		expect(html).toContain('for="announcement-title"');
		expect(html).toContain('id="announcement-title"');
		expect(html).toMatch(/maxlength="120"/i);
		expect(html).toContain('for="announcement-message"');
		expect(html).toContain('id="announcement-message"');
		expect(html).toMatch(/maxlength="500"/i);
		expect(html).toContain("<legend>Tipo de aviso</legend>");
		expect(html).toContain('name="announcement-variant"');
		expect(html).toContain("Informativo");
		expect(html).toContain("Advertencia");
		expect(html).toContain("Mantenimiento");
		expect(html).toContain("Guardar avisos");
	});

	test("la zona de estado se anuncia a los lectores de pantalla", () => {
		const html = renderToStaticMarkup(<AdminAnnouncementsSection />);
		expect(html).toContain('role="status"');
		expect(html).toContain('aria-live="polite"');
	});

	test("no deja guardar mientras carga la configuración", () => {
		const html = renderToStaticMarkup(<AdminAnnouncementsSection />);
		expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled/);
	});
});
