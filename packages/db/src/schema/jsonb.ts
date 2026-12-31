import { sql } from "drizzle-orm";
import { customType } from "drizzle-orm/pg-core";

/**
 * Valor JSON para una consulta. Se envía como texto y lo convierte PostgreSQL:
 * si el parámetro es `jsonb`, el cliente de Bun vuelve a pasar a JSON lo que
 * ya venía convertido y se guarda una cadena en vez de la lista o el objeto
 * (#843).
 */
export const toJsonb = (value: unknown) =>
	sql`${JSON.stringify(value)}::text::jsonb`;

/** Sustituye al `jsonb` de Drizzle, que tiene ese problema con Bun. */
export const jsonb = customType<{ data: unknown }>({
	dataType: () => "jsonb",
	toDriver: toJsonb,
	// Los clientes ya devuelven el valor convertido. Una cadena es una fila
	// guardada antes de #843.
	fromDriver(value) {
		if (typeof value !== "string") return value;
		try {
			return JSON.parse(value);
		} catch {
			return value;
		}
	},
});
