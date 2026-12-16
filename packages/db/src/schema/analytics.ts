import {
	boolean,
	date,
	integer,
	pgTable,
	primaryKey,
	text,
	timestamp,
	varchar,
} from "drizzle-orm/pg-core";
import { resources } from "./resources.ts";

/**
 * Agregación diaria de visitas válidas por recurso (#717), sobre el contador
 * de ADR-0044. El día se guarda en UTC. Las visitas anteriores a esta tabla
 * no se reparten en días: el acumulado histórico sigue en
 * `resource_view_counts` y aquí solo entra lo contado desde ahora.
 */
export const resourceViewDaily = pgTable(
	"resource_view_daily",
	{
		resourceId: text("resource_id")
			.notNull()
			.references(() => resources.id, { onDelete: "cascade" }),
		day: date("day").notNull(),
		viewCount: integer("view_count").notNull().default(0),
	},
	(table) => [primaryKey({ columns: [table.resourceId, table.day] })],
);

/**
 * Registro de bajas de cuentas (ADR-0051, #717). Sin nombre ni correo: solo el
 * identificador interno, las fechas, el origen, la referencia del expediente y
 * la elección sobre los recursos. `purge_after` fija la retención y lo borra el
 * proceso de mantenimiento (#664).
 */
export const accountRemovals = pgTable("account_removals", {
	id: text("id").primaryKey(),
	userId: text("user_id").notNull(),
	requestedAt: timestamp("requested_at").notNull().defaultNow(),
	purgedAt: timestamp("purged_at"),
	origin: varchar("origin", { length: 20 }).notNull(),
	caseReference: text("case_reference"),
	resourcesChoice: varchar("resources_choice", { length: 20 }),
	attributionWithdrawalRequested: boolean("attribution_withdrawal_requested")
		.notNull()
		.default(false),
	purgeAfter: timestamp("purge_after").notNull(),
});
