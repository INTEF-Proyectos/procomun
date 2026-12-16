import { describe, expect, test } from "bun:test";
import { InvalidDateRangeError, parseDateRange } from "./date-range.ts";

describe("parseDateRange (#717)", () => {
	test("sin parámetros no filtra", () => {
		expect(parseDateRange(undefined, undefined)).toEqual({});
	});

	test("una fecha sin hora del límite superior llega al final del día", () => {
		const range = parseDateRange("2026-01-01", "2026-01-31");
		expect(range.from?.toISOString()).toBe("2026-01-01T00:00:00.000Z");
		expect(range.to?.toISOString()).toBe("2026-01-31T23:59:59.999Z");
	});

	test("un instante con hora se respeta tal cual", () => {
		const range = parseDateRange(
			"2026-01-01T08:00:00.000Z",
			"2026-01-02T09:30:00.000Z",
		);
		expect(range.from?.toISOString()).toBe("2026-01-01T08:00:00.000Z");
		expect(range.to?.toISOString()).toBe("2026-01-02T09:30:00.000Z");
	});

	test("rechaza fechas inválidas y rangos invertidos", () => {
		expect(() => parseDateRange("2026-13-01", undefined)).toThrow(
			InvalidDateRangeError,
		);
		expect(() => parseDateRange("no-es-fecha", undefined)).toThrow(
			InvalidDateRangeError,
		);
		expect(() => parseDateRange("2026-02-01", "2026-01-01")).toThrow(
			InvalidDateRangeError,
		);
	});
});
