import { describe, expect, test } from "bun:test";
import { getDb } from "../../../../apps/api/src/db.ts";
import { user } from "../schema/auth.ts";
import { createCollection } from "./collections.ts";
import {
	createReport,
	getReportById,
	listReports,
	updateReport,
} from "./reports.ts";
import { createResource } from "./resources.ts";

/** Cuenta propia de cada test: la base es compartida con el resto. */
async function newUser(): Promise<string> {
	const id = `denuncias-${crypto.randomUUID()}`;
	await getDb()
		.db.insert(user)
		.values({ id, email: `${id}@ejemplo.test` });
	return id;
}

async function newResource(createdBy: string): Promise<string> {
	const resource = await createResource(getDb().db, {
		title: `Denunciado ${crypto.randomUUID()}`,
		description: "desc",
		language: "es",
		license: "cc-by",
		resourceType: "documento",
		createdBy,
	});
	return resource.id;
}

async function pendingReport() {
	const { db } = getDb();
	const resourceId = await newResource(await newUser());
	const { id } = await createReport(db, { resourceId, reason: "spam" });
	return id;
}

describe("denuncias: alta", () => {
	test("guarda la explicación y empieza pendiente y sin resolver", async () => {
		const { db } = getDb();
		const reporterId = await newUser();
		const resourceId = await newResource(reporterId);
		const { id } = await createReport(db, {
			resourceId,
			reporterId,
			reason: "copyright",
			description: "La imagen de portada es mía",
		});

		expect(await getReportById(db, id)).toMatchObject({
			resourceId,
			collectionId: null,
			reporterId,
			reason: "copyright",
			description: "La imagen de portada es mía",
			status: "pending",
			moderatorId: null,
			resolution: null,
			actionTaken: null,
			resolvedAt: null,
		});
	});
});

describe("denuncias: qué colecciones ve cada curator (#613, #661)", () => {
	test("las suyas y las públicas ajenas; ni las privadas ni los borradores de otros", async () => {
		const { db } = getDb();
		const curatorId = await newUser();
		const otherId = await newUser();
		// Todas las denuncias del test comparten motivo y autoría únicos.
		const reporterId = await newUser();
		const report = async (
			owner: string,
			visibility: "public" | "private",
			editorialStatus: string,
		) => {
			const collection = await createCollection(db, {
				title: "Colección denunciada",
				description: "desc",
				curatorId: owner,
				visibility,
				editorialStatus,
			});
			const { id } = await createReport(db, {
				collectionId: collection.id,
				reporterId,
				reason: "other",
			});
			return id;
		};
		const own = await report(curatorId, "private", "draft");
		const otherPublic = await report(otherId, "public", "published");
		const otherPrivate = await report(otherId, "private", "published");
		const otherDraft = await report(otherId, "public", "draft");
		const ofResource = (
			await createReport(db, {
				resourceId: await newResource(otherId),
				reporterId,
				reason: "other",
			})
		).id;

		const visible = async (collectionManagerId?: string) => {
			const { data } = await listReports(db, {
				limit: 100,
				reason: "other",
				collectionManagerId,
			});
			return data
				.filter((row) => row.reporterId === reporterId)
				.map((row) => row.id)
				.sort();
		};

		expect(await visible(curatorId)).toEqual(
			[own, otherPublic, ofResource].sort(),
		);
		expect(await visible()).toEqual(
			[own, otherPublic, otherPrivate, otherDraft, ofResource].sort(),
		);
	});
});

describe("denuncias: seguimiento", () => {
	test.each(["resolved", "dismissed"] as const)(
		"al pasar a «%s» queda la fecha de resolución",
		async (status) => {
			const { db } = getDb();
			const id = await pendingReport();
			const before = new Date();
			await updateReport(db, id, { status });

			const report = await getReportById(db, id);
			expect(report?.status).toBe(status);
			expect(report?.resolvedAt?.getTime()).toBeGreaterThanOrEqual(
				before.getTime(),
			);
		},
	);

	test("ponerla en revisión no la da por resuelta y anota el cambio", async () => {
		const { db } = getDb();
		const id = await pendingReport();
		const created = await getReportById(db, id);
		const moderatorId = await newUser();
		await Bun.sleep(5);
		await updateReport(db, id, { status: "in_review", moderatorId });

		const report = await getReportById(db, id);
		expect(report).toMatchObject({
			status: "in_review",
			moderatorId,
			resolvedAt: null,
		});
		expect(report?.updatedAt.getTime()).toBeGreaterThan(
			created?.updatedAt.getTime() ?? Number.POSITIVE_INFINITY,
		);
	});

	test("guarda la resolución, permite vaciarla y no toca lo que no se envía", async () => {
		const { db } = getDb();
		const id = await pendingReport();
		await updateReport(db, id, {
			status: "resolved",
			resolution: "Se ha corregido la licencia",
			actionTaken: "resource_edited",
		});
		expect(await getReportById(db, id)).toMatchObject({
			resolution: "Se ha corregido la licencia",
			actionTaken: "resource_edited",
		});

		await updateReport(db, id, { resolution: "" });
		expect(await getReportById(db, id)).toMatchObject({
			status: "resolved",
			resolution: "",
			actionTaken: "resource_edited",
		});
	});
});
