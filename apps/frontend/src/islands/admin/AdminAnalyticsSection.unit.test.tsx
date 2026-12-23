import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
	AdminAnalyticsSection,
	formatReportDate,
	reportQuery,
	resourceColumns,
} from "./AdminAnalyticsSection.tsx";

describe("AdminAnalyticsSection (#717)", () => {
	test("es una sección de Informes distinta de la de Denuncias", () => {
		const html = renderToStaticMarkup(<AdminAnalyticsSection />);
		expect(html).toContain("Informes");
		expect(html).toContain("Solo la administración puede verlas");
		expect(html).not.toContain("Denuncias de contenido");
	});

	test("ofrece los informes de recursos con todos sus filtros", () => {
		const html = renderToStaticMarkup(<AdminAnalyticsSection />);
		for (const label of [
			"Desde",
			"Hasta",
			"Licencia",
			"Tipo",
			"Etiqueta",
			"Colección",
		]) {
			expect(html).toContain(label);
		}
		expect(html).toContain("Exportar CSV");
		expect(html).toContain('aria-pressed="true"');
	});

	test("el informe de recursos muestra el nombre del tipo (#655)", () => {
		const column = resourceColumns().find(({ key }) => key === "type");
		for (const [resourceType, label] of [
			["guia-docente", "Guía docente"],
			["tipo-antiguo", "tipo-antiguo"],
			["", "Sin tipo"],
			["  ", "Sin tipo"],
			["\t\n", "Sin tipo"],
		]) {
			expect(column?.render({ resourceType } as never)).toBe(label as string);
		}
	});

	test("los filtros vacíos no viajan a la API", () => {
		expect(
			reportQuery({
				from: "2026-01-01",
				to: "",
				license: "cc-by",
				tag: "",
				collectionId: "",
				resourceType: "",
			}),
		).toEqual({ from: "2026-01-01", license: "cc-by" });
	});

	test("las fechas se muestran en español y los vacíos con guion", () => {
		expect(formatReportDate("2026-03-10T12:00:00.000Z")).toContain("2026");
		expect(formatReportDate(null)).toBe("—");
	});
});
