import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import {
	ensureUser,
	importLegacyResourceWithElpx,
	markLegacyResourceCertified,
	markResourceContentChanged,
	revokeResourceValidation,
	unpublishUnreviewedLegacyResource,
	updateEditorialStatus,
	setResourceTagsByLabels,
	updateResource,
} from "../repository.ts";
import * as schema from "../schema/index.ts";
import { activityEvents } from "../schema/social.ts";
import { uploadSessions } from "../schema/uploads.ts";
import { createTables } from "../setup.ts";
import type { DrizzleDB } from "./shared.ts";

// Issue #420: los importados con `certified` activo llevan el sello
// «Validado» (validation_source = 'legacy', sin validated_by).

const SYSTEM_USER = "legacy-import-system-user";

function legacyInput(
	externalId: string,
	opts: { certified?: boolean; editorialStatus?: "published" | "draft" } = {},
) {
	return {
		resource: {
			externalId,
			importSource: "legacy-procomun",
			sourceUri: null,
			title: "Recurso legacy",
			description: "Descripción",
			language: "es",
			license: "cc-by",
			resourceType: "proyecto",
			subjects: [],
			levels: [],
			author: null,
			publisher: null,
			keywords: null,
			previewImageUrl: null,
			importedAt: new Date("2020-01-02T00:00:00.000Z"),
			editorialStatus: opts.editorialStatus ?? ("published" as const),
			certified: opts.certified,
		},
		elpx: {
			hash: `hash-${externalId}`,
			extractPath: `/tmp/${externalId}`,
			originalFilename: "recurso.elpx",
			hasPreview: false,
			elpxMetadata: null,
		},
		media: {
			uploadId: crypto.randomUUID(),
			ownerId: SYSTEM_USER,
			fileSize: 10,
			mimeType: "application/zip",
			url: "/api/v1/uploads/x/content",
			storageKey: `legacy/${externalId}`,
			finalChecksum: `sum-${externalId}`,
		},
	};
}

describe("sello de los importados con certified (#420)", () => {
	let db: DrizzleDB;
	let pglite: PGlite;

	beforeEach(async () => {
		pglite = new PGlite();
		await createTables(pglite);
		db = drizzle(pglite, { schema });
		await ensureUser(db, {
			id: SYSTEM_USER,
			email: "legacy-import@system.local",
			role: "admin",
		});
	});

	afterEach(async () => {
		await pglite.close();
	});

	async function row(id: string) {
		const [resource] = await db
			.select()
			.from(schema.resources)
			.where(eq(schema.resources.id, id));
		return resource;
	}

	describe("al importar", () => {
		test("un certificado publicado entra con el sello legacy", async () => {
			const { resourceId } = await importLegacyResourceWithElpx(
				db,
				legacyInput("cert-pub", { certified: true }),
			);

			const resource = await row(resourceId);
			expect(resource?.validatedAt).toBeInstanceOf(Date);
			expect(resource?.validationSource).toBe("legacy");
			expect(resource?.validatedBy).toBeNull();
		});

		test("un certificado que entra como borrador no lo lleva", async () => {
			const { resourceId } = await importLegacyResourceWithElpx(
				db,
				legacyInput("cert-draft", {
					certified: true,
					editorialStatus: "draft",
				}),
			);

			expect((await row(resourceId))?.validatedAt).toBeNull();
		});

		test("uno sin certified no lo lleva", async () => {
			const { resourceId } = await importLegacyResourceWithElpx(
				db,
				legacyInput("sin-cert"),
			);

			expect((await row(resourceId))?.validatedAt).toBeNull();
		});
	});

	describe("markLegacyResourceCertified (lo ya importado)", () => {
		async function imported(
			externalId: string,
			editorialStatus: "published" | "draft" = "published",
		) {
			return (
				await importLegacyResourceWithElpx(
					db,
					legacyInput(externalId, { editorialStatus }),
				)
			).resourceId;
		}

		test("marca un publicado sin sello ni cambios", async () => {
			const id = await imported("m1");

			const result = await markLegacyResourceCertified(
				db,
				"legacy-procomun",
				"m1",
				{ dryRun: false },
			);

			expect(result).toEqual({ outcome: "marked", resourceId: id, hints: [] });
			expect((await row(id))?.validationSource).toBe("legacy");
		});

		test("en seco no escribe nada", async () => {
			const id = await imported("m2");

			const result = await markLegacyResourceCertified(
				db,
				"legacy-procomun",
				"m2",
				{ dryRun: true },
			);

			expect(result.outcome).toBe("marked");
			expect((await row(id))?.validatedAt).toBeNull();
		});

		test("repetirlo no cambia nada", async () => {
			const id = await imported("m3");
			await markLegacyResourceCertified(db, "legacy-procomun", "m3", {
				dryRun: false,
			});
			const first = (await row(id))?.validatedAt;

			const again = await markLegacyResourceCertified(
				db,
				"legacy-procomun",
				"m3",
				{ dryRun: false },
			);

			expect(again).toEqual({ outcome: "already_validated", resourceId: id });
			expect((await row(id))?.validatedAt?.getTime()).toBe(first?.getTime());
		});

		test("no marca un borrador", async () => {
			const id = await imported("m4", "draft");

			const result = await markLegacyResourceCertified(
				db,
				"legacy-procomun",
				"m4",
				{ dryRun: false },
			);

			expect(result).toEqual({ outcome: "not_published", resourceId: id });
			expect((await row(id))?.validatedAt).toBeNull();
		});

		test("no marca uno editado después de importarlo", async () => {
			const id = await imported("m5");
			await updateResource(db, id, { title: "Editado tras importar" });
			await db.insert(activityEvents).values({
				id: crypto.randomUUID(),
				userId: SYSTEM_USER,
				type: "resource_updated",
				resourceId: id,
				description: "Actualizaste el recurso",
			});

			const result = await markLegacyResourceCertified(
				db,
				"legacy-procomun",
				"m5",
				{ dryRun: false },
			);

			expect(result).toEqual({ outcome: "edited", resourceId: id });
			expect((await row(id))?.validatedAt).toBeNull();
		});

		// Revisión de #587: etiquetas y adjuntos no dejan versión ni
		// `resource_updated`, así que hace falta una marca propia.
		test("no vuelve a sellar uno al que se le quitó el sello", async () => {
			const { resourceId: id } = await importLegacyResourceWithElpx(
				db,
				legacyInput("m7", { certified: true }),
			);
			await markResourceContentChanged(db, id);
			await revokeResourceValidation(db, id);

			const result = await markLegacyResourceCertified(
				db,
				"legacy-procomun",
				"m7",
				{ dryRun: false },
			);

			expect(result).toEqual({ outcome: "edited", resourceId: id });
			expect((await row(id))?.validatedAt).toBeNull();
		});

		test("no marca uno que volvió a borrador y se publicó de nuevo", async () => {
			const id = await imported("m8");
			await updateEditorialStatus(db, id, "archived", SYSTEM_USER);
			await updateEditorialStatus(db, id, "draft", SYSTEM_USER);
			await updateEditorialStatus(db, id, "published", SYSTEM_USER);

			const result = await markLegacyResourceCertified(
				db,
				"legacy-procomun",
				"m8",
				{ dryRun: false },
			);

			expect(result).toEqual({ outcome: "edited", resourceId: id });
		});

		test("no marca uno con un adjunto subido después de importarlo", async () => {
			const id = await imported("m9");
			await db.insert(uploadSessions).values({
				id: crypto.randomUUID(),
				resourceId: id,
				ownerId: SYSTEM_USER,
				originalFilename: "anexo.pdf",
				mimeType: "application/pdf",
				storageKey: `resource/${id}/anexo.pdf`,
				status: "completed",
			});

			const result = await markLegacyResourceCertified(
				db,
				"legacy-procomun",
				"m9",
				{ dryRun: false },
			);

			expect(result).toEqual({ outcome: "edited", resourceId: id });
		});

		// #662: la elegibilidad se comprueba en el propio UPDATE. Una edición
		// entre la lectura y la escritura deja el recurso sin sello.
		test("no sella uno editado entre la lectura y la escritura", async () => {
			const id = await imported("r1");

			const result = await markLegacyResourceCertified(
				db,
				"legacy-procomun",
				"r1",
				{
					dryRun: false,
					beforeWrite: async () => {
						await updateResource(db, id, { title: "Editado a la vez" });
						await markResourceContentChanged(db, id);
					},
				},
			);

			expect(result).toEqual({ outcome: "edited", resourceId: id });
			expect((await row(id))?.validatedAt).toBeNull();
		});

		test("no cuenta como marcado uno que otro proceso selló antes", async () => {
			const id = await imported("r2");
			let firstSeal: Date | null | undefined;

			const result = await markLegacyResourceCertified(
				db,
				"legacy-procomun",
				"r2",
				{
					dryRun: false,
					beforeWrite: async () => {
						await markLegacyResourceCertified(db, "legacy-procomun", "r2", {
							dryRun: false,
						});
						firstSeal = (await row(id))?.validatedAt;
					},
				},
			);

			expect(result).toEqual({ outcome: "already_validated", resourceId: id });
			expect((await row(id))?.validatedAt?.getTime()).toBe(
				firstSeal?.getTime(),
			);
		});

		test("no sella uno que pasó a borrador entre la lectura y la escritura", async () => {
			const id = await imported("r3");

			const result = await markLegacyResourceCertified(
				db,
				"legacy-procomun",
				"r3",
				{
					dryRun: false,
					beforeWrite: async () => {
						await db
							.update(schema.resources)
							.set({ editorialStatus: "draft" })
							.where(eq(schema.resources.id, id));
					},
				},
			);

			expect(result).toEqual({ outcome: "not_published", resourceId: id });
			expect((await row(id))?.validatedAt).toBeNull();
		});

		// #662: sin `content_changed_at` (antes de la 0037), cambiar solo las
		// etiquetas no dejaba otra marca que la fecha del enlace. Se avisa en el
		// informe; no impide el sello.
		test("avisa de etiquetas libres añadidas después de importar", async () => {
			const id = await imported("h1");
			await db
				.update(uploadSessions)
				.set({ createdAt: new Date(Date.now() - 60 * 60 * 1000) })
				.where(eq(uploadSessions.resourceId, id));
			await setResourceTagsByLabels(db, id, ["etiqueta nueva"]);

			const result = await markLegacyResourceCertified(
				db,
				"legacy-procomun",
				"h1",
				{ dryRun: true },
			);

			expect(result).toEqual({
				outcome: "marked",
				resourceId: id,
				hints: ["tags_after_import"],
			});
		});

		test("no avisa de las etiquetas puestas al importar", async () => {
			const id = await imported("h2");
			await setResourceTagsByLabels(db, id, ["de origen"]);

			const result = await markLegacyResourceCertified(
				db,
				"legacy-procomun",
				"h2",
				{ dryRun: true },
			);

			expect(result).toEqual({ outcome: "marked", resourceId: id, hints: [] });
		});

		test("--fix-published quita el sello al pasar a borrador", async () => {
			const id = await imported("m6");
			await markLegacyResourceCertified(db, "legacy-procomun", "m6", {
				dryRun: false,
			});

			const result = await unpublishUnreviewedLegacyResource(
				db,
				"legacy-procomun",
				"m6",
				{ dryRun: false },
			);

			expect(result).toEqual({ outcome: "unpublished", resourceId: id });
			const resource = await row(id);
			expect(resource?.editorialStatus).toBe("draft");
			expect(resource?.validatedAt).toBeNull();
			expect(resource?.validationSource).toBeNull();
		});

		test("no encuentra lo que no se importó", async () => {
			expect(
				await markLegacyResourceCertified(db, "legacy-procomun", "nada", {
					dryRun: false,
				}),
			).toEqual({ outcome: "not_found", resourceId: null });
		});
	});
});
