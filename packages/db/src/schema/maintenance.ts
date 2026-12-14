import { sql } from "drizzle-orm";
import {
	boolean,
	index,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	varchar,
} from "drizzle-orm/pg-core";
import { user } from "./auth.ts";

/**
 * Ejecuciones del mantenimiento automático (#664): una fila por pasada, con
 * el modo simulación y los recuentos. Sin nombres ni correos (ADR-0051). El
 * índice único parcial impide dos pasadas a la vez.
 */
export const maintenanceRuns = pgTable(
	"maintenance_runs",
	{
		id: text("id").primaryKey(),
		startedAt: timestamp("started_at").notNull().defaultNow(),
		// Último latido de la pasada en curso: distingue una larga de una caída.
		heartbeatAt: timestamp("heartbeat_at"),
		finishedAt: timestamp("finished_at"),
		dryRun: boolean("dry_run").notNull().default(false),
		status: varchar("status", { length: 20 }).notNull().default("running"),
		counts: jsonb("counts").notNull().default({}),
	},
	(table) => [
		uniqueIndex("maintenance_runs_single_running_idx")
			.on(table.status)
			.where(sql`${table.status} = 'running'`),
		index("maintenance_runs_started_at_idx").on(table.startedAt),
	],
);

/**
 * Avisos de baja de cuenta enviados por el mantenimiento (#664): el plazo de
 * 30 días se cuenta desde el aviso. Si la cuenta vuelve a ser activa, la fila
 * se descarta; al ejecutarse la baja queda el registro de `account_removals`.
 */
export const maintenanceAccountNotices = pgTable(
	"maintenance_account_notices",
	{
		userId: text("user_id")
			.primaryKey()
			.references(() => user.id, { onDelete: "cascade" }),
		notifiedAt: timestamp("notified_at").notNull(),
		removeAfter: timestamp("remove_after").notNull(),
		completedAt: timestamp("completed_at"),
	},
	(table) => [
		index("maintenance_account_notices_remove_after_idx").on(table.removeAfter),
	],
);
