import { asc, eq, max, sql } from "drizzle-orm";
import { faqEntries } from "../schema/faq.ts";
import type { DrizzleDB } from "./shared.ts";

export type FaqEntry = typeof faqEntries.$inferSelect;
export type FaqEntryInput = Pick<FaqEntry, "question" | "answer" | "published">;

/** Serializes the writes that depend on the whole list. Reads are not blocked. */
async function lockFaqEntries(tx: DrizzleDB): Promise<void> {
	await tx.execute(sql`lock table ${faqEntries} in share row exclusive mode`);
}

export async function listFaqEntries(
	db: DrizzleDB,
	opts: { publishedOnly?: boolean } = {},
): Promise<FaqEntry[]> {
	return db
		.select()
		.from(faqEntries)
		.where(opts.publishedOnly ? eq(faqEntries.published, true) : undefined)
		.orderBy(asc(faqEntries.position), asc(faqEntries.id));
}

/** Adds the entry at the end of the list. */
export async function createFaqEntry(
	db: DrizzleDB,
	input: FaqEntryInput,
): Promise<FaqEntry> {
	return db.transaction(async (tx: DrizzleDB) => {
		await lockFaqEntries(tx);
		const [last] = await tx
			.select({ position: max(faqEntries.position) })
			.from(faqEntries);
		const [created] = await tx
			.insert(faqEntries)
			.values({
				...input,
				id: crypto.randomUUID(),
				position: (last?.position ?? 0) + 1,
			})
			.returning();
		return created as FaqEntry;
	});
}

export async function updateFaqEntry(
	db: DrizzleDB,
	id: string,
	changes: Partial<FaqEntryInput>,
): Promise<FaqEntry | null> {
	const [updated] = await db
		.update(faqEntries)
		.set({ ...changes, updatedAt: new Date() })
		.where(eq(faqEntries.id, id))
		.returning();
	return updated ?? null;
}

export async function deleteFaqEntry(
	db: DrizzleDB,
	id: string,
): Promise<boolean> {
	const deleted = await db
		.delete(faqEntries)
		.where(eq(faqEntries.id, id))
		.returning({ id: faqEntries.id });
	return deleted.length > 0;
}

/**
 * Applies the order of `ids`, which must be exactly the current entries. If
 * another session added or deleted one meanwhile, it changes nothing and
 * returns null.
 */
export async function reorderFaqEntries(
	db: DrizzleDB,
	ids: string[],
): Promise<FaqEntry[] | null> {
	return db.transaction(async (tx: DrizzleDB) => {
		await lockFaqEntries(tx);
		const current = await listFaqEntries(tx);
		const requested = new Set(ids);
		if (
			ids.length !== current.length ||
			!current.every((entry) => requested.has(entry.id))
		) {
			return null;
		}
		for (const [index, id] of ids.entries()) {
			await tx
				.update(faqEntries)
				.set({ position: index + 1 })
				.where(eq(faqEntries.id, id));
		}
		return listFaqEntries(tx);
	});
}
