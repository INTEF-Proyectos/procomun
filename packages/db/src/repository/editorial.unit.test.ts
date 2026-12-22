import { beforeEach, describe, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import {
	applyEditorialTransition,
	createResource,
	createReviewComment,
	EditorialTransitionError,
	ensureUser,
	getResourceById,
	listEditorialEvents,
	listReviewComments,
	recordEditorialEvent,
	updateResource,
} from "../repository.ts";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import type { DrizzleDB } from "./shared.ts";

// Flujo de revisión editorial (#496): historial append-only, motivo
// obligatorio y hilo privado, todo escrito en la misma transacción.

describe("revisión editorial", () => {
	let client: PGlite;
	let db: DrizzleDB;
	let authorId: string;
	let curatorId: string;
	let resourceId: string;

	beforeEach(async () => {
		client = new PGlite();
		await createTables(client);
		db = drizzle(client, { schema }) as unknown as DrizzleDB;
		authorId = crypto.randomUUID();
		curatorId = crypto.randomUUID();
		await ensureUser(db, {
			id: authorId,
			email: `${authorId}@editorial.test`,
			name: "Autora",
			role: "author",
		});
		await ensureUser(db, {
			id: curatorId,
			email: `${curatorId}@editorial.test`,
			name: "Curadora",
			role: "curator",
		});
		await db.insert(schema.knowledgeAreas).values({
			id: "area-editorial",
			label: "Área editorial",
			blockId: "general",
			active: true,
		});
		const resource = await createResource(db, {
			title: `Recurso editorial ${crypto.randomUUID()}`,
			description: "Descripción completa",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			author: "Autora",
			createdBy: authorId,
			knowledgeAreaIds: ["area-editorial"],
		});
		resourceId = resource.id;
	});

	const author = () => ({ id: authorId, role: "author" });
	const curator = () => ({ id: curatorId, role: "curator" });

	async function submit() {
		return applyEditorialTransition(db, {
			resourceId,
			toStatus: "review",
			actor: author(),
		});
	}

	test("el author envía a revisión y queda el evento", async () => {
		await submit();
		const stored = await getResourceById(db, resourceId);
		expect(stored?.editorialStatus).toBe("review");
		// #496: el envío del author no lo convierte en curator asignado.
		expect(stored?.assignedCuratorId).toBeNull();
		const events = await listEditorialEvents(db, resourceId);
		expect(events).toHaveLength(1);
		expect(events[0]).toMatchObject({
			action: "submit",
			fromStatus: "draft",
			toStatus: "review",
			actorId: authorId,
			actorRole: "author",
		});
	});

	test("el editor no puede enviar a revisión", async () => {
		const editorId = crypto.randomUUID();
		await ensureUser(db, {
			id: editorId,
			email: `${editorId}@editorial.test`,
			name: "Editor",
			role: "editor",
		});
		await expect(
			applyEditorialTransition(db, {
				resourceId,
				toStatus: "review",
				actor: { id: editorId, role: "editor" },
			}),
		).rejects.toThrow(EditorialTransitionError);
		expect((await getResourceById(db, resourceId))?.editorialStatus).toBe(
			"draft",
		);
	});

	test("retirar con un motivo demasiado largo no llega a la base de datos", async () => {
		await submit();

		await expect(
			applyEditorialTransition(db, {
				resourceId,
				toStatus: "draft",
				actor: author(),
				reason: "x".repeat(5001),
			}),
		).rejects.toThrow(EditorialTransitionError);
		expect((await getResourceById(db, resourceId))?.editorialStatus).toBe(
			"review",
		);
	});

	test("pedir correcciones exige motivo y lo guarda en el evento", async () => {
		await submit();
		await expect(
			applyEditorialTransition(db, {
				resourceId,
				toStatus: "changes_requested",
				actor: curator(),
			}),
		).rejects.toThrow(EditorialTransitionError);

		await applyEditorialTransition(db, {
			resourceId,
			toStatus: "changes_requested",
			actor: curator(),
			reason: "Falta la licencia de las imágenes",
		});
		const stored = await getResourceById(db, resourceId);
		expect(stored?.editorialStatus).toBe("changes_requested");
		// La decisión del curator lo deja como responsable de la revisión.
		expect(stored?.assignedCuratorId).toBe(curatorId);
		const last = (await listEditorialEvents(db, resourceId)).at(-1);
		expect(last?.reason).toBe("Falta la licencia de las imágenes");
	});

	test("el author reenvía y el curator rechaza de forma definitiva", async () => {
		await submit();
		await applyEditorialTransition(db, {
			resourceId,
			toStatus: "changes_requested",
			actor: curator(),
			reason: "Corrige la accesibilidad",
		});
		await applyEditorialTransition(db, {
			resourceId,
			toStatus: "review",
			actor: author(),
		});
		await applyEditorialTransition(db, {
			resourceId,
			toStatus: "rejected",
			actor: curator(),
			reason: "Incumple la licencia",
		});
		expect((await getResourceById(db, resourceId))?.editorialStatus).toBe(
			"rejected",
		);
		// Definitivo: ni el author ni el curator vuelven a moverlo.
		for (const actor of [author(), curator()]) {
			await expect(
				applyEditorialTransition(db, {
					resourceId,
					toStatus: "review",
					actor,
				}),
			).rejects.toThrow(EditorialTransitionError);
		}
	});

	// #496 (2026-12-22): access is checked again on the locked row, so a
	// curator who opened it in corrections cannot restore it once archived.
	test("con la fila bloqueada, otro curator no restaura un archivado ajeno", async () => {
		await submit();
		await applyEditorialTransition(db, {
			resourceId,
			toStatus: "published",
			actor: curator(),
			checklist: { metadata: true, license: true, accessibility: true },
		});
		await applyEditorialTransition(db, {
			resourceId,
			toStatus: "archived",
			actor: curator(),
			reason: "Contenido obsoleto",
		});

		await expect(
			applyEditorialTransition(db, {
				resourceId,
				toStatus: "draft",
				actor: { id: crypto.randomUUID(), role: "curator" },
				reason: "Motivo pensado para las correcciones",
			}),
		).rejects.toThrow("Permisos insuficientes");
		expect((await getResourceById(db, resourceId))?.editorialStatus).toBe(
			"archived",
		);
	});

	test("aprobar exige la lista de comprobación y pone el sello", async () => {
		await submit();
		await expect(
			applyEditorialTransition(db, {
				resourceId,
				toStatus: "published",
				actor: curator(),
			}),
		).rejects.toThrow(EditorialTransitionError);

		await applyEditorialTransition(db, {
			resourceId,
			toStatus: "published",
			actor: curator(),
			checklist: { metadata: true, license: true, accessibility: true },
		});
		const resource = await getResourceById(db, resourceId);
		expect(resource?.editorialStatus).toBe("published");
		expect(resource?.validatedAt).not.toBeNull();
		expect(resource?.validationSource).toBe("review");
	});

	// Revisión de #729: los metadatos obligatorios se comprueban dentro de la
	// transacción, no solo en la ruta. La carrera real está en
	// editorial-race.integration.test.ts (PostgreSQL).
	test("no envía a revisión un recurso sin áreas ni deja evento", async () => {
		await updateResource(db, resourceId, { knowledgeAreaIds: [] });
		const error = await submit().catch((e: unknown) => e);
		expect(error).toBeInstanceOf(EditorialTransitionError);
		expect(
			(error as EditorialTransitionError).result.errors.map((e) => e.field),
		).toEqual(["knowledgeAreaIds"]);
		expect((await getResourceById(db, resourceId))?.editorialStatus).toBe(
			"draft",
		);
		expect(await listEditorialEvents(db, resourceId)).toEqual([]);
	});

	test("no publica un recurso en revisión al que le falta un campo obligatorio", async () => {
		await submit();
		await updateResource(db, resourceId, { license: "" });
		await expect(
			applyEditorialTransition(db, {
				resourceId,
				toStatus: "published",
				actor: curator(),
				checklist: { metadata: true, license: true, accessibility: true },
			}),
		).rejects.toThrow(EditorialTransitionError);
		const stored = await getResourceById(db, resourceId);
		expect(stored?.editorialStatus).toBe("review");
		expect(stored?.validatedAt).toBeNull();
		expect(await listEditorialEvents(db, resourceId)).toHaveLength(1);
	});

	test("devolver a borrador no exige los metadatos de la publicación", async () => {
		await submit();
		await updateResource(db, resourceId, { license: "" });
		await applyEditorialTransition(db, {
			resourceId,
			toStatus: "changes_requested",
			actor: curator(),
			reason: "Falta la licencia",
		});
		expect((await getResourceById(db, resourceId))?.editorialStatus).toBe(
			"changes_requested",
		);
	});

	test("si falla el evento, se deshace el cambio de estado", async () => {
		await submit();
		await expect(
			applyEditorialTransition(db, {
				resourceId,
				toStatus: "changes_requested",
				actor: curator(),
				reason: "Motivo válido",
				// jsonb no puede serializar un BigInt: el INSERT del evento falla
				// después del UPDATE, dentro de la misma transacción.
				details: { imposible: 1n } as unknown,
			}),
		).rejects.toThrow();
		expect((await getResourceById(db, resourceId))?.editorialStatus).toBe(
			"review",
		);
	});

	test("recordEditorialEvent guarda actor, rol, motivo y detalles", async () => {
		const event = await recordEditorialEvent(db, {
			resourceId,
			action: "archive",
			fromStatus: "published",
			toStatus: "archived",
			actorId: curatorId,
			actorRole: "curator",
			reason: "  Denuncia resuelta  ",
			details: { reportId: "r1" },
		});
		expect(event).toMatchObject({
			resourceId,
			action: "archive",
			fromStatus: "published",
			toStatus: "archived",
			actorId: curatorId,
			actorRole: "curator",
			reason: "Denuncia resuelta",
			details: { reportId: "r1" },
		});
		const events = await listEditorialEvents(db, resourceId);
		expect(events.at(-1)?.id).toBe(event?.id);
	});

	test("hilo privado: comentario con autor, rol, aspecto y estado", async () => {
		await submit();
		const comment = await createReviewComment(db, {
			resourceId,
			authorId: curatorId,
			authorRole: "curator",
			aspect: "accessibility",
			body: "Falta el texto alternativo de la imagen",
			statusAtTime: "review",
		});
		expect(comment?.id).toBeTruthy();
		const comments = await listReviewComments(db, resourceId);
		expect(comments).toHaveLength(1);
		expect(comments[0]).toMatchObject({
			authorId: curatorId,
			authorRole: "curator",
			aspect: "accessibility",
			body: "Falta el texto alternativo de la imagen",
			statusAtTime: "review",
		});
	});
});
