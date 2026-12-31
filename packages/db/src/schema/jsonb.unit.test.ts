import { describe, expect, test } from "bun:test";
import { getTableColumns, is, SQL } from "drizzle-orm";
import { PgDialect, PgTable } from "drizzle-orm/pg-core";
import * as schema from "./index.ts";

const jsonColumns = Object.values(schema)
	.filter((table) => is(table, PgTable))
	.flatMap((table) => Object.values(getTableColumns(table)))
	.filter((column) => /^jsonb?$/.test(column.getSQLType()));

// El `jsonb` de Drizzle se guarda como texto con el cliente de Bun (#843).
// Esta prueba no necesita PostgreSQL y avisa si una columna nueva lo usa.
describe("columnas jsonb (#843)", () => {
	test("el esquema tiene columnas jsonb que comprobar", () => {
		expect(jsonColumns.length).toBeGreaterThan(0);
	});

	test.each(jsonColumns.map((column) => [column.name, column] as const))(
		"%s envía el valor como texto y lo convierte PostgreSQL",
		(_name, column) => {
			const mapped = column.mapToDriverValue([{ a: 1 }]);
			expect(is(mapped, SQL)).toBe(true);
			expect(new PgDialect().sqlToQuery(mapped as SQL)).toMatchObject({
				sql: "$1::text::jsonb",
				params: ['[{"a":1}]'],
			});
		},
	);
});
