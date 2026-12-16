import { describe, expect, test } from "bun:test";
import { escapeCsvCell, toCsv } from "./csv.ts";

describe("csv (#717)", () => {
	test("neutraliza las fórmulas de hoja de cálculo en las cinco formas que pide el issue", () => {
		expect(escapeCsvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
		expect(escapeCsvCell("+1+1")).toBe("'+1+1");
		expect(escapeCsvCell("-2+3")).toBe("'-2+3");
		expect(escapeCsvCell("@SUM(A1)")).toBe("'@SUM(A1)");
		expect(escapeCsvCell("\t=1+1")).toBe("'\t=1+1");
		// El retorno de carro, además, obliga a entrecomillar la celda.
		expect(escapeCsvCell("\r=1+1")).toBe('"\'\r=1+1"');
	});

	test("escapa comillas, comas y saltos de línea", () => {
		expect(escapeCsvCell('Un "recurso", con coma')).toBe(
			'"Un ""recurso"", con coma"',
		);
		expect(escapeCsvCell("primera\nsegunda")).toBe('"primera\nsegunda"');
	});

	test("neutraliza también el salto de línea inicial (OWASP)", () => {
		expect(escapeCsvCell("\n=SUM(A1)")).toBe('"\'\n=SUM(A1)"');
		expect(escapeCsvCell("\n+1+1")).toBe('"\'\n+1+1"');
	});

	test("los números negativos legítimos no se convierten en texto", () => {
		expect(escapeCsvCell(-5)).toBe("-5");
		expect(escapeCsvCell(-1.5)).toBe("-1.5");
		expect(escapeCsvCell("-1e5")).toBe("-1e5");
		// Una expresión que empieza por menos sí puede ser una fórmula.
		expect(escapeCsvCell("-2+3")).toBe("'-2+3");
		expect(escapeCsvCell("-5+cmd|' /C calc'!A0")).toBe("'-5+cmd|' /C calc'!A0");
	});

	test("los valores normales no se tocan y los vacíos quedan vacíos", () => {
		expect(escapeCsvCell("Matemáticas")).toBe("Matemáticas");
		expect(escapeCsvCell(42)).toBe("42");
		expect(escapeCsvCell(true)).toBe("true");
		expect(escapeCsvCell(null)).toBe("");
		expect(escapeCsvCell(undefined)).toBe("");
		expect(escapeCsvCell(new Date("2026-01-02T03:04:05.000Z"))).toBe(
			"2026-01-02T03:04:05.000Z",
		);
	});

	test("compone el CSV con cabecera y saltos CRLF", () => {
		expect(
			toCsv(
				["id", "titulo"],
				[
					["r1", "Uno"],
					["r2", "=2+2"],
				],
			),
		).toBe("id,titulo\r\nr1,Uno\r\nr2,'=2+2\r\n");
	});
});
