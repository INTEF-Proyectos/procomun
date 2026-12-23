import { describe, expect, test } from "bun:test";
import {
	transitionReasonRequirement,
	transitionRequiresReviewChecklist,
} from "@procomun/db/editorial";
import { VALID_STATUSES } from "@procomun/db/validation";
import { renderToStaticMarkup } from "react-dom/server";
import {
	type EditorialAction,
	EditorialActions,
	editorialActionsFor,
	editorialTransitionOptions,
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

describe("editorialTransitionOptions — datos de la petición (#767)", () => {
	const roles = ["author", "editor", "curator", "admin"];
	const unchecked = { metadata: false, license: false, accessibility: false };
	const checked = { metadata: true, license: true, accessibility: true };

	function actionFor(status: string, to: string, role: string) {
		const action = editorialActionsFor(status, role).find((a) => a.to === to);
		if (!action) throw new Error(`${role} no tiene ${status} → ${to}`);
		return action;
	}

	test("cada acción pide el motivo y la lista que exige la tabla de transiciones", () => {
		for (const status of VALID_STATUSES) {
			for (const role of roles) {
				for (const action of editorialActionsFor(status, role)) {
					expect({ to: action.to, reason: action.reason }).toEqual({
						to: action.to,
						reason:
							transitionReasonRequirement(status, action.to) === "required",
					});
					expect(action.checklist).toBe(
						transitionRequiresReviewChecklist(status, action.to),
					);
				}
			}
		}
	});

	test("el author envía su borrador a revisión sin motivo ni lista", () => {
		expect(
			editorialTransitionOptions(actionFor("draft", "review", "author"), {
				reason: "texto que no se pide",
				checklist: checked,
			}),
		).toEqual({ options: {} });
	});

	test("pedir correcciones, rechazar y archivar exigen motivo de hasta 5000 caracteres", () => {
		for (const [status, to] of [
			["review", "changes_requested"],
			["review", "rejected"],
			["published", "archived"],
		] as const) {
			const action = actionFor(status, to, "curator");
			expect(
				editorialTransitionOptions(action, {
					reason: "  ",
					checklist: unchecked,
				}),
			).toEqual({ error: "El motivo es obligatorio" });
			expect(
				editorialTransitionOptions(action, {
					reason: "x".repeat(5001),
					checklist: unchecked,
				}),
			).toHaveProperty("error");
			expect(
				editorialTransitionOptions(action, {
					reason: "x".repeat(5000),
					checklist: unchecked,
				}),
			).toEqual({ options: { reason: "x".repeat(5000) } });
		}
	});

	test("aprobar envía la lista completa y no el motivo", () => {
		const approve = actionFor("review", "published", "curator");
		expect(
			editorialTransitionOptions(approve, { reason: "", checklist: unchecked }),
		).toHaveProperty("error");
		expect(
			editorialTransitionOptions(approve, {
				reason: "no se pide",
				checklist: checked,
			}),
		).toEqual({ options: { checklist: checked } });
	});

	test("retirar de revisión no pide motivo al creador", () => {
		const own = editorialActionsFor("review", "author", true).find(
			(action) => action.to === "draft",
		);
		if (!own) throw new Error("el creador no puede retirar");
		expect(
			editorialTransitionOptions(own, { reason: "", checklist: unchecked }),
		).toEqual({ options: {} });
	});

	// #496, 2026-12-22: same control for the curator who asked for the
	// corrections and for any other one.
	test("un curator que no es el creador ve «Volver a borrador» con motivo", () => {
		const html = render("changes_requested", "curator");
		expect(html.match(/<button/g)).toHaveLength(1);
		expect(html).toContain("Volver a borrador");
		expect(
			editorialTransitionOptions(
				actionFor("changes_requested", "draft", "curator"),
				{ reason: "El autor no responde", checklist: unchecked },
			),
		).toEqual({ options: { reason: "El autor no responde" } });
	});

	// #496, 2026-12-19: the editorial team gives a reason when it withdraws or
	// restores; the creator withdrawing their own submission does not.
	test("retirar exige motivo a curator y admin; restaurar, a todos", () => {
		for (const role of ["curator", "admin"]) {
			for (const status of ["review", "changes_requested", "archived"]) {
				const action = editorialActionsFor(status, role, false).find(
					(candidate) => candidate.to === "draft",
				);
				expect(action?.reason).toBe(true);
				expect(
					editorialTransitionOptions(action as EditorialAction, {
						reason: "   ",
						checklist: unchecked,
					}),
				).toEqual({ error: "El motivo es obligatorio" });
			}
		}
		expect(
			editorialActionsFor("archived", "admin", true).find(
				(action) => action.to === "draft",
			)?.reason,
		).toBe(true);
	});
});
