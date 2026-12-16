/**
 * Rango de fechas de los informes de administración (#717).
 *
 * Acepta `YYYY-MM-DD` o un instante ISO. Una fecha sin hora es un día entero:
 * el límite inferior empieza a las 00:00:00 y el superior acaba a las
 * 23:59:59.999, en UTC, que es como se guardan las marcas de tiempo.
 */

export class InvalidDateRangeError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "InvalidDateRangeError";
	}
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function parseBound(value: string, edge: "start" | "end"): Date {
	const trimmed = value.trim();
	const date = new Date(
		DATE_ONLY.test(trimmed)
			? `${trimmed}T${edge === "start" ? "00:00:00.000" : "23:59:59.999"}Z`
			: trimmed,
	);
	if (Number.isNaN(date.getTime())) {
		throw new InvalidDateRangeError(`Fecha no válida: ${value}`);
	}
	return date;
}

export function parseDateRange(
	from: string | undefined,
	to: string | undefined,
): { from?: Date; to?: Date } {
	const range: { from?: Date; to?: Date } = {};
	if (from) range.from = parseBound(from, "start");
	if (to) range.to = parseBound(to, "end");
	if (range.from && range.to && range.from > range.to) {
		throw new InvalidDateRangeError(
			"El límite inferior no puede ser posterior al superior",
		);
	}
	return range;
}
