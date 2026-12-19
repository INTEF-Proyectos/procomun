import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { addDays } from "../maintenance-policy.ts";
import { ensureUser } from "../repository.ts";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import {
	completeResourcePurge,
	failResourcePurge,
	listAutoWithdrawnDraftsForDeletion,
	listPendingResourcePurges,
	listUnpublishedResourcesOfAccount,
	purgeExpiredDraft,
	purgeUnpublishedResourceOfAccount,
} from "./resource-purge.ts";
import type { DrizzleDB } from "./shared.ts";

/*
 * Purga física de recursos (#664) contra PGlite, con fechas fijas. Nunca se
 * ejecuta contra datos reales.
 */

const NOW = new Date("2026-12-14T09:00:00.000Z");

describe("purga física de recursos (#664)", () => {
	let client: PGlite;
	let db: DrizzleDB;

	beforeEach(async () => {
		client = new PGlite();
		await createTables(client);
		db = drizzle(client, { schema }) as unknown as DrizzleDB;
	});

	afterEach(async () => {
		await client.close();
	});

	async function makeUser(label: string) {
		const id = crypto.randomUUID();
		await ensureUser(db, {
			id,
			email: `${label}-${id}@example.test`,
			name: `Cuenta ${label}`,
		});
		return id;
	}

	async function makeExpiredResource(data: {
		status?: string;
		createdBy?: string;
		autoWithdrawnAt?: Date | null;
		autoWithdrawalNotifiedAt?: Date | null;
		publishedAt?: Date | null;
	}) {
		const id = crypto.randomUUID();
		await db.insert(schema.resources).values({
			id,
			slug: id,
			title: `Recurso ${id}`,
			description: "descripción",
			license: "cc-by",
			resourceType: "documento",
			editorialStatus: data.status ?? "draft",
			createdBy: data.createdBy,
			createdAt: addDays(NOW, -200),
			publishedAt: "publishedAt" in data ? data.publishedAt : null,
			autoWithdrawnAt:
				"autoWithdrawnAt" in data ? data.autoWithdrawnAt : addDays(NOW, -120),
			autoWithdrawalNotifiedAt:
				"autoWithdrawalNotifiedAt" in data
					? data.autoWithdrawalNotifiedAt
					: addDays(NOW, -120),
		});
		return id;
	}

	/** Todo lo que cuelga de un recurso y debe desaparecer con él. */
	async function seedAssociations(resourceId: string, ownerId: string) {
		const projectId = crypto.randomUUID();
		const uploadId = crypto.randomUUID();
		const tagId = crypto.randomUUID();
		const collectionId = crypto.randomUUID();
		const communityId = crypto.randomUUID();
		await db.insert(schema.elpxProjects).values({
			id: projectId,
			resourceId,
			hash: crypto.randomUUID().replaceAll("-", ""),
			extractPath: `/datos/elpx/${resourceId}`,
			originalFilename: "recurso.elpx",
			uploadSessionId: uploadId,
			thumbnailFile: "aaaa.png",
		});
		await db.insert(schema.uploadSessions).values({
			id: uploadId,
			resourceId,
			ownerId,
			originalFilename: "recurso.elpx",
			storageKey: `resource/${resourceId}/${uploadId}/recurso.elpx`,
		});
		await db.insert(schema.resourceVersions).values({
			id: crypto.randomUUID(),
			resourceId,
			versionNumber: 1,
			elpxProjectId: projectId,
			fileSha256: "b".repeat(64),
			metadataSnapshot: { title: "versión" },
			createdBy: ownerId,
		});
		await db.insert(schema.tags).values({
			id: tagId,
			slug: tagId,
			label: "Etiqueta",
			usageCount: 1,
		});
		await db.insert(schema.resourceTags).values({ resourceId, tagId });
		await db.insert(schema.ratings).values({
			id: crypto.randomUUID(),
			resourceId,
			userId: ownerId,
			score: 5,
		});
		await db.insert(schema.favorites).values({
			id: crypto.randomUUID(),
			resourceId,
			userId: ownerId,
		});
		await db.insert(schema.resourceViewCounts).values({
			resourceId,
			viewCount: 3,
		});
		await db.insert(schema.activityEvents).values({
			id: crypto.randomUUID(),
			userId: ownerId,
			type: "resource_updated",
			resourceId,
			resourceTitle: "Recurso",
			description: "editó el recurso",
		});
		await db.insert(schema.reports).values({
			id: crypto.randomUUID(),
			resourceId,
			reporterId: ownerId,
			reason: "inappropriate",
		});
		await db.insert(schema.collections).values({
			id: collectionId,
			slug: collectionId,
			title: "Colección",
			description: "desc",
			curatorId: ownerId,
			editorialStatus: "published",
		});
		await db.insert(schema.collectionResources).values({
			collectionId,
			resourceId,
		});
		await db.insert(schema.communities).values({
			id: communityId,
			slug: communityId,
			title: "Comunidad",
			description: "desc",
			createdBy: ownerId,
			status: "published",
		});
		await db.insert(schema.communityResources).values({
			communityId,
			resourceId,
		});
		return { projectId, uploadId, tagId, collectionId, communityId };
	}

	test("borra el recurso y todos sus datos asociados, y conserva lo no relacionado", async () => {
		const owner = await makeUser("titular");
		const resourceId = await makeExpiredResource({ createdBy: owner });
		const other = await makeExpiredResource({
			status: "published",
			createdBy: owner,
		});
		const { tagId, collectionId, communityId, projectId, uploadId } =
			await seedAssociations(resourceId, owner);

		const journal = await purgeExpiredDraft(db, {
			id: resourceId,
			kind: "auto-withdrawn",
			now: NOW,
		});
		expect(journal).not.toBeNull();
		expect(journal?.storage.uploads).toEqual([uploadId]);
		expect(journal?.storage.extractions).toEqual([`/datos/elpx/${resourceId}`]);
		expect(journal?.storage.thumbnails).toContain("aaaa.png");

		// El recurso y todo lo suyo ya no están.
		expect(
			(
				await db
					.select()
					.from(schema.resources)
					.where(eq(schema.resources.id, resourceId))
			).length,
		).toBe(0);
		expect(
			(
				await db
					.select()
					.from(schema.resourceVersions)
					.where(eq(schema.resourceVersions.resourceId, resourceId))
			).length,
		).toBe(0);
		expect(
			(
				await db
					.select()
					.from(schema.elpxProjects)
					.where(eq(schema.elpxProjects.resourceId, resourceId))
			).length,
		).toBe(0);
		expect(
			(
				await db
					.select()
					.from(schema.uploadSessions)
					.where(eq(schema.uploadSessions.resourceId, resourceId))
			).length,
		).toBe(0);
		expect(
			(
				await db
					.select()
					.from(schema.ratings)
					.where(eq(schema.ratings.resourceId, resourceId))
			).length,
		).toBe(0);
		expect(
			(
				await db
					.select()
					.from(schema.favorites)
					.where(eq(schema.favorites.resourceId, resourceId))
			).length,
		).toBe(0);
		expect(
			(
				await db
					.select()
					.from(schema.resourceViewCounts)
					.where(eq(schema.resourceViewCounts.resourceId, resourceId))
			).length,
		).toBe(0);
		expect(
			(
				await db
					.select()
					.from(schema.activityEvents)
					.where(eq(schema.activityEvents.resourceId, resourceId))
			).length,
		).toBe(0);
		expect(
			(
				await db
					.select()
					.from(schema.reports)
					.where(eq(schema.reports.resourceId, resourceId))
			).length,
		).toBe(0);
		expect(
			(
				await db
					.select()
					.from(schema.resourceTags)
					.where(eq(schema.resourceTags.resourceId, resourceId))
			).length,
		).toBe(0);
		expect(
			(
				await db
					.select()
					.from(schema.collectionResources)
					.where(eq(schema.collectionResources.resourceId, resourceId))
			).length,
		).toBe(0);
		expect(
			(
				await db
					.select()
					.from(schema.communityResources)
					.where(eq(schema.communityResources.resourceId, resourceId))
			).length,
		).toBe(0);
		expect(
			(
				await db
					.select()
					.from(schema.elpxProjects)
					.where(eq(schema.elpxProjects.id, projectId))
			).length,
		).toBe(0);

		// Lo no relacionado se conserva: otro recurso, la colección, la
		// comunidad y la etiqueta (con su contador recalculado a 0).
		expect(
			(
				await db
					.select()
					.from(schema.resources)
					.where(eq(schema.resources.id, other))
			).length,
		).toBe(1);
		expect(
			(
				await db
					.select()
					.from(schema.collections)
					.where(eq(schema.collections.id, collectionId))
			).length,
		).toBe(1);
		expect(
			(
				await db
					.select()
					.from(schema.communities)
					.where(eq(schema.communities.id, communityId))
			).length,
		).toBe(1);
		const [tag] = await db
			.select()
			.from(schema.tags)
			.where(eq(schema.tags.id, tagId));
		expect(tag?.usageCount).toBe(0);

		// El diario queda pendiente hasta que se retiran los ficheros.
		const pending = await listPendingResourcePurges(db, 10);
		expect(pending.map((row) => row.id)).toContain(journal?.id as string);
		expect(await completeResourcePurge(db, journal?.id as string, NOW)).toBe(
			true,
		);
		const [completed] = await db
			.select()
			.from(schema.maintenanceResourcePurges)
			.where(eq(schema.maintenanceResourcePurges.id, journal?.id as string));
		expect(completed?.completedAt).not.toBeNull();
		expect(completed?.storageRefs).toEqual({
			uploads: [],
			extractions: [],
			thumbnails: [],
		});
		expect(await listPendingResourcePurges(db, 10)).toHaveLength(0);
	});

	test("no purga si el recurso se republicó o ya no cumple el plazo", async () => {
		const republished = await makeExpiredResource({
			status: "published",
			publishedAt: addDays(NOW, -1),
		});
		const notNotified = await makeExpiredResource({
			autoWithdrawalNotifiedAt: null,
		});
		for (const id of [republished, notNotified]) {
			expect(
				await purgeExpiredDraft(db, {
					id,
					kind: "auto-withdrawn",
					now: NOW,
				}),
			).toBeNull();
			expect(
				(
					await db
						.select()
						.from(schema.resources)
						.where(eq(schema.resources.id, id))
				).length,
			).toBe(1);
		}
	});

	test("un fallo al retirar ficheros deja el diario para reintentarlo", async () => {
		const resourceId = await makeExpiredResource({});
		await db.insert(schema.elpxProjects).values({
			id: crypto.randomUUID(),
			resourceId,
			hash: crypto.randomUUID().replaceAll("-", ""),
			extractPath: `/datos/elpx/${resourceId}`,
			originalFilename: "recurso.elpx",
		});
		const journal = await purgeExpiredDraft(db, {
			id: resourceId,
			kind: "auto-withdrawn",
			now: NOW,
		});
		await failResourcePurge(db, journal?.id as string, "disco no disponible");
		const [pending] = await listPendingResourcePurges(db, 10);
		expect(pending?.attempts).toBe(1);
		expect(pending?.storage.extractions).toEqual([`/datos/elpx/${resourceId}`]);
		expect(await completeResourcePurge(db, journal?.id as string, NOW)).toBe(
			true,
		);
	});

	test("la lista de candidatos excluye lo republicado, lo manual y lo reciente", async () => {
		const expired = await makeExpiredResource({});
		const republished = await makeExpiredResource({
			publishedAt: addDays(NOW, -10),
		});
		const manual = await makeExpiredResource({
			autoWithdrawnAt: null,
			autoWithdrawalNotifiedAt: null,
			publishedAt: addDays(NOW, -100),
		});
		const recent = await makeExpiredResource({
			autoWithdrawnAt: addDays(NOW, -10),
			autoWithdrawalNotifiedAt: addDays(NOW, -10),
		});
		const listed = (
			await listAutoWithdrawnDraftsForDeletion(db, { now: NOW, limit: 100 })
		).map((row) => row.id);
		expect(listed).toContain(expired);
		expect(listed).not.toContain(republished);
		expect(listed).not.toContain(manual);
		expect(listed).not.toContain(recent);
	});

	test("al purgar una cuenta se borran sus recursos no publicados y se conservan los publicados", async () => {
		const owner = await makeUser("baja");
		const draft = await makeExpiredResource({
			createdBy: owner,
			status: "draft",
		});
		const published = await makeExpiredResource({
			createdBy: owner,
			status: "published",
		});
		expect(
			await listUnpublishedResourcesOfAccount(db, {
				userId: owner,
				limit: 10,
			}),
		).toEqual([draft]);

		const journal = await purgeUnpublishedResourceOfAccount(db, {
			id: draft,
			userId: owner,
			now: NOW,
		});
		expect(journal?.reason).toBe("account-removal");
		expect(
			await purgeUnpublishedResourceOfAccount(db, {
				id: published,
				userId: owner,
				now: NOW,
			}),
		).toBeNull();
		expect(
			(
				await db
					.select()
					.from(schema.resources)
					.where(eq(schema.resources.id, draft))
			).length,
		).toBe(0);
		expect(
			(
				await db
					.select()
					.from(schema.resources)
					.where(eq(schema.resources.id, published))
			).length,
		).toBe(1);
	});
});
