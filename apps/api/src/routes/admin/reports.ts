import {
	editorialActionFor,
	MAX_REVIEW_REASON_LENGTH,
} from "@procomun/db/editorial";
import * as repo from "@procomun/db/repository";
import { Hono } from "hono";
import { type AuthEnv, requireRole } from "../../auth/middleware.ts";
import {
	canManageCollection,
	canManageResource,
	getCurrentUser,
	hasMinRole,
} from "../../auth/roles.ts";
import { getDb } from "../../db.ts";
import { parsePagination } from "../../http/pagination.ts";

const reportRoutes = new Hono<AuthEnv>();

// All report management requires curator role (moderate permission)
reportRoutes.use("*", requireRole("curator"));

/**
 * Review de #661: la denuncia de una colección solo la ve y la atiende quien
 * gestiona la colección (`canManageCollection`). Si pasa a privada, el curator
 * ajeno pierde el acceso; su dueño y el admin lo conservan. Las de recursos no
 * cambian.
 */
async function canSeeReportTarget(
	user: ReturnType<typeof getCurrentUser>,
	report: { collectionId: string | null },
) {
	if (!report.collectionId) return true;
	const collection = await repo.getCollectionById(
		getDb().db,
		report.collectionId,
	);
	return !!collection && canManageCollection(user, collection);
}

// ---------------------------------------------------------------------------
// GET /reports — list reports with optional filters
// ---------------------------------------------------------------------------
reportRoutes.get("/", async (c) => {
	const { limit, offset } = parsePagination(c);
	const status = c.req.query("status");
	const reason = c.req.query("reason");
	const resourceId = c.req.query("resourceId");
	const collectionId = c.req.query("collectionId");
	const user = getCurrentUser(c);

	const result = await repo.listReports(getDb().db, {
		limit,
		offset,
		status: status || undefined,
		reason: reason || undefined,
		resourceId: resourceId || undefined,
		collectionId: collectionId || undefined,
		// El admin ve todas; el curator, solo las de colecciones que gestiona.
		collectionManagerId: hasMinRole(user.role, "admin") ? undefined : user.id,
	});

	return c.json(result);
});

// ---------------------------------------------------------------------------
// GET /reports/:id — get report detail
// ---------------------------------------------------------------------------
reportRoutes.get("/:id", async (c) => {
	const { id } = c.req.param();
	const report = await repo.getReportById(getDb().db, id);
	if (!report) {
		return c.json({ error: "Denuncia no encontrada" }, 404);
	}
	if (!(await canSeeReportTarget(getCurrentUser(c), report))) {
		return c.json({ error: "Permisos insuficientes" }, 403);
	}
	return c.json(report);
});

// ---------------------------------------------------------------------------
// PATCH /reports/:id — update report (change status, assign, resolve)
// ---------------------------------------------------------------------------
reportRoutes.patch("/:id", async (c) => {
	const { id } = c.req.param();
	const currentUser = getCurrentUser(c);

	const report = await repo.getReportById(getDb().db, id);
	if (!report) {
		return c.json({ error: "Denuncia no encontrada" }, 404);
	}

	const body = await c.req.json<{
		status?: string;
		resolution?: string;
		actionTaken?: string;
	}>();

	// Validate status
	if (
		body.status &&
		!repo.REPORT_STATUSES.includes(body.status as repo.ReportStatus)
	) {
		return c.json(
			{ error: `Estado inválido. Válidos: ${repo.REPORT_STATUSES.join(", ")}` },
			400,
		);
	}

	// Validate actionTaken
	if (
		body.actionTaken &&
		!repo.REPORT_ACTIONS.includes(body.actionTaken as repo.ReportAction)
	) {
		return c.json(
			{ error: `Acción inválida. Válidas: ${repo.REPORT_ACTIONS.join(", ")}` },
			400,
		);
	}

	// #539: una acción de recurso no vale para una colección, ni al revés.
	const target: repo.ReportTarget = report.collectionId
		? "collection"
		: "resource";
	if (
		body.actionTaken &&
		!repo.isReportActionAllowed(body.actionTaken as repo.ReportAction, target)
	) {
		return c.json(
			{
				error:
					target === "collection"
						? "Esa acción no se aplica a una colección"
						: "Esa acción no se aplica a un recurso",
			},
			400,
		);
	}

	// Review de #729: al desactivar, la resolución se copia al motivo del
	// evento editorial y el CHECK de la 0045 lo limita a 5000 caracteres. Se
	// valida antes de escribir para responder un error de campo y no un 500.
	if (
		body.actionTaken === "resource_deactivated" &&
		report.resourceId &&
		typeof body.resolution === "string" &&
		body.resolution.trim().length > MAX_REVIEW_REASON_LENGTH
	) {
		return c.json(
			{
				error: "Validación fallida",
				details: [
					{
						field: "resolution",
						message: `La resolución no puede superar ${MAX_REVIEW_REASON_LENGTH} caracteres`,
					},
				],
			},
			400,
		);
	}

	// La resolución y la acción van en una transacción: si falla la acción, la
	// denuncia no queda resuelta con el contenido intacto.
	const resolved = await getDb().db.transaction(async (tx: repo.DrizzleDB) => {
		// Review de #585: se lee y se bloquea el contenido dentro de la
		// transacción y se comprueba el permiso sobre su estado actual (puede
		// haber vuelto a borrador desde la denuncia). Sin permiso no se escribe nada.
		// Review de #661: en las de colecciones se comprueba siempre, aunque no
		// haya acción: si la colección ha pasado a privada, el curator ajeno no
		// puede ni cambiar el estado de la denuncia.
		// El estado de origen del recurso bloqueado se guarda para el historial
		// editorial de la desactivación (review de #729).
		let lockedResourceStatus: string | null = null;
		if (body.actionTaken || report.collectionId) {
			if (report.collectionId) {
				const locked = await repo.lockCollectionForUpdate(
					tx,
					report.collectionId,
				);
				if (!locked) return "not_found" as const;
				if (!canManageCollection(currentUser, locked)) {
					return "forbidden" as const;
				}
			} else if (report.resourceId) {
				const locked = await repo.lockResourceForUpdate(tx, report.resourceId);
				if (!locked) return "not_found" as const;
				lockedResourceStatus = locked.editorialStatus;
				if (!canManageResource(currentUser, locked)) {
					return "forbidden" as const;
				}
			} else {
				return "not_found" as const;
			}
		}
		await repo.updateReport(tx, id, {
			status: body.status as repo.ReportStatus | undefined,
			moderatorId: currentUser.id,
			resolution: body.resolution,
			actionTaken: body.actionTaken as repo.ReportAction | undefined,
		});
		// Se lee antes de la acción: con collection_deleted la denuncia se borra
		// con la colección (ON DELETE CASCADE) y se devuelve tal como quedó.
		const updated = await repo.getReportById(tx, id);

		if (body.actionTaken === "resource_deactivated" && report.resourceId) {
			// Review de #729: rechazado es terminal (#496) y archivar lo
			// reabriría (archived → draft). La desactivación no toca un recurso
			// rechazado: la denuncia se resuelve y el rechazo se conserva.
			if (lockedResourceStatus !== "rejected") {
				await repo.updateEditorialStatus(
					tx,
					report.resourceId,
					"archived",
					currentUser.id,
				);
				// Review de #729: archivar desde una denuncia también es una
				// decisión editorial. Se anota con su actor y su motivo en la misma
				// transacción que resuelve la denuncia; si falla, no queda nada a
				// medias. El CHECK de la 0025 garantiza que la denuncia apunta a un
				// recurso o a una colección, así que aquí ya se bloqueó el recurso.
				const fromStatus = lockedResourceStatus ?? "published";
				await repo.recordEditorialEvent(tx, {
					resourceId: report.resourceId,
					action: editorialActionFor(fromStatus, "archived"),
					fromStatus,
					toStatus: "archived",
					actorId: currentUser.id,
					actorRole: currentUser.role ?? null,
					reason: body.resolution,
					details: { reportId: id, actionTaken: "resource_deactivated" },
				});
			}
		} else if (body.actionTaken === "resource_deleted" && report.resourceId) {
			await repo.deleteResource(tx, report.resourceId);
		} else if (
			body.actionTaken === "collection_deactivated" &&
			report.collectionId
		) {
			await repo.updateCollection(tx, report.collectionId, {
				editorialStatus: "archived",
			});
		} else if (
			body.actionTaken === "collection_deleted" &&
			report.collectionId
		) {
			await repo.deleteCollection(tx, report.collectionId);
		}
		return updated;
	});

	if (resolved === "not_found") {
		return c.json({ error: "Contenido no encontrado" }, 404);
	}
	if (resolved === "forbidden") {
		return c.json({ error: "Permisos insuficientes" }, 403);
	}
	return c.json(resolved);
});

export { reportRoutes };
