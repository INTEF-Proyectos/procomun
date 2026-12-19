import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { addDays } from "../maintenance-policy.ts";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import type { DrizzleDB } from "./shared.ts";
import {
	listAccountsPendingPersonalDataPurge,
	listUnpublishedResourcesOfPurgedAccounts,
	purgeExpiredAccountPersonalData,
	purgeUserPersonalData,
	reassignPublishedResourcesOfPurgedAccounts,
	SYSTEM_ACCOUNT_USER_ID,
} from "./users.ts";

/*
 * Supresión de datos personales tras la baja (#664, ADR-0051) contra PGlite.
 * Nunca se ejecuta contra datos reales.
 */

const NOW = new Date("2026-12-14T09:00:00.000Z");

describe("supresión de datos personales de cuentas dadas de baja", () => {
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

	async function makeAccount(label: string, deletedAt: Date | null = null) {
		const id = crypto.randomUUID();
		await db.insert(schema.user).values({
			id,
			email: `${label}-${id}@example.test`,
			name: `Cuenta ${label}`,
			image: "https://example.test/foto.png",
			lastLoginAt: addDays(NOW, -100),
			banReason: "motivo con datos",
			banExpires: addDays(NOW, 10),
			deletedAt,
			createdAt: addDays(NOW, -400),
			updatedAt: addDays(NOW, -400),
		});
		return id;
	}

	async function seedPersonalData(userId: string) {
		const email = (
			await db
				.select({ email: schema.user.email })
				.from(schema.user)
				.where(eq(schema.user.id, userId))
		)[0]?.email as string;
		const resourceId = crypto.randomUUID();
		await db.insert(schema.resources).values({
			id: resourceId,
			slug: resourceId,
			title: "Recurso conservado",
			description: "desc",
			license: "cc-by",
			resourceType: "documento",
			createdBy: userId,
			editorialStatus: "published",
		});
		const collectionId = crypto.randomUUID();
		await db.insert(schema.collections).values({
			id: collectionId,
			slug: collectionId,
			title: "Colección",
			description: "desc",
			curatorId: userId,
		});
		const communityId = crypto.randomUUID();
		await db.insert(schema.communities).values({
			id: communityId,
			slug: communityId,
			title: "Comunidad",
			description: "desc",
			createdBy: userId,
			status: "published",
		});
		const tagId = crypto.randomUUID();
		await db.insert(schema.tags).values({
			id: tagId,
			slug: tagId,
			label: "Etiqueta",
			createdBy: userId,
		});
		await db.insert(schema.account).values({
			id: crypto.randomUUID(),
			userId,
			accountId: userId,
			providerId: "credential",
			password: "hash",
		});
		await db.insert(schema.session).values({
			id: crypto.randomUUID(),
			userId,
			expiresAt: addDays(NOW, 10),
			token: crypto.randomUUID(),
			ipAddress: "192.0.2.1",
			userAgent: "navegador",
		});
		await db.insert(schema.verification).values({
			id: crypto.randomUUID(),
			identifier: email,
			value: "token",
			expiresAt: addDays(NOW, 1),
		});
		await db.insert(schema.userProfile).values({
			userId,
			about: "perfil",
		});
		await db.insert(schema.apiTokens).values({
			id: crypto.randomUUID(),
			userId,
			name: "token",
			tokenHash: crypto.randomUUID().replaceAll("-", "").padEnd(64, "0"),
			tokenPrefix: "abc",
		});
		await db.insert(schema.ratings).values({
			id: crypto.randomUUID(),
			resourceId,
			userId,
			score: 4,
		});
		await db.insert(schema.favorites).values({
			id: crypto.randomUUID(),
			resourceId,
			userId,
		});
		await db.insert(schema.collectionRatings).values({
			collectionId,
			userId,
			score: 5,
		});
		await db.insert(schema.activityEvents).values({
			id: crypto.randomUUID(),
			userId,
			type: "resource_updated",
			description: "editó",
		});
		await db.insert(schema.downloads).values({
			id: crypto.randomUUID(),
			resourceId,
			userId,
		});
		await db.insert(schema.communityMembers).values({
			communityId,
			userId,
			role: "admin",
		});
		await db.insert(schema.communityJoinRequests).values({
			id: crypto.randomUUID(),
			communityId,
			userId,
			message: "quiero entrar",
		});
		await db.insert(schema.communityInvitations).values({
			id: crypto.randomUUID(),
			communityId,
			email,
			tokenHash: crypto.randomUUID().replaceAll("-", "").padEnd(64, "1"),
			status: "pending",
			invitedBy: userId,
			expiresAt: addDays(NOW, 10),
		});
		return { email, resourceId, collectionId, tagId, communityId };
	}

	test("suprime los datos personales y conserva la propiedad en la cuenta de sistema", async () => {
		const userId = await makeAccount("baja", addDays(NOW, -40));
		const { email, resourceId, collectionId, tagId, communityId } =
			await seedPersonalData(userId);

		await db.transaction((tx) =>
			purgeUserPersonalData(tx as unknown as DrizzleDB, userId, NOW),
		);

		const [account] = await db
			.select()
			.from(schema.user)
			.where(eq(schema.user.id, userId));
		expect(account?.email).toBe(`deleted-${userId}@invalid.local`);
		expect(account?.name).toBeNull();
		expect(account?.image).toBeNull();
		expect(account?.lastLoginAt).toBeNull();
		expect(account?.banReason).toBeNull();
		expect(account?.banExpires).toBeNull();

		for (const rows of [
			await db
				.select()
				.from(schema.account)
				.where(eq(schema.account.userId, userId)),
			await db
				.select()
				.from(schema.session)
				.where(eq(schema.session.userId, userId)),
			await db
				.select()
				.from(schema.userProfile)
				.where(eq(schema.userProfile.userId, userId)),
			await db
				.select()
				.from(schema.apiTokens)
				.where(eq(schema.apiTokens.userId, userId)),
			await db
				.select()
				.from(schema.ratings)
				.where(eq(schema.ratings.userId, userId)),
			await db
				.select()
				.from(schema.favorites)
				.where(eq(schema.favorites.userId, userId)),
			await db
				.select()
				.from(schema.collectionRatings)
				.where(eq(schema.collectionRatings.userId, userId)),
			await db
				.select()
				.from(schema.activityEvents)
				.where(eq(schema.activityEvents.userId, userId)),
			await db
				.select()
				.from(schema.downloads)
				.where(eq(schema.downloads.userId, userId)),
			await db
				.select()
				.from(schema.communityMembers)
				.where(eq(schema.communityMembers.userId, userId)),
			await db
				.select()
				.from(schema.communityJoinRequests)
				.where(eq(schema.communityJoinRequests.userId, userId)),
			await db
				.select()
				.from(schema.verification)
				.where(eq(schema.verification.identifier, email)),
		]) {
			expect(rows).toHaveLength(0);
		}

		const [invitation] = await db
			.select()
			.from(schema.communityInvitations)
			.where(eq(schema.communityInvitations.communityId, communityId));
		expect(invitation?.status).toBe("revoked");
		expect(invitation?.email).toBeNull();
		expect(invitation?.tokenHash).toBeNull();

		const [resource] = await db
			.select()
			.from(schema.resources)
			.where(eq(schema.resources.id, resourceId));
		expect(resource?.createdBy).toBe(SYSTEM_ACCOUNT_USER_ID);
		const [collection] = await db
			.select()
			.from(schema.collections)
			.where(eq(schema.collections.id, collectionId));
		expect(collection?.curatorId).toBe(SYSTEM_ACCOUNT_USER_ID);
		const [tag] = await db
			.select()
			.from(schema.tags)
			.where(eq(schema.tags.id, tagId));
		expect(tag?.createdBy).toBeNull();
	});

	test("la retención de 30 días se comprueba antes de purgar", async () => {
		const recent = await makeAccount("reciente", addDays(NOW, -29));
		const expired = await makeAccount("vencida", addDays(NOW, -31));

		expect(
			await purgeExpiredAccountPersonalData(db, {
				userId: recent,
				now: NOW,
			}),
		).toBe(false);
		expect(
			await purgeExpiredAccountPersonalData(db, {
				userId: expired,
				now: NOW,
			}),
		).toBe(true);
		// Idempotente: la segunda vez ya no procede.
		expect(
			await purgeExpiredAccountPersonalData(db, {
				userId: expired,
				now: NOW,
			}),
		).toBe(false);
		const [recentRow] = await db
			.select()
			.from(schema.user)
			.where(eq(schema.user.id, recent));
		expect(recentRow?.email).toContain("@example.test");
	});

	test("un correo real que empieza por deleted- no se confunde con la lápida", async () => {
		// Regresión: la lápida es exactamente deleted-${id}@invalid.local. Un
		// correo real con ese prefijo debe entrar en la pasada y anonimizarse.
		const userId = await makeAccount("baja");
		await db
			.update(schema.user)
			.set({
				email: "deleted-ejemplo@example.org",
				deletedAt: addDays(NOW, -31),
			})
			.where(eq(schema.user.id, userId));
		await seedPersonalData(userId);

		const pending = await listAccountsPendingPersonalDataPurge(db, {
			now: NOW,
			limit: 10,
		});
		expect(pending).toContain(userId);

		expect(
			await purgeExpiredAccountPersonalData(db, { userId, now: NOW }),
		).toBe(true);

		const [account] = await db
			.select()
			.from(schema.user)
			.where(eq(schema.user.id, userId));
		expect(account?.email).toBe(`deleted-${userId}@invalid.local`);
		expect(account?.name).toBeNull();
		expect(
			await db
				.select()
				.from(schema.userProfile)
				.where(eq(schema.userProfile.userId, userId)),
		).toHaveLength(0);
		expect(
			await db
				.select()
				.from(schema.account)
				.where(eq(schema.account.userId, userId)),
		).toHaveLength(0);
	});

	test("una cuenta ya anonimizada no vuelve a entrar en la pasada", async () => {
		const userId = await makeAccount("baja");
		await db
			.update(schema.user)
			.set({
				email: `deleted-${userId}@invalid.local`,
				deletedAt: addDays(NOW, -31),
			})
			.where(eq(schema.user.id, userId));

		const pending = await listAccountsPendingPersonalDataPurge(db, {
			now: NOW,
			limit: 10,
		});
		expect(pending).not.toContain(userId);
		expect(
			await purgeExpiredAccountPersonalData(db, { userId, now: NOW }),
		).toBe(false);
	});

	test("lo no publicado sigue en la lápida hasta purgarse; lo publicado pasa a sistema", async () => {
		const userId = await makeAccount("baja", addDays(NOW, -40));
		const active = await makeAccount("activa");
		const insert = async (createdBy: string, status: string) => {
			const id = crypto.randomUUID();
			await db.insert(schema.resources).values({
				id,
				slug: `recurso-${id}`,
				title: "Recurso",
				description: "descripción",
				language: "es",
				license: "cc-by",
				resourceType: "documento",
				createdBy,
				editorialStatus: status,
			});
			return id;
		};
		const draft = await insert(userId, "draft");
		const published = await insert(userId, "published");
		const otherDraft = await insert(active, "draft");

		await db.transaction((tx) =>
			purgeUserPersonalData(tx as unknown as DrizzleDB, userId, NOW),
		);
		const owner = async (id: string) =>
			(
				await db
					.select({ createdBy: schema.resources.createdBy })
					.from(schema.resources)
					.where(eq(schema.resources.id, id))
			)[0]?.createdBy;
		expect(await owner(draft)).toBe(userId);
		expect(await owner(published)).toBe(SYSTEM_ACCOUNT_USER_ID);
		expect(
			await listUnpublishedResourcesOfPurgedAccounts(db, { limit: 10 }),
		).toEqual([{ id: draft, userId }]);

		// Si se publica antes de purgarse, ya no se borra: pasa a sistema.
		await db
			.update(schema.resources)
			.set({ editorialStatus: "published" })
			.where(eq(schema.resources.id, draft));
		expect(await reassignPublishedResourcesOfPurgedAccounts(db)).toBe(1);
		expect(await owner(draft)).toBe(SYSTEM_ACCOUNT_USER_ID);
		expect(await owner(otherDraft)).toBe(active);
		expect(
			await listUnpublishedResourcesOfPurgedAccounts(db, { limit: 10 }),
		).toEqual([]);
	});
});
