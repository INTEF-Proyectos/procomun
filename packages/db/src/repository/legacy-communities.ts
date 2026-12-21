import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type {
	LegacyCommunityContentRef,
	LegacyCommunityUserRef,
	MappedLegacyCommunity,
} from "../legacy-import/community.ts";
import { LEGACY_IMPORT_SYSTEM_USER_ID } from "../legacy-import/system-user.ts";
import { lowerEmail, user } from "../schema/auth.ts";
import {
	communities,
	communityLegacyRelations,
	communityLegacyResolutions,
	communityMembers,
	communityResources,
	communityTags,
} from "../schema/communities.ts";
import { resources } from "../schema/resources.ts";
import {
	keywordIndex,
	MAX_KEYWORD_SELECTIONS,
	matchLegacyLabels,
	normalizeKeywordKey,
} from "../tags/keyword-catalog.ts";
import {
	activeAccountSql,
	countActiveCommunityAdmins,
	lockCommunity,
	lockCommunityAdminGuard,
	recordCommunityEvent,
} from "./community-members.ts";
import { listKeywordCatalog } from "./keyword-catalog.ts";
import type { DrizzleDB } from "./shared.ts";

/**
 * Importador de comunidades del Procomún antiguo (#495, épica 006 F4).
 *
 * - Idempotente por (`import_source`, `external_id`). El estado solo se decide
 *   al crear: `published` = 1 y un administrador resuelto → `published`; si
 *   no, `draft`. Reimportar nunca cambia el estado (R-1).
 * - Cada relación del JSON queda en `community_legacy_relations`: `applied`
 *   (no se vuelve a aplicar aunque la membresía o el enlace ya no estén) o
 *   `pending` con el motivo. Solo se reintentan las pendientes y las nuevas.
 * - Una membresía que ya existe no cambia de rol.
 * - Identidad por UID (R-5): la cuenta `legacy-procomun:user:<uid>`. El
 *   correo del JSON solo sirve para detectar un `identity_conflict`; no se
 *   guarda en ningún sitio ni sale en el resultado.
 * - Una resolución manual vigente (R-7) evita el conflicto si su cuenta es la
 *   que resuelve el UID.
 * - Título, descripción, modalidad, alias y etiquetas solo se fijan al crear:
 *   después son de la plataforma. Al reimportar solo se actualizan
 *   `legacy_search_id` y `legacy_urls`.
 */

export type LegacyCommunityRelationKind = "member" | "admin" | "ode" | "post";

export type LegacyCommunityPendingReason =
	/** No hay cuenta con el UID ni otra con el correo. */
	| "unresolved_user"
	/** La cuenta del UID está dada de baja o bloqueada. */
	| "inactive_user"
	/** UID y correo apuntan a cuentas distintas (R-5). */
	| "identity_conflict"
	/**
	 * No se conoce el idElasticSearch del ODE o artículo: el JSON solo trae el
	 * ID de Drupal (Q-11) y no está, o es ambiguo, en `--resources-dir` (#493).
	 */
	| "missing_search_id"
	/** No hay recurso importado con ese idElasticSearch. */
	| "not_imported"
	/** El recurso está dado de baja. */
	| "deleted_resource";

export type LegacyCommunityNotice = "no_admin" | "admin_resolved_draft";

export interface LegacyCommunityPendingRelation {
	/** Nulo en seco, cuando aún no hay fila. */
	relationId: string | null;
	kind: LegacyCommunityRelationKind;
	legacyId: string;
	legacySearchId: string | null;
	reason: LegacyCommunityPendingReason;
}

type RelationCounts = {
	applied: number;
	alreadyApplied: number;
	pending: number;
};

export interface ImportLegacyCommunityResult {
	outcome:
		"created" | "updated" | "unchanged" | "would_create" | "would_update";
	/** Nulo en seco cuando la comunidad aún no existe. */
	communityId: string | null;
	status: string;
	relations: Record<LegacyCommunityRelationKind, RelationCounts>;
	pending: LegacyCommunityPendingRelation[];
	/** Relaciones aplicadas en esta pasada gracias a una resolución manual. */
	appliedByResolution: Array<{
		kind: "member" | "admin";
		legacyId: string;
		userId: string;
	}>;
	notices: LegacyCommunityNotice[];
	tagIssues?: { unmatched?: number; ambiguous?: number; overLimit?: boolean };
}

type Desired = {
	kind: LegacyCommunityRelationKind;
	legacyId: string;
	legacySearchId: string | null;
	email: string | null;
};

type Evaluation =
	| { targetId: string; resolutionId: string | null }
	| { reason: LegacyCommunityPendingReason };

type PreviousRelation = {
	id: string;
	status: string;
	reason: string | null;
	legacySearchId: string | null;
};

type Plan = {
	desired: Desired;
	previous?: PreviousRelation;
	evaluation: Evaluation;
};

const KINDS: LegacyCommunityRelationKind[] = ["admin", "member", "ode", "post"];

function relationKey(kind: string, legacyId: string) {
	return `${kind}\u0000${legacyId}`;
}

function desiredRelations(community: MappedLegacyCommunity): Desired[] {
	const users = (kind: "admin" | "member", refs: LegacyCommunityUserRef[]) =>
		refs.map((ref) => ({
			kind,
			legacyId: ref.legacyId,
			legacySearchId: null,
			email: ref.email,
		}));
	const content = (kind: "ode" | "post", refs: LegacyCommunityContentRef[]) =>
		refs.map((ref) => ({
			kind,
			legacyId: ref.legacyId,
			legacySearchId: ref.searchId,
			email: null,
		}));
	return [
		...users("admin", community.admins),
		...users("member", community.members),
		...content("ode", community.odes),
		...content("post", community.posts),
	];
}

async function loadAccounts(db: DrizzleDB, desired: Desired[]) {
	const users = desired.filter(
		(item) => item.kind === "admin" || item.kind === "member",
	);
	const ids = [...new Set(users.map((item) => item.legacyId))];
	const emails = [
		...new Set(users.flatMap((item) => (item.email ? [item.email] : []))),
	];
	const byId = new Map<string, { active: boolean }>();
	const byEmail = new Map<string, string>();
	if (ids.length) {
		const rows = await db
			.select({
				id: user.id,
				active: sql<boolean>`(${activeAccountSql})`,
			})
			.from(user)
			.where(inArray(user.id, ids));
		for (const row of rows) byId.set(row.id, { active: Boolean(row.active) });
	}
	if (emails.length) {
		const rows = await db
			.select({ id: user.id, email: lowerEmail(user.email) })
			.from(user)
			.where(
				and(
					inArray(lowerEmail(user.email), emails),
					ne(user.id, LEGACY_IMPORT_SYSTEM_USER_ID),
				),
			);
		for (const row of rows) byEmail.set(String(row.email), row.id);
	}
	return { byId, byEmail };
}

async function loadResources(
	db: DrizzleDB,
	importSource: string,
	desired: Desired[],
) {
	const searchIds = [
		...new Set(
			desired.flatMap((item) =>
				(item.kind === "ode" || item.kind === "post") && item.legacySearchId
					? [item.legacySearchId]
					: [],
			),
		),
	];
	const bySearchId = new Map<string, { id: string; deleted: boolean }>();
	if (searchIds.length) {
		const rows = await db
			.select({
				id: resources.id,
				externalId: resources.externalId,
				deletedAt: resources.deletedAt,
			})
			.from(resources)
			.where(
				and(
					eq(resources.importSource, importSource),
					inArray(resources.externalId, searchIds),
				),
			);
		for (const row of rows) {
			if (row.externalId) {
				bySearchId.set(row.externalId, {
					id: row.id,
					deleted: row.deletedAt !== null,
				});
			}
		}
	}
	return bySearchId;
}

async function loadCurrentResolutions(db: DrizzleDB, communityId: string) {
	const rows = await db
		.select({
			id: communityLegacyResolutions.id,
			kind: communityLegacyResolutions.kind,
			legacyId: communityLegacyResolutions.legacyId,
			userId: communityLegacyResolutions.userId,
		})
		.from(communityLegacyResolutions)
		.where(
			and(
				eq(communityLegacyResolutions.communityId, communityId),
				isNull(communityLegacyResolutions.revokedAt),
			),
		);
	return new Map(
		rows.map((row) => [relationKey(row.kind, row.legacyId), row] as const),
	);
}

async function loadPreviousRelations(db: DrizzleDB, communityId: string) {
	const rows = await db
		.select({
			id: communityLegacyRelations.id,
			kind: communityLegacyRelations.kind,
			legacyId: communityLegacyRelations.legacyId,
			status: communityLegacyRelations.status,
			reason: communityLegacyRelations.reason,
			legacySearchId: communityLegacyRelations.legacySearchId,
		})
		.from(communityLegacyRelations)
		.where(eq(communityLegacyRelations.communityId, communityId));
	return new Map(
		rows.map((row) => [relationKey(row.kind, row.legacyId), row] as const),
	);
}

/**
 * R-5 y R-7: el UID manda. El correo solo detecta conflictos, y una
 * resolución vigente vale si su cuenta es la que resuelve ahora el UID.
 */
function evaluateUser(
	desired: Desired,
	accounts: Awaited<ReturnType<typeof loadAccounts>>,
	resolutions: Awaited<ReturnType<typeof loadCurrentResolutions>>,
): Evaluation {
	const uidAccount = accounts.byId.get(desired.legacyId);
	const emailAccount = desired.email
		? accounts.byEmail.get(desired.email)
		: undefined;
	if (uidAccount?.active) {
		if (!emailAccount || emailAccount === desired.legacyId) {
			return { targetId: desired.legacyId, resolutionId: null };
		}
		const resolution = resolutions.get(
			relationKey(desired.kind, desired.legacyId),
		);
		return resolution?.userId === desired.legacyId
			? { targetId: desired.legacyId, resolutionId: resolution.id }
			: { reason: "identity_conflict" };
	}
	if (emailAccount && emailAccount !== desired.legacyId) {
		return { reason: "identity_conflict" };
	}
	return { reason: uidAccount ? "inactive_user" : "unresolved_user" };
}

function evaluateContent(
	desired: Desired,
	bySearchId: Awaited<ReturnType<typeof loadResources>>,
): Evaluation {
	if (!desired.legacySearchId) return { reason: "missing_search_id" };
	const row = bySearchId.get(desired.legacySearchId);
	if (!row) return { reason: "not_imported" };
	if (row.deleted) return { reason: "deleted_resource" };
	return { targetId: row.id, resolutionId: null };
}

function pendingNeedsWrite(plan: Plan) {
	if (!("reason" in plan.evaluation)) return true;
	return (
		!plan.previous ||
		plan.previous.reason !== plan.evaluation.reason ||
		plan.previous.legacySearchId !== plan.desired.legacySearchId
	);
}

/** Escribe la relación y, si se resolvió, la membresía o el enlace. */
async function writePlan(tx: DrizzleDB, communityId: string, plan: Plan) {
	const now = new Date();
	const { desired, evaluation, previous } = plan;
	if ("targetId" in evaluation) {
		if (desired.kind === "admin" || desired.kind === "member") {
			// Si ya es miembro no se toca su rol (R-1).
			await tx
				.insert(communityMembers)
				.values({
					communityId,
					userId: evaluation.targetId,
					role: desired.kind,
					addedBy: LEGACY_IMPORT_SYSTEM_USER_ID,
					joinedAt: now,
				})
				.onConflictDoNothing();
		} else {
			await tx
				.insert(communityResources)
				.values({
					communityId,
					resourceId: evaluation.targetId,
					addedBy: LEGACY_IMPORT_SYSTEM_USER_ID,
					addedAt: now,
				})
				.onConflictDoNothing();
		}
	}
	const values = {
		legacySearchId: desired.legacySearchId,
		status: "targetId" in evaluation ? "applied" : "pending",
		reason: "reason" in evaluation ? evaluation.reason : null,
		targetId: "targetId" in evaluation ? evaluation.targetId : null,
		resolutionId: "targetId" in evaluation ? evaluation.resolutionId : null,
		appliedAt: "targetId" in evaluation ? now : null,
		updatedAt: now,
	};
	if (previous) {
		await tx
			.update(communityLegacyRelations)
			.set(values)
			.where(eq(communityLegacyRelations.id, previous.id));
		return previous.id;
	}
	const id = crypto.randomUUID();
	await tx.insert(communityLegacyRelations).values({
		id,
		communityId,
		kind: desired.kind,
		legacyId: desired.legacyId,
		createdAt: now,
		...values,
	});
	return id;
}

/**
 * Revalida en la transacción las resoluciones que el plan va a aplicar: una
 * revocación confirmada después de cargarlas no debe usarse (R-7). El bloqueo
 * compartido de la fila hace que la revocación espere si llega después, y que
 * esta pasada vea revocada la que llegó antes.
 */
async function revalidateResolutions(tx: DrizzleDB, plans: Plan[]) {
	const ids = [
		...new Set(
			plans.flatMap((plan) =>
				"targetId" in plan.evaluation && plan.evaluation.resolutionId
					? [plan.evaluation.resolutionId]
					: [],
			),
		),
	];
	if (ids.length === 0) return;
	const rows = await tx
		.select({ id: communityLegacyResolutions.id })
		.from(communityLegacyResolutions)
		.where(
			and(
				inArray(communityLegacyResolutions.id, ids),
				isNull(communityLegacyResolutions.revokedAt),
			),
		)
		.for("share");
	const valid = new Set(rows.map((row) => row.id));
	for (const plan of plans) {
		if (
			"targetId" in plan.evaluation &&
			plan.evaluation.resolutionId &&
			!valid.has(plan.evaluation.resolutionId)
		) {
			plan.evaluation = { reason: "identity_conflict" };
		}
	}
}

/**
 * Revalida en la transacción las cuentas que el plan va a usar para crear
 * membresías (#738): una baja o un bloqueo confirmado después de cargarlas no
 * debe crear la membresía ni marcar la relación como aplicada. Va tras el
 * bloqueo asesor, que la serializa con la baja y el bloqueo de cuentas.
 */
async function revalidateAccounts(tx: DrizzleDB, plans: Plan[]) {
	const isMembership = (plan: Plan) =>
		plan.desired.kind === "admin" || plan.desired.kind === "member";
	const ids = [
		...new Set(
			plans.flatMap((plan) =>
				isMembership(plan) && "targetId" in plan.evaluation
					? [plan.evaluation.targetId]
					: [],
			),
		),
	];
	if (ids.length === 0) return;
	const rows = await tx
		.select({ id: user.id })
		.from(user)
		.where(and(inArray(user.id, ids), activeAccountSql));
	const active = new Set(rows.map((row) => row.id));
	for (const plan of plans) {
		if (
			isMembership(plan) &&
			"targetId" in plan.evaluation &&
			!active.has(plan.evaluation.targetId)
		) {
			plan.evaluation = { reason: "inactive_user" };
		}
	}
}

export async function loadLegacyCommunityKeywordIndex(db: DrizzleDB) {
	return keywordIndex(await listKeywordCatalog(db));
}

function resolveTags(labels: string[], index: ReturnType<typeof keywordIndex>) {
	const matched = matchLegacyLabels(labels, index);
	const ids = matched.ids.slice(0, MAX_KEYWORD_SELECTIONS);
	const unmatched = new Set(matched.unmatched.map(normalizeKeywordKey)).size;
	const ambiguous = new Set(matched.ambiguous.map(normalizeKeywordKey)).size;
	const overLimit = matched.ids.length > MAX_KEYWORD_SELECTIONS;
	const issues = {
		...(unmatched ? { unmatched } : {}),
		...(ambiguous ? { ambiguous } : {}),
		...(overLimit ? { overLimit: true } : {}),
	};
	return { ids, issues: Object.keys(issues).length ? issues : undefined };
}

function sameUrls(a: string[] | null, b: string[]) {
	const current = a ?? [];
	return current.length === b.length && current.every((url, i) => url === b[i]);
}

function summarize(plans: Plan[], alreadyApplied: Desired[]) {
	const relations = Object.fromEntries(
		KINDS.map((kind) => [kind, { applied: 0, alreadyApplied: 0, pending: 0 }]),
	) as Record<LegacyCommunityRelationKind, RelationCounts>;
	for (const desired of alreadyApplied)
		relations[desired.kind].alreadyApplied++;
	for (const plan of plans) {
		if ("targetId" in plan.evaluation) relations[plan.desired.kind].applied++;
		else relations[plan.desired.kind].pending++;
	}
	const appliedByResolution = plans.flatMap((plan) =>
		"targetId" in plan.evaluation &&
		plan.evaluation.resolutionId &&
		(plan.desired.kind === "admin" || plan.desired.kind === "member")
			? [
					{
						kind: plan.desired.kind,
						legacyId: plan.desired.legacyId,
						userId: plan.evaluation.targetId,
					},
				]
			: [],
	);
	return { relations, appliedByResolution };
}

function pendingList(
	plans: Plan[],
	ids: Map<Plan, string | null>,
): LegacyCommunityPendingRelation[] {
	return plans.flatMap((plan) =>
		"reason" in plan.evaluation
			? [
					{
						relationId: ids.get(plan) ?? plan.previous?.id ?? null,
						kind: plan.desired.kind,
						legacyId: plan.desired.legacyId,
						legacySearchId: plan.desired.legacySearchId,
						reason: plan.evaluation.reason,
					},
				]
			: [],
	);
}

/** Otra importación simultánea creó la comunidad entre la lectura y la escritura. */
class ConcurrentLegacyCommunityImport extends Error {}

/**
 * Crea o actualiza una comunidad importada, en su propia transacción. Ver el
 * comentario del módulo para las reglas.
 *
 * Dos pasadas simultáneas de la misma comunidad leen `existing` a la vez y las
 * dos entran por el camino de creación; el asesor las serializa, pero la
 * segunda ya no puede insertar. Se reintenta: la siguiente pasada ve la
 * comunidad creada y actualiza.
 */
export async function importLegacyCommunity(
	db: DrizzleDB,
	community: MappedLegacyCommunity,
	options: {
		dryRun: boolean;
		keywordIndex?: ReturnType<typeof keywordIndex>;
	},
): Promise<ImportLegacyCommunityResult> {
	for (let attempt = 0; ; attempt++) {
		try {
			return await importLegacyCommunityOnce(db, community, options);
		} catch (error) {
			if (!(error instanceof ConcurrentLegacyCommunityImport) || attempt >= 2) {
				throw error;
			}
		}
	}
}

async function importLegacyCommunityOnce(
	db: DrizzleDB,
	community: MappedLegacyCommunity,
	options: {
		dryRun: boolean;
		keywordIndex?: ReturnType<typeof keywordIndex>;
	},
): Promise<ImportLegacyCommunityResult> {
	const [existing] = await db
		.select({
			id: communities.id,
			status: communities.status,
			legacySearchId: communities.legacySearchId,
			legacyUrls: communities.legacyUrls,
		})
		.from(communities)
		.where(
			and(
				eq(communities.importSource, community.importSource),
				eq(communities.externalId, community.externalId),
			),
		)
		.limit(1);

	const desired = desiredRelations(community);
	const previous = existing
		? await loadPreviousRelations(db, existing.id)
		: new Map<string, PreviousRelation>();
	const resolutions = existing
		? await loadCurrentResolutions(db, existing.id)
		: new Map();
	const accounts = await loadAccounts(db, desired);
	const bySearchId = await loadResources(db, community.importSource, desired);

	const alreadyApplied: Desired[] = [];
	const plans: Plan[] = [];
	for (const item of desired) {
		const prev = previous.get(relationKey(item.kind, item.legacyId));
		if (prev?.status === "applied") {
			alreadyApplied.push(item);
			continue;
		}
		const evaluation =
			item.kind === "admin" || item.kind === "member"
				? evaluateUser(item, accounts, resolutions)
				: evaluateContent(item, bySearchId);
		plans.push({ desired: item, previous: prev, evaluation });
	}
	const { relations, appliedByResolution } = summarize(plans, alreadyApplied);
	const adminTargets = plans.flatMap((plan) =>
		plan.desired.kind === "admin" && "targetId" in plan.evaluation
			? [plan.evaluation.targetId]
			: [],
	);
	const relationIds = new Map<Plan, string | null>();
	const base = { relations, appliedByResolution };

	if (!existing) {
		const hasAdmin = adminTargets.length > 0;
		const plannedStatus =
			community.published && hasAdmin ? "published" : "draft";
		const plannedNotices: LegacyCommunityNotice[] = hasAdmin
			? []
			: ["no_admin"];
		const tags = community.labels.length
			? resolveTags(
					community.labels,
					options.keywordIndex ?? (await loadLegacyCommunityKeywordIndex(db)),
				)
			: { ids: [], issues: undefined };
		const tagIssues = tags.issues ? { tagIssues: tags.issues } : {};
		if (options.dryRun) {
			return {
				...base,
				...tagIssues,
				outcome: "would_create",
				communityId: null,
				status: plannedStatus,
				notices: plannedNotices,
				pending: pendingList(plans, relationIds),
			};
		}
		const id = crypto.randomUUID();
		const now = new Date();
		let status = plannedStatus;
		let notices = plannedNotices;
		await db.transaction(async (tx: DrizzleDB) => {
			// Misma exclusión mutua que la baja y el bloqueo de cuentas (R-2):
			// entre cargar las cuentas y escribir, el único administrador pudo
			// quedar inactivo. Con este bloqueo, la comprobación de abajo ya no
			// puede quedar obsoleta.
			await lockCommunityAdminGuard(tx);
			// Otra importación pudo crear la comunidad mientras esta esperaba el
			// asesor: se reintenta fuera, ya por el camino de actualización.
			const [concurrent] = await tx
				.select({ id: communities.id })
				.from(communities)
				.where(
					and(
						eq(communities.importSource, community.importSource),
						eq(communities.externalId, community.externalId),
					),
				)
				.for("update");
			if (concurrent) throw new ConcurrentLegacyCommunityImport();
			await revalidateAccounts(tx, plans);
			const activeAdminTargets = [
				...new Set(
					plans.flatMap((plan) =>
						plan.desired.kind === "admin" && "targetId" in plan.evaluation
							? [plan.evaluation.targetId]
							: [],
					),
				),
			];
			status =
				community.published && activeAdminTargets.length > 0
					? "published"
					: "draft";
			notices = activeAdminTargets.length > 0 ? [] : ["no_admin"];
			await tx.insert(communities).values({
				id,
				slug: `${community.slugBase}-${id.slice(0, 8)}`,
				title: community.title,
				description: community.description,
				visibility: community.visibility,
				status,
				createdBy: activeAdminTargets[0] ?? null,
				createdAt: now,
				updatedAt: now,
				publishedAt: status === "published" ? now : null,
				importSource: community.importSource,
				externalId: community.externalId,
				legacySearchId: community.legacySearchId,
				legacyUrls: community.legacyUrls,
			});
			if (tags.ids.length) {
				await tx
					.insert(communityTags)
					.values(tags.ids.map((tagId) => ({ communityId: id, tagId })))
					.onConflictDoNothing();
			}
			for (const plan of plans) {
				relationIds.set(plan, await writePlan(tx, id, plan));
			}
		});
		// El plan pudo cambiar al revalidar: se resume lo que de verdad se escribió.
		const summary = summarize(plans, alreadyApplied);
		return {
			relations: summary.relations,
			appliedByResolution: summary.appliedByResolution,
			...tagIssues,
			outcome: "created",
			communityId: id,
			status,
			notices,
			pending: pendingList(plans, relationIds),
		};
	}

	const traceChanged =
		existing.legacySearchId !== community.legacySearchId ||
		!sameUrls(existing.legacyUrls, community.legacyUrls);
	const toWrite = plans.filter(pendingNeedsWrite);
	const noticesFor = async (adminAppliedNow: boolean) => {
		if (adminAppliedNow && existing.status !== "published") {
			return ["admin_resolved_draft" as const];
		}
		return (await countActiveCommunityAdmins(db, existing.id)) === 0 &&
			!adminAppliedNow
			? ["no_admin" as const]
			: [];
	};
	const adminAppliedNow = adminTargets.length > 0;

	if (!traceChanged && toWrite.length === 0) {
		return {
			...base,
			outcome: "unchanged",
			communityId: existing.id,
			status: existing.status,
			notices: await noticesFor(false),
			pending: pendingList(plans, relationIds),
		};
	}
	if (options.dryRun) {
		return {
			...base,
			outcome: "would_update",
			communityId: existing.id,
			status: existing.status,
			notices: await noticesFor(adminAppliedNow),
			pending: pendingList(plans, relationIds),
		};
	}
	let status = existing.status;
	await db.transaction(async (tx: DrizzleDB) => {
		// Mismo orden de bloqueo que la baja y el bloqueo de cuentas: el asesor
		// siempre el primero, antes de la fila de la comunidad (#716, #738).
		await lockCommunityAdminGuard(tx);
		status = (await lockCommunity(tx, existing.id)).status;
		if (traceChanged) {
			await tx
				.update(communities)
				.set({
					legacySearchId: community.legacySearchId,
					legacyUrls: community.legacyUrls,
				})
				.where(eq(communities.id, existing.id));
		}
		// Una revocación confirmada después de cargar las resoluciones no se
		// aplica (#693): la revalidación va en la misma transacción que escribe.
		await revalidateResolutions(tx, plans);
		await revalidateAccounts(tx, plans);
		for (const plan of toWrite) {
			relationIds.set(plan, await writePlan(tx, existing.id, plan));
		}
	});
	// El plan pudo cambiar al revalidar: se resume lo que de verdad se aplicó.
	const summary = summarize(plans, alreadyApplied);
	const adminApplied = plans.some(
		(plan) => plan.desired.kind === "admin" && "targetId" in plan.evaluation,
	);
	return {
		relations: summary.relations,
		appliedByResolution: summary.appliedByResolution,
		outcome: "updated",
		communityId: existing.id,
		status,
		notices: await noticesFor(adminApplied),
		pending: pendingList(plans, relationIds),
	};
}

export async function findLegacyCommunityByExternalId(
	db: DrizzleDB,
	externalId: string,
	importSource = "legacy-procomun",
) {
	const [row] = await db
		.select({
			id: communities.id,
			title: communities.title,
			status: communities.status,
		})
		.from(communities)
		.where(
			and(
				eq(communities.importSource, importSource),
				eq(communities.externalId, externalId),
			),
		)
		.limit(1);
	return row ?? null;
}

/**
 * Error de las resoluciones manuales (R-7). `status` es el código HTTP que
 * correspondería en una API: 400, 403, 404 o 409.
 */
export class CommunityLegacyResolutionError extends Error {
	constructor(
		message: string,
		readonly status: 400 | 403 | 404 | 409,
	) {
		super(message);
		this.name = "CommunityLegacyResolutionError";
	}
}

/** Solo un `admin` global con la cuenta activa (R-7, Q-16). */
async function assertPlatformAdmin(tx: DrizzleDB, actorId: string) {
	const [actor] = await tx
		.select({ id: user.id })
		.from(user)
		.where(
			and(
				eq(user.id, actorId),
				eq(user.role, "admin"),
				ne(user.id, LEGACY_IMPORT_SYSTEM_USER_ID),
				activeAccountSql,
			),
		)
		.limit(1);
	if (!actor) {
		throw new CommunityLegacyResolutionError(
			"Solo un administrador de la plataforma resuelve relaciones importadas",
			403,
		);
	}
}

export const LEGACY_RESOLUTION_NOTE_MAX_LENGTH = 500;
const EMAIL_IN_TEXT = /[^\s@]+@[^\s@]+/;

function validateNote(note: string | null | undefined) {
	const trimmed = note?.trim() || null;
	if (trimmed && trimmed.length > LEGACY_RESOLUTION_NOTE_MAX_LENGTH) {
		throw new CommunityLegacyResolutionError(
			`La nota admite como mucho ${LEGACY_RESOLUTION_NOTE_MAX_LENGTH} caracteres`,
			400,
		);
	}
	if (trimmed && EMAIL_IN_TEXT.test(trimmed)) {
		throw new CommunityLegacyResolutionError(
			"La nota no puede contener correos",
			400,
		);
	}
	return trimmed;
}

/**
 * Resolución manual de una relación en `identity_conflict` (R-7). Confirma
 * que, para esa relación, manda la cuenta del UID. Solo con el UID vinculado
 * a una cuenta activa y para esa misma cuenta. No guarda ni muestra el correo.
 * La aplica el importador en la siguiente ejecución.
 */
export async function registerCommunityLegacyResolution(
	db: DrizzleDB,
	input: {
		communityId: string;
		kind: string;
		legacyId: string;
		userId: string;
		resolvedBy: string;
		note?: string | null;
	},
) {
	const note = validateNote(input.note);
	if (input.kind !== "admin" && input.kind !== "member") {
		throw new CommunityLegacyResolutionError(
			"kind debe ser admin o member",
			400,
		);
	}
	const kind = input.kind;
	return db.transaction(async (tx: DrizzleDB) => {
		await assertPlatformAdmin(tx, input.resolvedBy);
		const [relation] = await tx
			.select({
				id: communityLegacyRelations.id,
				status: communityLegacyRelations.status,
				reason: communityLegacyRelations.reason,
			})
			.from(communityLegacyRelations)
			.where(
				and(
					eq(communityLegacyRelations.communityId, input.communityId),
					eq(communityLegacyRelations.kind, kind),
					eq(communityLegacyRelations.legacyId, input.legacyId),
				),
			)
			.for("update");
		if (!relation) {
			throw new CommunityLegacyResolutionError(
				"Relación importada no encontrada",
				404,
			);
		}
		if (
			relation.status !== "pending" ||
			relation.reason !== "identity_conflict"
		) {
			throw new CommunityLegacyResolutionError(
				"Solo se resuelve una relación pendiente en identity_conflict",
				409,
			);
		}
		const [uidAccount] = await tx
			.select({ id: user.id })
			.from(user)
			.where(and(eq(user.id, input.legacyId), activeAccountSql))
			.limit(1);
		if (!uidAccount) {
			throw new CommunityLegacyResolutionError(
				"El UID no está vinculado a una cuenta activa: vincúlalo primero",
				409,
			);
		}
		if (uidAccount.id !== input.userId) {
			throw new CommunityLegacyResolutionError(
				"La cuenta confirmada debe ser la que resuelve el UID",
				409,
			);
		}
		const [current] = await tx
			.select({ id: communityLegacyResolutions.id })
			.from(communityLegacyResolutions)
			.where(
				and(
					eq(communityLegacyResolutions.communityId, input.communityId),
					eq(communityLegacyResolutions.kind, kind),
					eq(communityLegacyResolutions.legacyId, input.legacyId),
					isNull(communityLegacyResolutions.revokedAt),
				),
			)
			.limit(1);
		if (current) {
			throw new CommunityLegacyResolutionError(
				"Ya hay una resolución vigente para esta relación",
				409,
			);
		}
		const id = crypto.randomUUID();
		await tx.insert(communityLegacyResolutions).values({
			id,
			communityId: input.communityId,
			kind,
			legacyId: input.legacyId,
			userId: input.userId,
			resolvedBy: input.resolvedBy,
			resolvedAt: new Date(),
			note,
		});
		await recordCommunityEvent(tx, {
			userId: input.resolvedBy,
			type: "community_legacy_resolution_created",
			communityId: input.communityId,
			description: "Resolución manual de una relación importada",
			metadata: {
				resolutionId: id,
				kind,
				legacyId: input.legacyId,
				targetUserId: input.userId,
			},
		});
		return {
			id,
			communityId: input.communityId,
			kind,
			legacyId: input.legacyId,
			userId: input.userId,
		};
	});
}

/**
 * Revoca una resolución (R-7). No deshace lo ya aplicado: solo impide que se
 * use en otra ejecución.
 */
export async function revokeCommunityLegacyResolution(
	db: DrizzleDB,
	input: { resolutionId: string; revokedBy: string },
) {
	await db.transaction(async (tx: DrizzleDB) => {
		await assertPlatformAdmin(tx, input.revokedBy);
		const now = new Date();
		const [revoked] = await tx
			.update(communityLegacyResolutions)
			.set({ revokedAt: now, revokedBy: input.revokedBy })
			.where(
				and(
					eq(communityLegacyResolutions.id, input.resolutionId),
					isNull(communityLegacyResolutions.revokedAt),
				),
			)
			.returning({
				communityId: communityLegacyResolutions.communityId,
				kind: communityLegacyResolutions.kind,
				legacyId: communityLegacyResolutions.legacyId,
			});
		if (!revoked) {
			throw new CommunityLegacyResolutionError(
				"Resolución vigente no encontrada",
				404,
			);
		}
		await recordCommunityEvent(tx, {
			userId: input.revokedBy,
			type: "community_legacy_resolution_revoked",
			communityId: revoked.communityId,
			description: "Resolución manual revocada",
			metadata: {
				resolutionId: input.resolutionId,
				kind: revoked.kind,
				legacyId: revoked.legacyId,
			},
		});
	});
}
