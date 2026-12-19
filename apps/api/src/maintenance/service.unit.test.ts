import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { addDays } from "@procomun/db/maintenance-policy";
import type { DrizzleDB } from "@procomun/db/repository";
import * as repo from "@procomun/db/repository";
import * as schema from "@procomun/db/schema";
import { createTables } from "@procomun/db/setup";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import type { EmailMessage, EmailPort } from "../email/transport.ts";
import {
	MAINTENANCE_SETTINGS,
	resolveMaintenanceSettings,
	runMaintenancePolicy,
} from "./service.ts";
import { createMaintenanceStorage } from "./storage.ts";

/*
 * Una pasada completa del mantenimiento (#664) sobre un PGlite propio, con el
 * reloj fijo y un transporte de correo que se puede hacer fallar. Nunca contra
 * datos reales.
 */

const NOW = new Date("2026-12-14T09:00:00.000Z");
const LAUNCH = new Date("2025-01-10T00:00:00.000Z");

class RecordingEmail implements EmailPort {
	messages: EmailMessage[] = [];
	fail = false;

	async sendEmail(message: EmailMessage): Promise<void> {
		if (this.fail) throw new Error("SMTP caído");
		this.messages.push(message);
	}
}

class RecordingStorage {
	purged: Array<{
		uploads: string[];
		extractions: string[];
		thumbnails: string[];
	}> = [];
	fail = false;

	async purge(refs: {
		uploads: string[];
		extractions: string[];
		thumbnails: string[];
	}): Promise<void> {
		if (this.fail) throw new Error("disco no disponible");
		this.purged.push(refs);
	}
}

describe("ejecución del mantenimiento (#664)", () => {
	let client: PGlite;
	let db: DrizzleDB;
	let email: RecordingEmail;

	beforeEach(async () => {
		client = new PGlite();
		await createTables(client);
		db = drizzle(client, { schema }) as unknown as DrizzleDB;
		email = new RecordingEmail();
	});

	afterEach(async () => {
		await client.close();
	});

	async function makeUser(
		label: string,
		data: { lastLoginAt?: Date | null; role?: string } = {},
	) {
		const id = crypto.randomUUID();
		await repo.ensureUser(db, {
			id,
			email: `${label}-${id}@example.test`,
			name: `Cuenta ${label}`,
			role: data.role ?? "author",
		});
		await db
			.update(schema.user)
			.set({
				lastLoginAt: data.lastLoginAt ?? null,
				createdAt: new Date("2024-01-01T00:00:00Z"),
			})
			.where(eq(schema.user.id, id));
		return id;
	}

	async function makeResource(
		label: string,
		data: {
			createdBy?: string;
			lastViewedAt?: Date | null;
			status?: string;
			createdAt?: Date;
		} = {},
	) {
		const created = await repo.createResource(db, {
			title: `Recurso ${label} ${crypto.randomUUID()}`,
			description: "descripción",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			createdBy: data.createdBy,
			editorialStatus: data.status ?? "published",
		});
		await db
			.update(schema.resources)
			.set({ createdAt: data.createdAt ?? new Date("2024-01-01T00:00:00Z") })
			.where(eq(schema.resources.id, created.id));
		if (data.lastViewedAt) {
			await db.insert(schema.resourceViewCounts).values({
				resourceId: created.id,
				viewCount: 1,
				lastViewedAt: data.lastViewedAt,
			});
		}
		return created;
	}

	async function resourceRow(id: string) {
		const [row] = await db
			.select()
			.from(schema.resources)
			.where(eq(schema.resources.id, id));
		return row;
	}

	test("retira el recurso inactivo y avisa una sola vez", async () => {
		const owner = await makeUser("titular");
		const resource = await makeResource("antiguo", {
			createdBy: owner,
			lastViewedAt: addDays(NOW, -400),
		});

		const first = await runMaintenancePolicy({
			db,
			email,
			now: NOW,
			settings: { launchDate: LAUNCH, accountRemovalEnabled: false },
		});
		expect(first.alreadyRunning).toBe(false);
		expect(first.counts.withdrawn).toBe(1);
		expect(first.counts.withdrawalNoticesSent).toBe(1);
		expect((await resourceRow(resource.id))?.editorialStatus).toBe("draft");
		expect(email.messages).toHaveLength(1);
		expect(email.messages[0]?.subject).toContain("borrador");

		const second = await runMaintenancePolicy({
			db,
			email,
			now: NOW,
			settings: { launchDate: LAUNCH, accountRemovalEnabled: false },
		});
		expect(second.counts.withdrawn).toBe(0);
		expect(second.counts.withdrawalNoticesSent).toBe(0);
		expect(email.messages).toHaveLength(1);
	});

	test("un fallo de correo no marca el aviso y se reintenta", async () => {
		const owner = await makeUser("sin correo");
		const resource = await makeResource("pendiente", {
			createdBy: owner,
			lastViewedAt: addDays(NOW, -400),
		});
		email.fail = true;
		const failed = await runMaintenancePolicy({
			db,
			email,
			now: NOW,
			settings: { launchDate: LAUNCH, accountRemovalEnabled: false },
		});
		expect(failed.counts.withdrawn).toBe(1);
		expect(failed.counts.withdrawalNoticesSent).toBe(0);
		expect(failed.counts.errors).toBe(1);
		expect(
			(await resourceRow(resource.id))?.autoWithdrawalNotifiedAt,
		).toBeNull();

		email.fail = false;
		const retried = await runMaintenancePolicy({
			db,
			email,
			now: NOW,
			settings: { launchDate: LAUNCH, accountRemovalEnabled: false },
		});
		expect(retried.counts.withdrawalNoticesSent).toBe(1);
		expect(email.messages).toHaveLength(1);
	});

	test("sin aviso enviado no se elimina el recurso retirado", async () => {
		const owner = await makeUser("titular");
		const resource = await makeResource("retirado sin aviso", {
			createdBy: owner,
			status: "draft",
		});
		await db
			.update(schema.resources)
			.set({ autoWithdrawnAt: addDays(NOW, -120) })
			.where(eq(schema.resources.id, resource.id));
		const settings = { launchDate: LAUNCH, accountRemovalEnabled: false };

		// Lleva 120 días retirado, pero el correo nunca salió: no se borra.
		email.fail = true;
		await runMaintenancePolicy({ db, email, now: NOW, settings });
		expect((await resourceRow(resource.id))?.deletedAt).toBeNull();

		// Sale el aviso: el plazo vuelve a ser de 90 días desde hoy.
		email.fail = false;
		await runMaintenancePolicy({ db, email, now: NOW, settings });
		expect(email.messages).toHaveLength(1);
		expect((await resourceRow(resource.id))?.deletedAt).toBeNull();

		await runMaintenancePolicy({
			db,
			email,
			now: addDays(NOW, 90),
			settings,
		});
		expect((await resourceRow(resource.id))?.deletedAt).not.toBeNull();
	});

	test("la baja de cuentas está desactivada por defecto", async () => {
		await makeUser("inactiva", { lastLoginAt: addDays(NOW, -200) });
		const report = await runMaintenancePolicy({
			db,
			email,
			now: NOW,
			settings: resolveMaintenanceSettings({}, {}),
		});
		expect(report.accountRemovalEnabled).toBe(false);
		expect(report.counts.accountNoticesSent).toBe(0);
		expect(report.counts.accountsRemoved).toBe(0);
		expect(email.messages).toHaveLength(0);
	});

	test("con la fase activada avisa 30 días antes y solo entonces da de baja", async () => {
		const userId = await makeUser("inactiva", {
			lastLoginAt: addDays(NOW, -200),
		});
		const settings = { launchDate: LAUNCH, accountRemovalEnabled: true };

		const noticed = await runMaintenancePolicy({
			db,
			email,
			now: NOW,
			settings,
		});
		expect(noticed.counts.accountNoticesSent).toBe(1);
		expect(email.messages).toHaveLength(1);
		const notice = await repo.getAccountRemovalNotice(db, userId);
		expect(notice?.removeAfter).toEqual(addDays(NOW, 30));

		const beforeDue = await runMaintenancePolicy({
			db,
			email,
			now: addDays(NOW, 29),
			settings,
		});
		expect(beforeDue.counts.accountsRemoved).toBe(0);
		const [stillThere] = await db
			.select()
			.from(schema.user)
			.where(eq(schema.user.id, userId));
		expect(stillThere?.deletedAt).toBeNull();

		const due = await runMaintenancePolicy({
			db,
			email,
			now: addDays(NOW, 31),
			settings,
		});
		expect(due.counts.accountsRemoved).toBe(1);
		const [removed] = await db
			.select()
			.from(schema.user)
			.where(eq(schema.user.id, userId));
		expect(removed?.deletedAt).not.toBeNull();
		expect(removed?.email).toBe(`deleted-${userId}@invalid.local`);
		const [removal] = await db
			.select()
			.from(schema.accountRemovals)
			.where(eq(schema.accountRemovals.userId, userId));
		expect(removal?.origin).toBe("maintenance");
		expect(removal?.purgedAt).not.toBeNull();
	});

	test("un acceso durante el plazo cancela la baja", async () => {
		const userId = await makeUser("vuelve", {
			lastLoginAt: addDays(NOW, -200),
		});
		const settings = { launchDate: LAUNCH, accountRemovalEnabled: true };
		await runMaintenancePolicy({ db, email, now: NOW, settings });
		await db
			.update(schema.user)
			.set({ lastLoginAt: addDays(NOW, 1) })
			.where(eq(schema.user.id, userId));

		const report = await runMaintenancePolicy({
			db,
			email,
			now: addDays(NOW, 31),
			settings,
		});
		expect(report.counts.accountsRemoved).toBe(0);
		const [row] = await db
			.select()
			.from(schema.user)
			.where(eq(schema.user.id, userId));
		expect(row?.deletedAt).toBeNull();
		expect(await repo.getAccountRemovalNotice(db, userId)).toBeNull();
	});

	test("la simulación no cambia nada ni envía correos", async () => {
		const owner = await makeUser("simulación");
		const resource = await makeResource("simulado", {
			createdBy: owner,
			lastViewedAt: addDays(NOW, -400),
		});
		const report = await runMaintenancePolicy({
			db,
			email,
			now: NOW,
			dryRun: true,
			settings: { launchDate: LAUNCH, accountRemovalEnabled: false },
		});
		expect(report.dryRun).toBe(true);
		expect(report.counts.withdrawn).toBe(1);
		expect(report.counts.withdrawalNoticesSent).toBe(0);
		expect((await resourceRow(resource.id))?.editorialStatus).toBe("published");
		expect(email.messages).toHaveLength(0);
	});

	test("la simulación con más de 10.000 candidatos no se corta", async () => {
		await client.exec(`
			INSERT INTO resources (id, slug, title, description, license, resource_type, editorial_status)
			SELECT 'masiva-pub-' || i, 'masiva-pub-' || i, 'T' || i, 'D', 'cc-by', 'documento', 'published'
			FROM generate_series(1, 10050) AS i;
			INSERT INTO resources (id, slug, title, description, license, resource_type, editorial_status, created_at)
			SELECT 'masiva-borrador-' || i, 'masiva-borrador-' || i, 'T' || i, 'D', 'cc-by', 'documento', 'draft', '2024-01-01T00:00:00Z'::timestamp
			FROM generate_series(1, 10050) AS i;
		`);
		const report = await runMaintenancePolicy({
			db,
			email,
			now: NOW,
			dryRun: true,
			settings: { launchDate: LAUNCH, accountRemovalEnabled: false },
		});
		expect(report.counts.withdrawn).toBe(10050);
		expect(report.counts.neverPublishedDraftsDeleted).toBe(10050);
		expect(email.messages).toHaveLength(0);
		// La simulación no muta: siguen los 10.050 borradores.
		expect(
			await db
				.select({ id: schema.resources.id })
				.from(schema.resources)
				.where(eq(schema.resources.editorialStatus, "draft")),
		).toHaveLength(10050);
	}, 120_000);

	test("dos pasadas a la vez: la segunda no hace nada", async () => {
		const runId = await repo.startMaintenanceRun(db, {
			now: NOW,
			dryRun: false,
		});
		expect(runId).not.toBeNull();
		const second = await runMaintenancePolicy({
			db,
			email,
			now: NOW,
			settings: { launchDate: LAUNCH, accountRemovalEnabled: false },
		});
		expect(second.alreadyRunning).toBe(true);
		expect(second.runId).toBeNull();
		await repo.finishMaintenanceRun(db, runId as string, {
			now: NOW,
			status: "completed",
			counts: {},
		});
	});

	test("purga físicamente el borrador vencido y completa el diario", async () => {
		const resource = await makeResource("vencido", {
			status: "draft",
			createdAt: addDays(NOW, -200),
		});
		await db
			.update(schema.resources)
			.set({
				autoWithdrawnAt: addDays(NOW, -120),
				autoWithdrawalNotifiedAt: addDays(NOW, -120),
			})
			.where(eq(schema.resources.id, resource.id));
		const storage = new RecordingStorage();

		const report = await runMaintenancePolicy({
			db,
			email,
			now: NOW,
			settings: { launchDate: LAUNCH, accountRemovalEnabled: false },
			storage,
		});

		expect(report.counts.autoDraftsDeleted).toBe(1);
		expect(report.counts.errors).toBe(0);
		expect(await resourceRow(resource.id)).toBeUndefined();
		expect(storage.purged).toHaveLength(1);
		expect(await repo.listPendingResourcePurges(db, 10)).toHaveLength(0);
	});

	test("un fallo de almacenamiento deja la purga pendiente y se reanuda", async () => {
		const resource = await makeResource("vencido", {
			status: "draft",
			createdAt: addDays(NOW, -200),
		});
		await db
			.update(schema.resources)
			.set({
				autoWithdrawnAt: addDays(NOW, -120),
				autoWithdrawalNotifiedAt: addDays(NOW, -120),
			})
			.where(eq(schema.resources.id, resource.id));
		const storage = new RecordingStorage();
		storage.fail = true;

		const first = await runMaintenancePolicy({
			db,
			email,
			now: NOW,
			settings: { launchDate: LAUNCH, accountRemovalEnabled: false },
			storage,
		});
		expect(first.counts.errors).toBe(1);
		expect(await resourceRow(resource.id)).toBeUndefined();
		expect(await repo.listPendingResourcePurges(db, 10)).toHaveLength(1);

		storage.fail = false;
		const second = await runMaintenancePolicy({
			db,
			email,
			now: NOW,
			settings: { launchDate: LAUNCH, accountRemovalEnabled: false },
			storage,
		});
		expect(second.counts.resourcePurgesResumed).toBe(1);
		expect(await repo.listPendingResourcePurges(db, 10)).toHaveLength(0);
	});

	test("la simulación no purga ni deja diario", async () => {
		const resource = await makeResource("vencido", {
			status: "draft",
			createdAt: addDays(NOW, -200),
		});
		await db
			.update(schema.resources)
			.set({
				autoWithdrawnAt: addDays(NOW, -120),
				autoWithdrawalNotifiedAt: addDays(NOW, -120),
			})
			.where(eq(schema.resources.id, resource.id));
		const storage = new RecordingStorage();

		const report = await runMaintenancePolicy({
			db,
			email,
			now: NOW,
			dryRun: true,
			settings: { launchDate: LAUNCH, accountRemovalEnabled: false },
			storage,
		});

		expect(report.counts.autoDraftsDeleted).toBe(1);
		expect(await resourceRow(resource.id)).toBeDefined();
		expect(storage.purged).toHaveLength(0);
		expect(await repo.listPendingResourcePurges(db, 10)).toHaveLength(0);
	});

	test("purga los datos personales a los 30 días y borra los recursos no publicados", async () => {
		const userId = await makeUser("baja");
		await db
			.update(schema.user)
			.set({ deletedAt: addDays(NOW, -31) })
			.where(eq(schema.user.id, userId));
		const draft = await makeResource("borrador de la baja", {
			createdBy: userId,
			status: "draft",
			createdAt: addDays(NOW, -1),
		});
		const published = await makeResource("publicado de la baja", {
			createdBy: userId,
			status: "published",
			lastViewedAt: addDays(NOW, -1),
		});

		const report = await runMaintenancePolicy({
			db,
			email,
			now: NOW,
			settings: { launchDate: LAUNCH, accountRemovalEnabled: false },
			storage: new RecordingStorage(),
		});

		expect(report.counts.accountPersonalDataPurged).toBe(1);
		expect(report.counts.unpublishedResourcesDeleted).toBe(1);
		expect(await resourceRow(draft.id)).toBeUndefined();
		expect(await resourceRow(published.id)).toBeDefined();
		const [account] = await db
			.select()
			.from(schema.user)
			.where(eq(schema.user.id, userId));
		expect(account?.email).toBe(`deleted-${userId}@invalid.local`);
	});

	test("la pasada completa distingue un correo deleted- real de la lápida y es idempotente", async () => {
		// Regresión: el listado excluía deleted-%@invalid.local pero la
		// revalidación descartaba cualquier correo que empezara por deleted-.
		const real = await makeUser("baja con prefijo");
		await db
			.update(schema.user)
			.set({
				email: "deleted-ejemplo@example.org",
				deletedAt: addDays(NOW, -31),
			})
			.where(eq(schema.user.id, real));
		const draft = await makeResource("borrador de la baja", {
			createdBy: real,
			status: "draft",
			createdAt: addDays(NOW, -1),
		});

		const anonymized = await makeUser("baja ya purgada");
		await db
			.update(schema.user)
			.set({
				email: `deleted-${anonymized}@invalid.local`,
				deletedAt: addDays(NOW, -31),
			})
			.where(eq(schema.user.id, anonymized));
		const orphanDraft = await makeResource("borrador ya anonimizado", {
			createdBy: anonymized,
			status: "draft",
			createdAt: addDays(NOW, -1),
		});

		const settings = { launchDate: LAUNCH, accountRemovalEnabled: false };
		const first = await runMaintenancePolicy({
			db,
			email,
			now: NOW,
			settings,
			storage: new RecordingStorage(),
		});
		// La cuenta ya anonimizada no se anonimiza otra vez (solo cuenta la
		// real), pero su borrador pendiente sí se purga: es lo que queda de una
		// purga fallida (revisión de #737).
		expect(first.counts.accountPersonalDataPurged).toBe(1);
		expect(first.counts.unpublishedResourcesDeleted).toBe(2);
		expect(await resourceRow(draft.id)).toBeUndefined();
		expect(await resourceRow(orphanDraft.id)).toBeUndefined();
		const [account] = await db
			.select()
			.from(schema.user)
			.where(eq(schema.user.id, real));
		expect(account?.email).toBe(`deleted-${real}@invalid.local`);

		const second = await runMaintenancePolicy({
			db,
			email,
			now: NOW,
			settings,
			storage: new RecordingStorage(),
		});
		expect(second.counts.accountPersonalDataPurged).toBe(0);
		expect(second.counts.unpublishedResourcesDeleted).toBe(0);
	});

	test("un fallo de base al purgar un borrador de una baja lo reintenta en la pasada siguiente", async () => {
		// Regresión (revisión de #737): la purga del borrador fallaba antes de
		// confirmar, la cuenta se anonimizaba igual y el borrador pasaba a la
		// cuenta de sistema, fuera de cualquier reintento.
		const SHARED_THUMB = `/api/v1/thumbnails/${"a".repeat(64)}.webp`;
		const userId = await makeUser("baja");
		await db
			.update(schema.user)
			.set({ deletedAt: addDays(NOW, -31) })
			.where(eq(schema.user.id, userId));
		const failing = await makeResource("borrador que falla", {
			createdBy: userId,
			status: "draft",
			createdAt: addDays(NOW, -1),
		});
		const draft = await makeResource("borrador que se purga", {
			createdBy: userId,
			status: "draft",
			createdAt: addDays(NOW, -1),
		});
		const published = await makeResource("publicado de la baja", {
			createdBy: userId,
			status: "published",
			lastViewedAt: addDays(NOW, -1),
		});
		// Recursos ajenos: otra cuenta activa con un borrador y un publicado
		// que comparte la miniatura del borrador que falla.
		const other = await makeUser("ajena");
		const otherDraft = await makeResource("borrador ajeno", {
			createdBy: other,
			status: "draft",
			createdAt: addDays(NOW, -1),
		});
		const sharer = await makeResource("publicado ajeno", {
			createdBy: other,
			status: "published",
			lastViewedAt: addDays(NOW, -1),
		});
		await db
			.update(schema.resources)
			.set({ thumbnailUrl: SHARED_THUMB })
			.where(eq(schema.resources.id, failing.id));
		await db
			.update(schema.resources)
			.set({ thumbnailUrl: SHARED_THUMB })
			.where(eq(schema.resources.id, sharer.id));

		// Fallo determinista de base de datos solo para ese recurso: aborta la
		// transacción de la purga antes de confirmar.
		await client.exec(`
			CREATE FUNCTION fail_purge() RETURNS trigger AS $$
			BEGIN
				IF OLD.id = '${failing.id}' THEN
					RAISE EXCEPTION 'fallo inyectado';
				END IF;
				RETURN OLD;
			END $$ LANGUAGE plpgsql;
			CREATE TRIGGER fail_purge BEFORE DELETE ON resources
				FOR EACH ROW EXECUTE FUNCTION fail_purge();
		`);
		const settings = { launchDate: LAUNCH, accountRemovalEnabled: false };
		// Almacenamiento real con operaciones de fichero falsas: registra qué
		// borraría y aplica la protección de ficheros compartidos.
		const removed: string[] = [];
		const storage = createMaintenanceStorage({
			db,
			storageDir: "/almacen",
			ops: {
				unlink: async (file) => {
					removed.push(file);
				},
				removeDir: async (dir) => {
					removed.push(dir);
				},
			},
		});

		const first = await runMaintenancePolicy({
			db,
			email,
			now: NOW,
			settings,
			storage,
		});
		expect(first.counts.errors).toBe(1);
		expect(first.counts.accountPersonalDataPurged).toBe(1);
		expect(first.counts.unpublishedResourcesDeleted).toBe(1);
		expect(await resourceRow(draft.id)).toBeUndefined();
		// El borrador fallido sigue ligado a la lápida, no a la cuenta de sistema.
		expect((await resourceRow(failing.id))?.createdBy).toBe(userId);
		expect((await resourceRow(published.id))?.createdBy).toBe(
			repo.SYSTEM_ACCOUNT_USER_ID,
		);
		const [account] = await db
			.select()
			.from(schema.user)
			.where(eq(schema.user.id, userId));
		expect(account?.email).toBe(`deleted-${userId}@invalid.local`);
		expect(account?.name).toBeNull();
		// La transacción abortó: no queda diario a medias.
		expect(await repo.listPendingResourcePurges(db, 10)).toHaveLength(0);

		// El fallo persiste: la pasada siguiente lo vuelve a intentar y avisa.
		const retry = await runMaintenancePolicy({
			db,
			email,
			now: NOW,
			settings,
			storage,
		});
		expect(retry.counts.errors).toBe(1);
		expect(retry.counts.unpublishedResourcesDeleted).toBe(0);
		expect(await resourceRow(failing.id)).toBeDefined();

		await client.exec("DROP TRIGGER fail_purge ON resources;");
		const second = await runMaintenancePolicy({
			db,
			email,
			now: NOW,
			settings,
			storage,
		});
		expect(second.counts.errors).toBe(0);
		expect(second.counts.accountPersonalDataPurged).toBe(0);
		expect(second.counts.unpublishedResourcesDeleted).toBe(1);
		expect(await resourceRow(failing.id)).toBeUndefined();
		expect(await repo.listPendingResourcePurges(db, 10)).toHaveLength(0);
		// La miniatura compartida sigue referenciada por el recurso ajeno: no
		// se borra ningún fichero.
		expect(removed).toEqual([]);

		const third = await runMaintenancePolicy({
			db,
			email,
			now: NOW,
			settings,
			storage,
		});
		expect(third.counts.errors).toBe(0);
		expect(third.counts.accountPersonalDataPurged).toBe(0);
		expect(third.counts.unpublishedResourcesDeleted).toBe(0);
		expect(await resourceRow(published.id)).toBeDefined();
		expect(await resourceRow(otherDraft.id)).toBeDefined();
		expect(await resourceRow(sharer.id)).toBeDefined();
	});

	/**
	 * Tres borradores de una baja en lotes de 2: los dos primeros por id fallan
	 * siempre (disparador) y el tercero se puede purgar. Devuelve los ids en el
	 * orden del listado y la lista de intentos de borrado por recurso.
	 */
	async function threeDraftsFirstPageFailing(userId: string) {
		const ids: string[] = [];
		for (const label of ["a", "b", "c"]) {
			const draft = await makeResource(`borrador ${label}`, {
				createdBy: userId,
				status: "draft",
				createdAt: addDays(NOW, -1),
			});
			ids.push(draft.id);
		}
		ids.sort();
		const [first, second] = ids;
		await client.exec(`
			CREATE FUNCTION fail_purge() RETURNS trigger AS $$
			BEGIN
				IF OLD.id IN ('${first}', '${second}') THEN
					RAISE EXCEPTION 'fallo inyectado %', OLD.id;
				END IF;
				RETURN OLD;
			END $$ LANGUAGE plpgsql;
			CREATE TRIGGER fail_purge BEFORE DELETE ON resources
				FOR EACH ROW EXECUTE FUNCTION fail_purge();
		`);
		return ids as [string, string, string];
	}

	/** Ejecuta una pasada en lotes de 2 y anota cada recurso cuya purga falla. */
	async function runInPairs() {
		const failed: string[] = [];
		const original = console.error;
		console.error = (_message: unknown, data?: { resourceId?: string }) => {
			if (data?.resourceId) failed.push(data.resourceId);
		};
		try {
			const report = await runMaintenancePolicy({
				db,
				email,
				now: NOW,
				settings: { launchDate: LAUNCH, accountRemovalEnabled: false },
				storage: new RecordingStorage(),
				batchSize: 2,
			});
			return { report, failed };
		} finally {
			console.error = original;
		}
	}

	test("una primera página de purgas fallidas no impide purgar la siguiente (baja ya anonimizada)", async () => {
		// Regresión (revisión de #737): `purged === 0` cortaba el barrido y la
		// pasada siguiente volvía a empezar por el mismo par fallido.
		const userId = await makeUser("baja ya purgada");
		await db
			.update(schema.user)
			.set({
				email: `deleted-${userId}@invalid.local`,
				deletedAt: addDays(NOW, -31),
			})
			.where(eq(schema.user.id, userId));
		const [first, second, third] = await threeDraftsFirstPageFailing(userId);

		const { report, failed } = await runInPairs();

		expect(failed).toEqual([first, second]);
		expect(report.counts.errors).toBe(2);
		expect(report.counts.unpublishedResourcesDeleted).toBe(1);
		expect(await resourceRow(third)).toBeUndefined();
		expect((await resourceRow(first))?.createdBy).toBe(userId);
		expect((await resourceRow(second))?.createdBy).toBe(userId);
	});

	test("una primera página de purgas fallidas no impide purgar la siguiente (baja que se anonimiza)", async () => {
		const userId = await makeUser("baja");
		await db
			.update(schema.user)
			.set({ deletedAt: addDays(NOW, -31) })
			.where(eq(schema.user.id, userId));
		const [first, second, third] = await threeDraftsFirstPageFailing(userId);

		const { report, failed } = await runInPairs();

		expect(failed).toEqual([first, second]);
		expect(report.counts.errors).toBe(2);
		expect(report.counts.accountPersonalDataPurged).toBe(1);
		expect(report.counts.unpublishedResourcesDeleted).toBe(1);
		expect(await resourceRow(third)).toBeUndefined();
		expect((await resourceRow(first))?.createdBy).toBe(userId);
	});

	test("la configuración: baja apagada salvo «true» y fecha de lanzamiento", () => {
		expect(resolveMaintenanceSettings({}, {}).accountRemovalEnabled).toBe(
			false,
		);
		expect(
			resolveMaintenanceSettings(
				{ [MAINTENANCE_SETTINGS.accountRemoval]: "false" },
				{},
			).accountRemovalEnabled,
		).toBe(false);
		expect(
			resolveMaintenanceSettings(
				{
					[MAINTENANCE_SETTINGS.accountRemoval]: "true",
					[MAINTENANCE_SETTINGS.launchDate]: "2026-01-10",
				},
				{},
			),
		).toEqual({
			accountRemovalEnabled: true,
			launchDate: new Date("2026-01-10T00:00:00Z"),
		});
		expect(
			resolveMaintenanceSettings({}, { PRODUCTION_LAUNCH_DATE: "2026-02-01" })
				.launchDate,
		).toEqual(new Date("2026-02-01T00:00:00Z"));
	});
});
