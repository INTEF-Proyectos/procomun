import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
	type EditorialAction,
	EditorialActions,
	editorialActionsFor,
	validateEditorialActionInput,
} from "./EditorialActions.tsx";

function render(status: string, role: string, disabled = false): string {
	return renderToStaticMarkup(
		<EditorialActions
			status={status}
			role={role}
			onTransition={() => {}}
			disabled={disabled}
		/>,
	);
}

function labels(status: string, role: string): string[] {
	return editorialActionsFor(status, role).map((action) => action.label);
}

describe("EditorialActions — el editor publica directamente (#506)", () => {
	test("el editor no ve «Enviar a revisión» en un borrador", () => {
		const html = render("draft", "editor");

		expect(html).not.toContain("Enviar a revisión");
		expect(html).toContain("Publicar directamente");
	});

	test("el editor no tiene acciones sobre un recurso en revisión, publicado o archivado", () => {
		expect(render("review", "editor")).toBe("");
		expect(render("published", "editor")).toBe("");
		expect(render("archived", "editor")).toBe("");
	});

	test("los botones llevan type=button para no enviar el formulario", () => {
		expect(render("draft", "editor")).toContain('type="button"');
	});
});

describe("EditorialActions — bloqueo durante una operación (#657)", () => {
	test("con disabled se deshabilitan todos los botones", () => {
		const html = render("review", "curator", true);
		expect(html.match(/<button[^>]*disabled=""/g)).toHaveLength(4);
	});

	test("sin disabled siguen activos", () => {
		expect(render("draft", "editor")).not.toContain("disabled");
	});
});

describe("EditorialActions — los demás roles conservan sus acciones (#506)", () => {
	const expected: Record<string, Record<string, string[]>> = {
		reader: {
			draft: [],
			review: [],
			changes_requested: [],
			rejected: [],
			published: [],
			archived: [],
		},
		author: {
			draft: ["Enviar a revisión"],
			review: ["Retirar de revisión"],
			changes_requested: ["Reenviar a revisión", "Volver a borrador"],
			rejected: [],
			published: [],
			archived: [],
		},
		editor: {
			draft: ["Publicar directamente"],
			review: [],
			changes_requested: ["Volver a borrador"],
			rejected: [],
			published: [],
			archived: [],
		},
		curator: {
			draft: ["Publicar directamente"],
			review: [
				"Retirar de revisión",
				"Solicitar correcciones",
				"Rechazar",
				"Aprobar y publicar",
			],
			changes_requested: ["Volver a borrador"],
			rejected: [],
			published: ["Archivar"],
			archived: ["Restaurar a borrador"],
		},
		admin: {
			draft: ["Publicar directamente"],
			review: [
				"Retirar de revisión",
				"Solicitar correcciones",
				"Rechazar",
				"Aprobar y publicar",
			],
			changes_requested: ["Volver a borrador"],
			rejected: [],
			published: ["Archivar"],
			archived: ["Restaurar a borrador"],
		},
	};

	for (const [role, byStatus] of Object.entries(expected)) {
		for (const [status, actions] of Object.entries(byStatus)) {
			test(`${role} en ${status}: ${actions.join(", ") || "ninguna"}`, () => {
				expect(labels(status, role)).toEqual(actions);
			});
		}
	}

	test("el author ve «Enviar a revisión» y no «Publicar directamente»", () => {
		const html = render("draft", "author");

		expect(html).toContain("Enviar a revisión");
		expect(html).not.toContain("Publicar directamente");
	});

	test("sin rol conocido no hay acciones", () => {
		expect(render("draft", "desconocido")).toBe("");
		expect(render("estado-raro", "admin")).toBe("");
	});
});

describe("validateEditorialActionInput (#496)", () => {
	const base: EditorialAction = {
		to: "changes_requested",
		label: "Solicitar correcciones",
		icon: "edit_note",
		cssClass: "",
	};

	test("pedir correcciones exige motivo", () => {
		expect(
			validateEditorialActionInput({ ...base, reason: true }, {}),
		).toContain("motivo");
		expect(
			validateEditorialActionInput(
				{ ...base, reason: true },
				{ reason: "Falta la licencia de las imágenes" },
			),
		).toBeNull();
	});

	test("aprobar exige los tres criterios de la lista", () => {
		const approve = { ...base, to: "published", checklist: true };
		expect(validateEditorialActionInput(approve, {})).not.toBeNull();
		expect(
			validateEditorialActionInput(approve, {
				checklist: { metadata: true, license: true, accessibility: false },
			}),
		).not.toBeNull();
		expect(
			validateEditorialActionInput(approve, {
				checklist: { metadata: true, license: true, accessibility: true },
			}),
		).toBeNull();
	});
});
