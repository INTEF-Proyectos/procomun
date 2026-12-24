import { describe, expect, test } from "bun:test";
import { getDb } from "../../../../apps/api/src/db.ts";
import { user } from "../schema/auth.ts";
import { createMediaItem, createResource } from "./resources.ts";
import {
	cancelUploadSession,
	completeUploadSession,
	createUploadSessionWithinQuota,
	failUploadSession,
	getUploadSessionById,
	updateUploadSessionProgress,
} from "./uploads.ts";

/**
 * Usuario propio de cada test: la base es compartida y otros tests dejan
 * subidas a nombre de "1" o "system", que gastarían su cuota según el orden.
 */
async function newOwner(): Promise<string> {
	const id = `cuota-${crypto.randomUUID()}`;
	await getDb()
		.db.insert(user)
		.values({ id, email: `${id}@ejemplo.test` });
	return id;
}

async function uploadInput(ownerId: string, size: number) {
	const resource = await createResource(getDb().db, {
		title: `Quota ${crypto.randomUUID()}`,
		description: "desc",
		language: "es",
		license: "cc-by",
		resourceType: "documento",
		createdBy: ownerId,
	});
	const id = crypto.randomUUID();
	return {
		id,
		resourceId: resource.id,
		ownerId,
		originalFilename: `${id}.pdf`,
		mimeType: "application/pdf",
		storageKey: `resource/${resource.id}/${id}.pdf`,
		declaredSize: size,
	};
}

describe("upload quota", () => {
	test("reserva de forma atómica y libera sesiones canceladas", async () => {
		const ownerId = await newOwner();
		const first = await uploadInput(ownerId, 60);
		const second = await uploadInput(ownerId, 60);
		expect(await createUploadSessionWithinQuota(getDb().db, first, 100)).toBe(
			true,
		);
		expect(await createUploadSessionWithinQuota(getDb().db, second, 100)).toBe(
			false,
		);
		await cancelUploadSession(getDb().db, first.id);
		expect(await createUploadSessionWithinQuota(getDb().db, second, 100)).toBe(
			true,
		);
	});

	test("dos reservas concurrentes no pueden superar la cuota", async () => {
		const ownerId = await newOwner();
		const [first, second] = await Promise.all([
			uploadInput(ownerId, 60),
			uploadInput(ownerId, 60),
		]);
		const results = await Promise.all([
			createUploadSessionWithinQuota(getDb().db, first, 100),
			createUploadSessionWithinQuota(getDb().db, second, 100),
		]);
		expect(results.filter(Boolean)).toHaveLength(1);
	});

	test("cabe justo lo que queda de cuota, y ni un byte más", async () => {
		const { db } = getDb();
		const ownerId = await newOwner();
		const first = await uploadInput(ownerId, 60);
		expect(await createUploadSessionWithinQuota(db, first, 100)).toBe(true);
		const over = await uploadInput(ownerId, 41);
		expect(await createUploadSessionWithinQuota(db, over, 100)).toBe(false);
		const exact = await uploadInput(ownerId, 40);
		expect(await createUploadSessionWithinQuota(db, exact, 100)).toBe(true);
	});

	test("una subida fallida deja de gastar cuota", async () => {
		const { db } = getDb();
		const ownerId = await newOwner();
		const first = await uploadInput(ownerId, 100);
		expect(await createUploadSessionWithinQuota(db, first, 100)).toBe(true);
		await failUploadSession(db, first.id, { code: "io" });
		const second = await uploadInput(ownerId, 100);
		expect(await createUploadSessionWithinQuota(db, second, 100)).toBe(true);
	});

	test.each([
		["sin tamaño declarado", null, false],
		["con tamaño negativo", -1, false],
		["con un fichero vacío", 0, true],
	] as const)("%s", async (_case, declaredSize, accepted) => {
		const { db } = getDb();
		const input = {
			...(await uploadInput(await newOwner(), 1)),
			declaredSize,
		};
		expect(await createUploadSessionWithinQuota(db, input, 100)).toBe(accepted);
		expect((await getUploadSessionById(db, input.id)) !== null).toBe(accepted);
	});
});

describe("ciclo de una subida", () => {
	async function newSession(extra: Record<string, unknown> = {}) {
		const input = { ...(await uploadInput(await newOwner(), 60)), ...extra };
		await createUploadSessionWithinQuota(getDb().db, input, 100);
		return input;
	}

	test("guarda la suma de comprobación y la caducidad", async () => {
		const expiresAt = new Date("2030-01-02T03:04:05.000Z");
		const { id } = await newSession({
			checksumAlgorithm: "sha256",
			finalChecksum: "abc123",
			expiresAt,
		});
		expect(await getUploadSessionById(getDb().db, id)).toMatchObject({
			status: "created",
			receivedBytes: 0,
			checksumAlgorithm: "sha256",
			finalChecksum: "abc123",
			expiresAt,
		});
	});

	test("el avance anota los bytes y pasa a «uploading»", async () => {
		const { db } = getDb();
		const { id } = await newSession();
		await updateUploadSessionProgress(db, id, { receivedBytes: 20 });
		expect(await getUploadSessionById(db, id)).toMatchObject({
			status: "uploading",
			receivedBytes: 20,
		});
	});

	test.each(["completed", "cancelled", "failed"] as const)(
		"un aviso de avance que llega tarde no reabre una subida «%s»",
		async (status) => {
			const { db } = getDb();
			const { id, resourceId } = await newSession();
			if (status === "completed") {
				const url = "/uploads/fichero.pdf";
				const media = await createMediaItem(db, {
					resourceId,
					type: "file",
					url,
				});
				await completeUploadSession(db, id, {
					receivedBytes: 60,
					publicUrl: url,
					mediaItemId: media.id,
				});
			} else if (status === "cancelled") {
				await cancelUploadSession(db, id);
			} else {
				await failUploadSession(db, id, {});
			}
			await updateUploadSessionProgress(db, id, { receivedBytes: 7 });
			const session = await getUploadSessionById(db, id);
			expect(session?.status).toBe(status);
			expect(session?.receivedBytes).not.toBe(7);
		},
	);

	test("un fallo guarda su código y su mensaje, o nada si no los hay", async () => {
		const { db } = getDb();
		const { id: withDetail } = await newSession();
		await failUploadSession(db, withDetail, {
			code: "checksum",
			message: "La suma no coincide",
		});
		expect(await getUploadSessionById(db, withDetail)).toMatchObject({
			status: "failed",
			errorCode: "checksum",
			errorMessage: "La suma no coincide",
		});
		const { id: bare } = await newSession();
		await failUploadSession(db, bare, {});
		expect(await getUploadSessionById(db, bare)).toMatchObject({
			status: "failed",
			errorCode: null,
			errorMessage: null,
		});
	});
});
