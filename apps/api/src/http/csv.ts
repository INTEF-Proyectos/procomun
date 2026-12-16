/**
 * CSV de los informes de administración (#717).
 *
 * Al abrir un CSV en una hoja de cálculo, una celda que empieza por `=`, `+`,
 * `-`, `@`, tabulador o retorno de carro se interpreta como fórmula. Se
 * antepone un apóstrofo para que la hoja la trate como texto. Es el mismo
 * criterio para cualquier celda, venga de un título de recurso o de una
 * etiqueta escrita por una persona.
 */

/** Primer carácter que una hoja de cálculo puede interpretar como fórmula. */
const FORMULA_PREFIX = /^[=+\-@\t\r\n]/;

/**
 * Un número negativo es un dato, no una fórmula. Solo se exime la forma
 * numérica exacta: `-2+3` o `-5+cmd|…` siguen neutralizándose.
 */
const NEGATIVE_NUMBER = /^-\d+(?:[.,]\d+)?(?:[eE][+-]?\d+)?$/;

function csvValue(value: unknown): string {
	if (value === null || value === undefined) return "";
	if (value instanceof Date) return value.toISOString();
	return String(value);
}

export function escapeCsvCell(value: unknown): string {
	let text = csvValue(value);
	if (FORMULA_PREFIX.test(text) && !NEGATIVE_NUMBER.test(text)) {
		text = `'${text}`;
	}
	// Se entrecomilla lo que rompería las columnas o las filas.
	if (/[",\r\n]/.test(text)) text = `"${text.replaceAll('"', '""')}"`;
	return text;
}

export function csvRows(rows: ReadonlyArray<ReadonlyArray<unknown>>): string {
	if (rows.length === 0) return "";
	return `${rows.map((row) => row.map(escapeCsvCell).join(",")).join("\r\n")}\r\n`;
}

/** Cabecera y filas, con CRLF (RFC 4180) y salto final. */
export function toCsv(
	headers: readonly string[],
	rows: ReadonlyArray<ReadonlyArray<unknown>>,
): string {
	return csvRows([headers, ...rows]);
}
