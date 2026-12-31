import { index, pgTable, text, timestamp, varchar } from "drizzle-orm/pg-core";
import { user } from "./auth.ts";
import { resources } from "./resources.ts";
import { jsonb } from "./jsonb.ts";

/**
 * Historial editorial append-only (#496, ADR-0049): cada cambio de estado
 * guarda actor, rol, motivo y detalles. Se escribe en la misma transacción
 * que el cambio, así que si falla el evento se deshace la transición.
 */
export const resourceEditorialEvents = pgTable(
	"resource_editorial_events",
	{
		id: text("id").primaryKey(),
		resourceId: text("resource_id")
			.notNull()
			.references(() => resources.id, { onDelete: "cascade" }),
		action: varchar("action", { length: 40 }).notNull(),
		fromStatus: varchar("from_status", { length: 50 }).notNull(),
		toStatus: varchar("to_status", { length: 50 }).notNull(),
		actorId: text("actor_id").references(() => user.id, {
			onDelete: "set null",
		}),
		actorRole: varchar("actor_role", { length: 20 }),
		reason: text("reason"),
		details: jsonb("details"),
		createdAt: timestamp("created_at").notNull().defaultNow(),
	},
	(table) => [
		index("resource_editorial_events_resource_created_idx").on(
			table.resourceId,
			table.createdAt,
		),
	],
);

/**
 * Hilo privado de revisión (#496): comentarios entre el autor y el equipo
 * editorial. Nunca es público; solo se sirve bajo `/api/admin/`.
 */
export const resourceReviewComments = pgTable(
	"resource_review_comments",
	{
		id: text("id").primaryKey(),
		resourceId: text("resource_id")
			.notNull()
			.references(() => resources.id, { onDelete: "cascade" }),
		authorId: text("author_id").references(() => user.id, {
			onDelete: "set null",
		}),
		authorRole: varchar("author_role", { length: 20 }),
		aspect: varchar("aspect", { length: 30 }),
		body: text("body").notNull(),
		statusAtTime: varchar("status_at_time", { length: 50 }),
		createdAt: timestamp("created_at").notNull().defaultNow(),
	},
	(table) => [
		index("resource_review_comments_resource_created_idx").on(
			table.resourceId,
			table.createdAt,
		),
	],
);
