import { describe, expect, test } from "bun:test";
import {
	FAQ_ANSWER_MAX,
	FaqValidationError,
	parseFaqChanges,
	parseNewFaqEntry,
} from "./faq.ts";

describe("validación de las preguntas frecuentes (#807)", () => {
	test("la pregunta queda en una línea y la respuesta conserva los saltos", () => {
		expect(
			parseNewFaqEntry({
				question: " ¿Qué\n es? ",
				answer: " Uno\n\nDos\u0007 ",
			}),
		).toEqual({ question: "¿Qué es?", answer: "Uno\n\nDos", published: true });
	});

	test("los cambios solo llevan los campos recibidos", () => {
		expect(parseFaqChanges({ published: false, id: "x" })).toEqual({
			published: false,
		});
		expect(parseFaqChanges({})).toEqual({});
	});

	test("rechaza vacíos, tipos incorrectos y textos largos", () => {
		for (const body of [
			"texto",
			{ question: null },
			{ answer: 3 },
			{ answer: "y".repeat(FAQ_ANSWER_MAX + 1) },
			{ published: "true" },
		]) {
			expect(() => parseFaqChanges(body)).toThrow(FaqValidationError);
		}
	});
});
