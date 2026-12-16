import { describe, expect, test } from "bun:test";
import type { KnowledgeAreaRecord } from "../../lib/api-client.ts";
import {
	curationReviewPayload,
	filterKnowledgeAreas,
	knowledgeAreaErrorMessage,
} from "./knowledge-area-admin.ts";

function area(
	id: string,
	label: string,
	blockId: string,
	active = true,
): KnowledgeAreaRecord {
	return {
		id,
		label,
		description: null,
		blockId,
		position: 0,
		active,
		usageCount: 0,
	};
}

const areas = [
	area("quimica", "Química", "ciencias"),
	area("fisica", "Física", "ciencias", false),
	area("historia", "Historia", "humanidades"),
];

describe("filtro del panel de áreas (#448)", () => {
	test("busca sin mayúsculas ni tildes", () => {
		expect(
			filterKnowledgeAreas(areas, {
				q: "QUIMI",
				blockId: "",
				status: "all",
			}).map((item) => item.id),
		).toEqual(["quimica"]);
	});

	test("filtra por bloque y por estado", () => {
		expect(
			filterKnowledgeAreas(areas, {
				q: "",
				blockId: "ciencias",
				status: "inactive",
			}).map((item) => item.id),
		).toEqual(["fisica"]);
		expect(
			filterKnowledgeAreas(areas, { q: "", blockId: "", status: "active" }).map(
				(item) => item.id,
			),
		).toEqual(["quimica", "historia"]);
	});

	test("usa el mensaje del servidor si lo hay", () => {
		expect(knowledgeAreaErrorMessage({ error: "Duplicada" }, "Error")).toBe(
			"Duplicada",
		);
		expect(knowledgeAreaErrorMessage(new Error("x"), "Error")).toBe("Error");
	});
});

describe("revisión de curación (#448)", () => {
	test("guardar solo el motivo no envía áreas", () => {
		expect(
			curationReviewPayload(["quimica"], ["quimica"], "Falta contexto"),
		).toEqual({ reason: "Falta contexto" });
	});

	test("un cambio de áreas envía la selección y la base que se abrió", () => {
		expect(curationReviewPayload(["ingles"], ["quimica"], "Pendiente")).toEqual(
			{
				reason: "Pendiente",
				areas: ["ingles"],
				expectedAreas: ["quimica"],
			},
		);
	});

	test("el orden no cuenta como cambio y el motivo en blanco va como null", () => {
		expect(
			curationReviewPayload(["ingles", "quimica"], ["quimica", "ingles"], null),
		).toEqual({ reason: null });
	});
});
