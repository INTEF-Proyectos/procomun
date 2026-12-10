import { describe, expect, test } from "bun:test";
import {
	isResourceValidated,
	keepsValidationOnEdit,
	validationSealOnStatusChange,
	withSealAfterEdit,
} from "./validation-seal.ts";

// Issue #420, ADR-0049 (adenda 2026-11-16): reglas del sello «Validado».

describe("validationSealOnStatusChange", () => {
	test("«Aprobar y publicar» (review → published) pone el sello", () => {
		expect(validationSealOnStatusChange("review", "published")).toBe("grant");
	});

	test("publicar directamente desde borrador no lo pone y quita uno que sobrara", () => {
		expect(validationSealOnStatusChange("draft", "published")).toBe("revoke");
	});

	test("archivar lo conserva y restaurar a borrador lo quita", () => {
		expect(validationSealOnStatusChange("published", "archived")).toBe("keep");
		expect(validationSealOnStatusChange("archived", "draft")).toBe("revoke");
	});

	test("volver a revisión o a borrador lo quita", () => {
		expect(validationSealOnStatusChange("review", "draft")).toBe("revoke");
		expect(validationSealOnStatusChange("draft", "review")).toBe("revoke");
	});

	test("devolver a revisión un recurso publicado le quita el sello", () => {
		// Lo cubre solo `to === "review"`: el origen no es borrador.
		expect(validationSealOnStatusChange("published", "review")).toBe("revoke");
	});
});

describe("keepsValidationOnEdit", () => {
	test("curator y admin conservan el sello al editar", () => {
		expect(keepsValidationOnEdit("curator")).toBe(true);
		expect(keepsValidationOnEdit("admin")).toBe(true);
	});

	test("el resto de roles lo quitan", () => {
		for (const role of ["editor", "author", "reader", undefined, null]) {
			expect(keepsValidationOnEdit(role)).toBe(false);
		}
	});
});

describe("isResourceValidated", () => {
	test("solo cuenta en un recurso publicado con fecha de validación", () => {
		const at = new Date("2026-11-16T10:00:00Z");
		expect(
			isResourceValidated({ editorialStatus: "published", validatedAt: at }),
		).toBe(true);
		expect(
			isResourceValidated({
				editorialStatus: "published",
				validatedAt: "2026-11-16T10:00:00Z",
			}),
		).toBe(true);
		expect(
			isResourceValidated({ editorialStatus: "archived", validatedAt: at }),
		).toBe(false);
		expect(
			isResourceValidated({ editorialStatus: "published", validatedAt: null }),
		).toBe(false);
		expect(isResourceValidated({ editorialStatus: "published" })).toBe(false);
		// Una fecha vacía (p. ej. de un formulario o un import) no es un sello.
		expect(
			isResourceValidated({ editorialStatus: "published", validatedAt: "" }),
		).toBe(false);
	});
});

// Decisión de 2026-11-25 en #420: el sello lo da siempre otra persona.
describe("recurso propio", () => {
	test("aprobarlo no pone el sello y quita el que hubiera", () => {
		expect(validationSealOnStatusChange("review", "published", true)).toBe(
			"revoke",
		);
	});

	test("editarlo quita el sello aunque quien edita sea curator o admin", () => {
		expect(keepsValidationOnEdit("curator", true)).toBe(false);
		expect(keepsValidationOnEdit("admin", true)).toBe(false);
	});
});

// Revisión de #587: el editor actualiza su copia tras guardar, sin recargar.
describe("withSealAfterEdit", () => {
	const sealed = {
		editorialStatus: "published",
		validatedAt: "2026-11-30T10:00:00.000Z",
		validationSource: "review",
	};

	test("si guarda el autor, la copia queda sin sello", () => {
		const after = withSealAfterEdit(sealed, "author", true);
		expect(isResourceValidated(after)).toBe(false);
		expect(after.validationSource).toBeNull();
	});

	test("si guarda un curator un recurso ajeno, no cambia", () => {
		expect(withSealAfterEdit(sealed, "curator", false)).toBe(sealed);
		// Sin indicar la autoría, se entiende que el recurso no es suyo.
		expect(withSealAfterEdit(sealed, "curator")).toBe(sealed);
	});

	test("si un curator guarda el suyo, también lo pierde", () => {
		expect(
			isResourceValidated(withSealAfterEdit(sealed, "curator", true)),
		).toBe(false);
	});
});
