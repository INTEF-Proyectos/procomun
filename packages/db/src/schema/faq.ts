import {
	boolean,
	integer,
	pgTable,
	text,
	timestamp,
	varchar,
} from "drizzle-orm/pg-core";

/** Frequently asked questions of the help page (#807). Plain text only. */
export const faqEntries = pgTable("faq_entries", {
	id: text("id").primaryKey(),
	question: varchar("question", { length: 200 }).notNull(),
	answer: text("answer").notNull(),
	position: integer("position").notNull(),
	published: boolean("published").notNull().default(true),
	createdAt: timestamp("created_at").notNull().defaultNow(),
	updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
