import { describe, expect, test } from "bun:test";
import {
	allowedEditorialActions,
	canAccessReviewThread,
	MAX_REVIEW_COMMENT_LENGTH,
	MAX_REVIEW_REASON_LENGTH,
	transitionReasonRequirement,
	transitionRequiresReviewChecklist,
	validateArchiveResolution,
	validateOptionalReviewReason,
	validateReviewChecklist,
	validateReviewComment,
	validateReviewReason,
} from "./editorial.ts";
import {
	canManageResource,
	canReviewResource,
	RESOURCE_IN_REVIEW_EDIT_MESSAGE,
	RESOURCE_REVIEW_ONLY_MESSAGE,
	resourceEditLockError,
	validateEditorialTransition,
} from "./validation.ts";

// Flujo de revisión editorial (#496, ADR-0049 y su adenda 2026-12-14):
// exclusivo del rol `author` para enviar y reenviar, con correcciones
// motivadas, rechazo definitivo y hilo privado.

describe("validateEditorialTransition", () => {
	const creator = { userId: "u1", createdBy: "u1" };
	const otherAuthor = { userId: "u2", createdBy: "u1" };

	test("solo el author creador envía a revisión", () => {
		expect(
			validateEditorialTransition("draft", "review", "author", creator).valid,
		).toBe(true);
		expect(
			validateEditorialTransition("draft", "review", "editor", creator).valid,
		).toBe(false);
		expect(
			validateEditorialTransition("draft", "review", "curator", creator).valid,
		).toBe(false);
		expect(
			validateEditorialTransition("draft", "review", "admin", creator).valid,
		).toBe(false);
	});

	test("un author no envía el recurso de otra persona", () => {
		const result = validateEditorialTransition(
			"draft",
			"review",
			"author",
			otherAuthor,
		);
		expect(result.valid).toBe(false);
		expect(result.errors[0]?.field).toBe("status");
	});

	test("el author reenvía tras las correcciones y el editor no", () => {
		expect(
			validateEditorialTransition(
				"changes_requested",
				"review",
				"author",
				creator,
			).valid,
		).toBe(true);
		expect(
			validateEditorialTransition(
				"changes_requested",
				"review",
				"editor",
				creator,
			).valid,
		).toBe(false);
	});

	// Review de #729: un cambio de rol (author → editor) no puede dejar el
	// recurso atrapado en correcciones. La salida a borrador existe para todos
	// los roles que gestionan el recurso; el reenvío sigue siendo del author.
	test("en correcciones el editor creador vuelve a borrador pero no reenvía", () => {
		expect(
			validateEditorialTransition(
				"changes_requested",
				"draft",
				"editor",
				creator,
			).valid,
		).toBe(true);
		expect(
			validateEditorialTransition(
				"changes_requested",
				"review",
				"editor",
				creator,
			).valid,
		).toBe(false);
		expect(
			validateEditorialTransition("changes_requested", "draft", "admin", {
				userId: "u9",
				createdBy: "u1",
			}).valid,
		).toBe(true);
	});

	test("curator y admin piden correcciones, rechazan y aprueban", () => {
		for (const role of ["curator", "admin"]) {
			for (const to of ["changes_requested", "rejected", "published"]) {
				expect(validateEditorialTransition("review", to, role).valid).toBe(
					true,
				);
			}
		}
	});

	test("un author no decide sobre su propia revisión", () => {
		for (const to of ["changes_requested", "rejected", "published"]) {
			expect(
				validateEditorialTransition("review", to, "author", creator).valid,
			).toBe(false);
		}
	});

	test("el rechazo es definitivo: ningún rol vuelve a enviarlo", () => {
		for (const role of ["author", "editor", "curator", "admin"]) {
			expect(
				validateEditorialTransition("rejected", "review", role, creator).valid,
			).toBe(false);
			expect(
				validateEditorialTransition("rejected", "draft", role, creator).valid,
			).toBe(false);
		}
	});
});

describe("requisitos de cada transición", () => {
	test("motivo obligatorio al pedir correcciones, rechazar y archivar", () => {
		expect(transitionReasonRequirement("review", "changes_requested")).toBe(
			"required",
		);
		expect(transitionReasonRequirement("review", "rejected")).toBe("required");
		expect(transitionReasonRequirement("published", "archived")).toBe(
			"required",
		);
		expect(transitionReasonRequirement("draft", "review")).toBe("none");
	});

	// #496, 2026-12-19: withdrawing is optional only for the creator; restoring
	// an archived resource needs a reason from everyone.
	test("retirar: opcional para el creador y obligatorio para el resto", () => {
		for (const from of ["review", "changes_requested"]) {
			expect(transitionReasonRequirement(from, "draft", true)).toBe("optional");
			expect(transitionReasonRequirement(from, "draft", false)).toBe(
				"required",
			);
			expect(transitionReasonRequirement(from, "draft")).toBe("required");
		}
	});

	test("restaurar un archivado exige motivo a todos, también al creador", () => {
		expect(transitionReasonRequirement("archived", "draft", false)).toBe(
			"required",
		);
		expect(transitionReasonRequirement("archived", "draft", true)).toBe(
			"required",
		);
	});

	test("el creador no relaja las decisiones que exigen motivo", () => {
		expect(transitionReasonRequirement("published", "archived", true)).toBe(
			"required",
		);
	});

	test("lista de comprobación obligatoria al aprobar y publicar", () => {
		expect(transitionRequiresReviewChecklist("review", "published")).toBe(true);
		expect(transitionRequiresReviewChecklist("draft", "published")).toBe(false);
	});

	test("validateReviewReason", () => {
		expect(validateReviewReason("  ").valid).toBe(false);
		expect(validateReviewReason(undefined).valid).toBe(false);
		expect(
			validateReviewReason("x".repeat(MAX_REVIEW_REASON_LENGTH + 1)).valid,
		).toBe(false);
		expect(
			validateReviewReason("Falta la licencia de las imágenes").valid,
		).toBe(true);
	});

	test("validateOptionalReviewReason: vacío vale, pero el texto largo no", () => {
		expect(validateOptionalReviewReason(undefined).valid).toBe(true);
		expect(validateOptionalReviewReason(null).valid).toBe(true);
		expect(validateOptionalReviewReason("   ").valid).toBe(true);
		expect(validateOptionalReviewReason("Motivo breve").valid).toBe(true);
		expect(validateOptionalReviewReason(42).valid).toBe(false);
		const tooLong = validateOptionalReviewReason(
			"x".repeat(MAX_REVIEW_REASON_LENGTH + 1),
		);
		expect(tooLong.valid).toBe(false);
		expect(tooLong.errors[0]?.field).toBe("reason");
	});

	test("validateReviewChecklist exige los tres criterios marcados", () => {
		expect(
			validateReviewChecklist({
				metadata: true,
				license: true,
				accessibility: true,
			}).valid,
		).toBe(true);
		expect(
			validateReviewChecklist({
				metadata: true,
				license: true,
				accessibility: false,
			}).valid,
		).toBe(false);
		expect(validateReviewChecklist({ metadata: true }).valid).toBe(false);
		expect(validateReviewChecklist(null).valid).toBe(false);
	});
});

describe("validateReviewComment", () => {
	test("texto plano entre 1 y el máximo, con aspecto opcional", () => {
		expect(
			validateReviewComment({
				body: "Falta el alt de la imagen",
				aspect: "accessibility",
			}).valid,
		).toBe(true);
		expect(validateReviewComment({ body: "Comentario general" }).valid).toBe(
			true,
		);
		expect(validateReviewComment({ body: "   " }).valid).toBe(false);
		expect(
			validateReviewComment({ body: "x".repeat(MAX_REVIEW_COMMENT_LENGTH + 1) })
				.valid,
		).toBe(false);
		expect(
			validateReviewComment({ body: "Hola", aspect: "inventado" }).valid,
		).toBe(false);
	});
});

describe("allowedEditorialActions", () => {
	test("el author creador envía desde borrador; el editor publica", () => {
		const draft = { createdBy: "u1", editorialStatus: "draft" };
		expect(
			allowedEditorialActions({ id: "u1", role: "author" }, draft).map(
				(action) => action.to,
			),
		).toEqual(["review"]);
		expect(
			allowedEditorialActions({ id: "u1", role: "editor" }, draft).map(
				(action) => action.to,
			),
		).toEqual(["published"]);
		expect(
			allowedEditorialActions({ id: "u2", role: "author" }, draft),
		).toEqual([]);
	});

	test("en revisión, el curator decide y el author solo retira", () => {
		const review = { createdBy: "u1", editorialStatus: "review" };
		expect(
			allowedEditorialActions({ id: "u9", role: "curator" }, review).map(
				(action) => action.to,
			),
		).toEqual(["draft", "changes_requested", "rejected", "published"]);
		expect(
			allowedEditorialActions({ id: "u1", role: "author" }, review).map(
				(action) => action.to,
			),
		).toEqual(["draft"]);
	});

	test("en correcciones queda salida a borrador; en rechazado no hay nada", () => {
		const changes = {
			createdBy: "u1",
			editorialStatus: "changes_requested",
		};
		expect(
			allowedEditorialActions({ id: "u1", role: "author" }, changes).map(
				(action) => action.to,
			),
		).toEqual(["review", "draft"]);
		// Review de #729: el editor creador no queda atrapado, pero tampoco
		// gana el reenvío a revisión.
		expect(
			allowedEditorialActions({ id: "u1", role: "editor" }, changes).map(
				(action) => action.to,
			),
		).toEqual(["draft"]);
		expect(
			allowedEditorialActions({ id: "u9", role: "admin" }, changes).map(
				(action) => action.to,
			),
		).toEqual(["draft"]);
		expect(
			allowedEditorialActions(
				{ id: "u9", role: "admin" },
				{ createdBy: "u1", editorialStatus: "rejected" },
			),
		).toEqual([]);
	});
});

// #496, 2026-12-22: any curator withdraws from the requested corrections.
describe("canReviewResource", () => {
	const changes = {
		createdBy: "u1",
		assignedCuratorId: "c1",
		editorialStatus: "changes_requested",
	};
	const other = { id: "c2", role: "curator" };

	test("otro curator decide en correcciones sin pasar a gestionar el recurso", () => {
		expect(canReviewResource(other, changes)).toBe(true);
		expect(canManageResource(other, changes)).toBe(false);
		expect(resourceEditLockError(other, changes)).toBe(
			RESOURCE_REVIEW_ONLY_MESSAGE,
		);
		expect(
			resourceEditLockError({ id: "c1", role: "curator" }, changes),
		).toBeNull();
		expect(allowedEditorialActions(other, changes)).toEqual([
			{ action: "withdraw", to: "draft", reason: "required", checklist: false },
		]);
	});

	test("en los demás estados sigue la regla de gestión", () => {
		for (const editorialStatus of [
			"draft",
			"rejected",
			"published",
			"archived",
		]) {
			const resource = { ...changes, editorialStatus };
			expect(canReviewResource(other, resource)).toBe(false);
			expect(allowedEditorialActions(other, resource)).toEqual([]);
		}
		expect(
			canReviewResource(other, { ...changes, editorialStatus: "review" }),
		).toBe(true);
	});

	test("un editor o un author ajenos no deciden", () => {
		for (const role of ["editor", "author"]) {
			expect(canReviewResource({ id: "u2", role }, changes)).toBe(false);
			expect(allowedEditorialActions({ id: "u2", role }, changes)).toEqual([]);
		}
	});
});

describe("canAccessReviewThread", () => {
	const base = { createdBy: "u1", editorialStatus: "review" };

	test("el creador y el admin siempre", () => {
		expect(canAccessReviewThread({ id: "u1", role: "author" }, base)).toBe(
			true,
		);
		expect(canAccessReviewThread({ id: "u9", role: "admin" }, base)).toBe(true);
	});

	test("el curator solo fuera de borradores ajenos", () => {
		expect(canAccessReviewThread({ id: "u9", role: "curator" }, base)).toBe(
			true,
		);
		expect(
			canAccessReviewThread(
				{ id: "u9", role: "curator" },
				{ ...base, editorialStatus: "draft" },
			),
		).toBe(false);
	});

	test("nadie más, ni siquiera en un publicado", () => {
		expect(
			canAccessReviewThread(
				{ id: "u9", role: "reader" },
				{ ...base, editorialStatus: "published" },
			),
		).toBe(false);
		expect(
			canAccessReviewThread(
				{ id: "u9", role: "editor" },
				{ ...base, editorialStatus: "published" },
			),
		).toBe(false);
		expect(canAccessReviewThread(null, base)).toBe(false);
	});
});

describe("allowedEditorialActions: motivo según quién actúa (#496, 2026-12-19)", () => {
	const resource = { createdBy: "u1", editorialStatus: "review" };
	const reasonFor = (user: { id: string; role: string }) =>
		allowedEditorialActions(user, resource).find(
			(action) => action.to === "draft",
		)?.reason;

	test("el creador retira con motivo opcional, aunque sea admin", () => {
		expect(reasonFor({ id: "u1", role: "author" })).toBe("optional");
		expect(reasonFor({ id: "u1", role: "admin" })).toBe("optional");
	});

	test("curator y admin ajenos necesitan motivo", () => {
		expect(reasonFor({ id: "u2", role: "curator" })).toBe("required");
		expect(reasonFor({ id: "u2", role: "admin" })).toBe("required");
	});
});

describe("validateArchiveResolution (#496, 2026-12-19)", () => {
	test("exige texto no vacío tras recortar", () => {
		for (const value of [undefined, null, "", "   \n", 42]) {
			const result = validateArchiveResolution(value);
			expect(result.valid).toBe(false);
			expect(result.errors[0]?.field).toBe("resolution");
		}
	});

	test("acepta hasta el límite del motivo y rechaza uno más", () => {
		expect(
			validateArchiveResolution("x".repeat(MAX_REVIEW_REASON_LENGTH)).valid,
		).toBe(true);
		expect(
			validateArchiveResolution("x".repeat(MAX_REVIEW_REASON_LENGTH + 1)).valid,
		).toBe(false);
	});
});

describe("resourceEditLockError (#496, 2026-12-19)", () => {
	const inReview = { createdBy: "u1", editorialStatus: "review" };

	test("bloquea al creador author o editor mientras está en revisión", () => {
		for (const role of ["author", "editor"]) {
			expect(resourceEditLockError({ id: "u1", role }, inReview)).toBe(
				RESOURCE_IN_REVIEW_EDIT_MESSAGE,
			);
		}
	});

	test("no bloquea al equipo editorial, aunque sea el creador", () => {
		for (const role of ["curator", "admin"]) {
			expect(resourceEditLockError({ id: "u1", role }, inReview)).toBeNull();
			expect(resourceEditLockError({ id: "u2", role }, inReview)).toBeNull();
		}
	});

	test("fuera de revisión no bloquea, tampoco en rechazado (sin decidir)", () => {
		for (const editorialStatus of [
			"draft",
			"changes_requested",
			"rejected",
			"published",
			"archived",
		]) {
			expect(
				resourceEditLockError(
					{ id: "u1", role: "author" },
					{ createdBy: "u1", editorialStatus },
				),
			).toBeNull();
		}
	});
});
