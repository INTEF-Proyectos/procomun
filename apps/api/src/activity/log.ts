import type { DrizzleDB } from "@procomun/db/repository";
import { activityEvents } from "@procomun/db/schema";
import { getDb } from "../db.ts";

/**
 * Without `tx`, fire-and-forget. With `tx` (#768), the event is written in
 * that transaction and commits or rolls back with the change it records.
 */
export async function logActivity(
	opts: {
		userId: string;
		type: string;
		resourceId?: string | null;
		resourceTitle?: string | null;
		resourceSlug?: string | null;
		description: string;
		metadata?: Record<string, unknown>;
	},
	tx?: DrizzleDB,
): Promise<void> {
	try {
		const db = tx ?? getDb().db;
		await db.insert(activityEvents).values({
			id: crypto.randomUUID(),
			userId: opts.userId,
			type: opts.type,
			resourceId: opts.resourceId ?? null,
			resourceTitle: opts.resourceTitle ?? null,
			resourceSlug: opts.resourceSlug ?? null,
			description: opts.description,
			metadata: opts.metadata ?? null,
			createdAt: new Date(),
		});
	} catch (error) {
		if (tx) throw error;
		// Fire-and-forget: never let activity logging break the main action
	}
}
