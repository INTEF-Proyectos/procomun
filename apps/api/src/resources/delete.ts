import * as repo from "@procomun/db/repository";
import { canManageResource } from "@procomun/db/validation";
import { logActivity } from "../activity/log.ts";

export type ManagedDeletion = "deleted" | "not_found" | "forbidden";

/**
 * #768: soft-deletes a resource on behalf of `user`. The row is locked
 * (FOR UPDATE) and the permission is decided on its current state, in the
 * same transaction that deletes it and records the activity event. A
 * concurrent withdrawal to draft or a second deletion that commits first is
 * seen here, so a stale authorization never deletes and a resource is never
 * reported deleted twice.
 */
export function deleteManagedResource(
	db: repo.DrizzleDB,
	user: Parameters<typeof canManageResource>[0],
	id: string,
	describe: (title: string) => string,
): Promise<ManagedDeletion> {
	return db.transaction(async (tx) => {
		const resource = await repo.lockResourceForUpdate(tx, id);
		if (!resource) return "not_found";
		if (!canManageResource(user, resource)) return "forbidden";
		if (!(await repo.deleteResource(tx, id))) return "not_found";
		await logActivity(
			{
				userId: user.id,
				type: "resource_deleted",
				resourceId: id,
				resourceTitle: resource.title,
				resourceSlug: resource.slug,
				description: describe(resource.title),
			},
			tx,
		);
		return "deleted";
	});
}
