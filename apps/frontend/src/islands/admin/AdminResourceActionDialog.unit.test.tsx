import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Resource } from "../../lib/api-client.ts";
import {
	AdminResourceActionDialog,
	actionReasonRequirement,
	actionRequiresChecklist,
	bulkRequestIds,
	eligibleForAction,
} from "./AdminResourceActionDialog.tsx";

function resource(
	partial: Pick<Resource, "id" | "slug" | "title" | "editorialStatus"> &
		Partial<Resource>,
): Resource {
	return {
		description: "",
		language: "es",
		license: "cc-by",
		resourceType: "documento",
		keywords: null,
		author: "Ana Autora",
		publisher: null,
		createdBy: null,
		createdByName: "Ana Autora",
		createdAt: "2026-03-01T00:00:00.000Z",
		updatedAt: "2026-04-02T00:00:00.000Z",
		deletedAt: null,
		...partial,
	};
}

const inReview = resource({
	id: "r1",
	slug: "en-revision",
	title: "Pendiente",
	editorialStatus: "review",
});
const published = resource({
	id: "r2",
	slug: "publicado",
	title: "Publicado",
	editorialStatus: "published",
});

function renderDialog(
	props: Partial<Parameters<typeof AdminResourceActionDialog>[0]> = {},
): string {
	return renderToStaticMarkup(
		<AdminResourceActionDialog
			open
			action="published"
			resources={[inReview]}
			userRole="curator"
			onCancel={() => undefined}
			onConfirm={() => undefined}
			{...props}
		/>,
	);
}

describe("AdminResourceActionDialog (#718)", () => {
	test("publicar desde revisión pide la lista de comprobación", () => {
		const html = renderDialog();

		expect(actionRequiresChecklist([inReview], "published")).toBe(true);
		expect(html).toContain("Lista de comprobación");
		expect(html).toContain("metadatos");
		expect(html).toContain("Accesibilidad");
		expect(html).toContain("Pendiente");
	});

	test("publicar un borrador no pide lista", () => {
		const draft = resource({
			id: "r3",
			slug: "borrador",
			title: "Borrador",
			editorialStatus: "draft",
		});
		const html = renderDialog({ resources: [draft], userRole: "editor" });

		expect(actionRequiresChecklist([draft], "published")).toBe(false);
		expect(html).not.toContain("Lista de comprobación");
	});

	test("despublicar confirma la retirada del catálogo sin lista", () => {
		const html = renderDialog({ action: "archived", resources: [published] });

		expect(html).toContain("Despublicar");
		expect(html).toContain("volverá a estar oculto");
		expect(html).not.toContain("Lista de comprobación");
	});

	// #736: archivar un publicado exige motivo en la API; el diálogo lo pide
	// con la misma regla de transiciones, no con una copia en el frontend.
	test("despublicar pide el motivo obligatorio que exige la API", () => {
		expect(actionReasonRequirement([published], "archived", "curator")).toBe(
			"required",
		);
		expect(actionReasonRequirement([published], "archived", "author")).toBe(
			"none",
		);

		const html = renderDialog({ action: "archived", resources: [published] });
		expect(html).toContain('for="admin-resource-action-reason"');
		expect(html).toContain('id="admin-resource-action-reason"');
		expect(html).toContain("Obligatorio para despublicar");
	});

	test("publicar no pide motivo", () => {
		expect(actionReasonRequirement([inReview], "published", "curator")).toBe(
			"none",
		);
		expect(renderDialog()).not.toContain('id="admin-resource-action-reason"');
	});

	test("eliminar avisa de que es destructivo", () => {
		const html = renderDialog({ action: "delete", resources: [published] });

		expect(html).toContain("Eliminar recursos");
		expect(html).toContain("no se puede deshacer");
	});

	test("eligibleForAction sigue las reglas de rol y estado del servidor", () => {
		expect(
			eligibleForAction([inReview, published], "published", "curator"),
		).toEqual([inReview]);
		expect(eligibleForAction([published], "archived", "curator")).toEqual([
			published,
		]);
		expect(eligibleForAction([inReview], "published", "author")).toEqual([]);
	});

	test("solo se envían los recursos elegibles que anuncia el diálogo", () => {
		expect(
			bulkRequestIds([inReview, published], "published", "curator"),
		).toEqual([inReview.id]);
		// El borrado no filtra por transición: se envía toda la selección.
		expect(bulkRequestIds([inReview, published], "delete", "curator")).toEqual([
			inReview.id,
			published.id,
		]);
	});

	test("avisa de cuántos seleccionados no permiten la acción", () => {
		const html = renderDialog({
			resources: [inReview, published],
			userRole: "curator",
		});

		expect(html).toContain("Se aplicará a 1 de 2 recursos");
	});
});
