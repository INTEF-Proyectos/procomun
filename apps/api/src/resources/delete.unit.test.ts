import { describe, expect, test } from "bun:test";
import * as repo from "@procomun/db/repository";
import { activityEvents } from "@procomun/db/schema";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db.ts";
import { deleteManagedResource } from "./delete.ts";

// #768: el borrado decide el permiso sobre la fila bloqueada y deja un único
// evento de actividad en la misma transacción. Las carreras con dos conexiones
// están en delete-race.integration.test.ts (PostgreSQL real).

const db = () => getDb().db;
const describeDeletion = (title: string) => `Eliminaste el recurso «${title}»`;

async function sessionUser(role: string) {
	const id = `${role}-${crypto.randomUUID()}`;
	await repo.ensureUser(db(), { id, role, email: `${id}@local.invalid` });
	return { id, role };
}

async function resource(createdBy: string, editorialStatus: string) {
	const title = `Recurso ${crypto.randomUUID()}`;
	const created = await repo.createResource(db(), {
		title,
		description: "Descripción completa del recurso",
		language: "es",
		license: "cc-by",
		resourceType: "documento",
		author: "Autora de prueba",
		createdBy,
		editorialStatus,
		knowledgeAreaIds: ["matematicas"],
	});
	return { ...created, title };
}

async function deletionEvents(resourceId: string) {
	return db()
		.select()
		.from(activityEvents)
		.where(
			and(
				eq(activityEvents.resourceId, resourceId),
				eq(activityEvents.type, "resource_deleted"),
			),
		);
}

describe("deleteManagedResource (#768)", () => {
	test("borra lo que el usuario gestiona y registra un único evento", async () => {
		const curator = await sessionUser("curator");
		const author = await sessionUser("author");
		const target = await resource(author.id, "review");

		expect(
			await deleteManagedResource(db(), curator, target.id, describeDeletion),
		).toBe("deleted");

		expect(await repo.getResourceById(db(), target.id)).toBeNull();
		const events = await deletionEvents(target.id);
		expect(events).toHaveLength(1);
		expect(events[0]?.userId).toBe(curator.id);
		expect(events[0]?.description).toBe(describeDeletion(target.title));
	});

	test("un recurso ya borrado no cuenta un segundo éxito ni otro evento", async () => {
		const admin = await sessionUser("admin");
		const target = await resource(admin.id, "draft");

		await deleteManagedResource(db(), admin, target.id, describeDeletion);
		expect(
			await deleteManagedResource(db(), admin, target.id, describeDeletion),
		).toBe("not_found");
		expect(await deletionEvents(target.id)).toHaveLength(1);
	});

	test("el curator no borra el borrador privado de otro autor", async () => {
		const curator = await sessionUser("curator");
		const author = await sessionUser("author");
		const draft = await resource(author.id, "draft");

		expect(
			await deleteManagedResource(db(), curator, draft.id, describeDeletion),
		).toBe("forbidden");
		expect(await repo.getResourceById(db(), draft.id)).not.toBeNull();
		expect(await deletionEvents(draft.id)).toHaveLength(0);
	});

	test("si no se puede registrar la actividad, el recurso no se borra", async () => {
		const owner = await sessionUser("author");
		const target = await resource(owner.id, "draft");
		// Un admin sin fila en `user`: la clave ajena del evento falla dentro
		// de la transacción y el borrado se deshace con él.
		const missing = { id: `ghost-${crypto.randomUUID()}`, role: "admin" };

		await expect(
			deleteManagedResource(db(), missing, target.id, describeDeletion),
		).rejects.toThrow();
		expect(await repo.getResourceById(db(), target.id)).not.toBeNull();
		expect(await deletionEvents(target.id)).toHaveLength(0);
	});
});
