import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { AnnouncementConfig } from "../../lib/api-client.ts";
import { AnnouncementBanner } from "./AnnouncementBanner.tsx";

const enabled = (
	overrides: Partial<AnnouncementConfig> = {},
): AnnouncementConfig => ({
	enabled: true,
	title: "Mantenimiento programado",
	message: "El servicio no estará disponible esta noche.",
	variant: "maintenance",
	...overrides,
});

describe("AnnouncementBanner (#720)", () => {
	test("no pinta nada si el aviso está desactivado", () => {
		expect(
			renderToStaticMarkup(
				<AnnouncementBanner announcement={enabled({ enabled: false })} />,
			),
		).toBe("");
	});

	test("pinta título y mensaje dentro de una región etiquetada", () => {
		const html = renderToStaticMarkup(
			<AnnouncementBanner announcement={enabled()} />,
		);
		expect(html).toContain('class="home-announcement');
		expect(html).toContain("Mantenimiento programado");
		expect(html).toContain("El servicio no estará disponible esta noche.");
		expect(html).toContain("aria-labelledby=");
		expect(html).toContain("home-announcement-title");
		expect(html).toContain("Mantenimiento</span>");
	});

	test("escapa el contenido: nunca se inyecta HTML del aviso", () => {
		const html = renderToStaticMarkup(
			<AnnouncementBanner
				announcement={enabled({
					title: "<script>alert('título')</script>",
					message: 'Texto <img src=x onerror="alert(1)">',
				})}
			/>,
		);
		expect(html).not.toContain("<script>");
		expect(html).not.toContain("<img");
		expect(html).toContain("&lt;script&gt;");
		expect(html).toContain("&lt;img");
	});

	test("una variante desconocida cae en informativa", () => {
		const html = renderToStaticMarkup(
			<AnnouncementBanner
				announcement={enabled({
					variant: "peligro" as AnnouncementConfig["variant"],
				})}
			/>,
		);
		expect(html).toContain("home-announcement--info");
	});

	test("no pinta un aviso activo sin título o sin mensaje", () => {
		expect(
			renderToStaticMarkup(
				<AnnouncementBanner announcement={enabled({ title: "   " })} />,
			),
		).toBe("");
		expect(
			renderToStaticMarkup(
				<AnnouncementBanner announcement={enabled({ message: "" })} />,
			),
		).toBe("");
	});
});
