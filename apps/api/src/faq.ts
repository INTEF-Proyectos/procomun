/**
 * Validation of the help page FAQ entries (#807). Content is always plain
 * text: it is cleaned here and the UI renders it as text, never as HTML.
 */
import type { FaqEntryInput } from "@procomun/db/repository";
import { normalizeText } from "./announcements.ts";

export const FAQ_QUESTION_MAX = 200;
export const FAQ_ANSWER_MAX = 2000;

export class FaqValidationError extends Error {}

function requiredText(label: string, value: unknown, max: number): string {
	const text =
		typeof value === "string" ? normalizeText(label, value, max) : "";
	if (!text) throw new Error(`${label} es obligatoria`);
	return text;
}

/** Validates the fields present in `body`; the absent ones are left out. */
export function parseFaqChanges(body: unknown): Partial<FaqEntryInput> {
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		throw new FaqValidationError("Cuerpo de la petición no válido");
	}
	const { question, answer, published } = body as Record<string, unknown>;
	const changes: Partial<FaqEntryInput> = {};
	try {
		if (question !== undefined) {
			// The question is a heading: a single line.
			changes.question = requiredText(
				"La pregunta",
				typeof question === "string" ? question.replace(/\s+/g, " ") : question,
				FAQ_QUESTION_MAX,
			);
		}
		if (answer !== undefined) {
			changes.answer = requiredText("La respuesta", answer, FAQ_ANSWER_MAX);
		}
	} catch (error) {
		throw new FaqValidationError((error as Error).message);
	}
	if (published !== undefined) {
		if (typeof published !== "boolean") {
			throw new FaqValidationError(
				"Indica si la pregunta está publicada con un valor verdadero o falso",
			);
		}
		changes.published = published;
	}
	return changes;
}

/** A new entry needs question and answer; it is published unless told not to. */
export function parseNewFaqEntry(body: unknown): FaqEntryInput {
	const { question, answer, published = true } = parseFaqChanges(body);
	if (!question) throw new FaqValidationError("La pregunta es obligatoria");
	if (!answer) throw new FaqValidationError("La respuesta es obligatoria");
	return { question, answer, published };
}
