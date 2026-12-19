import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { EditorialTimelineEntry } from "../lib/api-client.ts";
import { aspectLabel, eventLabel, ReviewThread } from "./ReviewThread.tsx";

const base: EditorialTimelineEntry = {
	type: "event",
	id: "e1",
	actorId: "u1",
	actorRole: "curator",
	createdAt: "2026-12-14T08:00:00.000Z",
};

describe("eventLabel (#496)", () => {
	test("nombra la acción y el cambio de estado", () => {
		expect(
			eventLabel({
				...base,
				action: "request_changes",
				fromStatus: "review",
				toStatus: "changes_requested",
			}),
		).toBe("Correcciones solicitadas: En revisión → Correcciones solicitadas");
		expect(
			eventLabel({
				...base,
				action: "reject",
				fromStatus: "review",
				toStatus: "rejected",
			}),
		).toBe("Rechazado definitivamente: En revisión → Rechazado");
	});

	test("sin estado de destino no repite la flecha", () => {
		expect(
			eventLabel({
				...base,
				action: "submit",
				fromStatus: "draft",
				toStatus: "review",
			}),
		).toBe("Enviado a revisión: Borrador → En revisión");
	});

	test("una acción desconocida se muestra tal cual", () => {
		expect(
			eventLabel({
				...base,
				action: "inventada",
				fromStatus: "draft",
				toStatus: "draft",
			}),
		).toBe("inventada");
	});
});

describe("aspectLabel (#496)", () => {
	test("traduce los aspectos conocidos", () => {
		expect(aspectLabel("accessibility")).toBe("Accesibilidad");
		expect(aspectLabel("license")).toBe("Licencia");
		expect(aspectLabel(null)).toBe("");
		expect(aspectLabel("inventado")).toBe("inventado");
	});
});

describe("ReviewThread (#496)", () => {
	test("muestra el título accesible y el estado de carga antes de consultar", () => {
		const html = renderToStaticMarkup(<ReviewThread resourceId="r1" />);
		expect(html).toContain("Revisión editorial");
		expect(html).toContain("Cargando el hilo de revisión");
	});
});
