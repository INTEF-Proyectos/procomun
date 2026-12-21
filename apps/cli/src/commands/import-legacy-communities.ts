/**
 * Importa las comunidades del Procomún antiguo (#495, épica 006 F4). El
 * exportador las da todas en un único JSON (un array). Se ejecuta a mano,
 * después de usuarios (#488), ODE y artículos (#517).
 *
 * - Modalidad por `type` y estado por el `published` del nivel superior. Sin
 *   un administrador resuelto, la comunidad queda en borrador (aviso
 *   `no_admin`) aunque estuviera publicada.
 * - Miembros y administradores por su UID de Drupal (R-5); el correo solo
 *   sirve para detectar un `identity_conflict` y nunca sale del proceso.
 * - ODE y artículos por el idElasticSearch de `[idDrupal: idElasticSearch]`.
 *   La exportación real solo trae el ID de Drupal (`38341, 54004`, #493): con
 *   `--resources-dir` (la carpeta de `.json` de import:legacy-procomun) se
 *   traduce cada ID de Drupal al `idODE` o `id` con el que se importó.
 * - Lo que no se resuelve queda pendiente en `community_legacy_relations` y
 *   se reintenta al reimportar. Lo aplicado no se vuelve a aplicar (R-1).
 *
 * El informe solo lleva IDs legacy e internos: ni correos ni nombres (#543).
 * Por eso no hay informe restringido: el correo del JSON no se enseña nunca,
 * tampoco a quien resuelve un conflicto (R-7).
 *
 * Uso:
 *   bun run apps/cli/src/index.ts import:legacy-communities --source-file <comunidades.json> [--resources-dir <ruta>] [--dry-run] [--limit <n>] [--only <id>] [--report-dir <ruta>]
 *   bun run apps/cli/src/index.ts import:legacy-communities resolve --community <id> --kind <admin|member> --uid <uid> --user <cuenta> --by <admin> [--note <texto>]
 *   bun run apps/cli/src/index.ts import:legacy-communities revoke --resolution <id> --by <admin>
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import {
	buildLegacyDrupalIdIndex,
	type LegacyCommunityJson,
	type LegacyDrupalIdIndex,
	type LegacyOdeJson,
	resolveLegacyExternalId,
} from "@procomun/db/legacy-import";
import type {
	ImportLegacyCommunityResult,
	LegacyCommunityNotice,
} from "@procomun/db/repository";
import {
	formatImportError,
	type ImportErrorSummary,
	summarizeDbStepError,
	withoutDbDetails,
} from "../import-errors.ts";
import { findLegacyJsonFiles } from "./import-legacy-procomun.ts";
import { closeCliDb } from "./import-legacy-users.ts";

const TAG = "[import:legacy-communities]";
const LEGACY_USER_ID_PREFIX = "legacy-procomun:user:";

const EMAIL_LIKE = /[^\s@]+@[^\s@]+/;

/**
 * Un campo de identificador no debe llevar un correo a la consola ni al
 * informe (#543). Los IDs válidos (numéricos, UID, idElasticSearch) se
 * conservan; uno con forma de correo se redacta.
 */
function diagnosticId(value: string | null | undefined): string | null {
	if (!value) return null;
	return EMAIL_LIKE.test(value) ? "[omitido]" : value;
}

const USAGE = [
	"Uso: import:legacy-communities --source-file <comunidades.json> [--resources-dir <ruta>] [--dry-run] [--limit <n>] [--only <id>] [--report-dir <ruta>]",
	"     import:legacy-communities resolve --community <id> --kind <admin|member> --uid <uid> --user <cuenta> --by <admin> [--note <texto>]",
	"     import:legacy-communities revoke --resolution <id> --by <admin>",
].join("\n");

export async function loadImportLegacyCommunitiesDependencies() {
	const [{ getDb, waitForDb }, legacyImport, repo] = await Promise.all([
		import("../../../api/src/db.ts"),
		import("@procomun/db/legacy-import"),
		import("@procomun/db/repository"),
	]);
	return {
		getDb,
		waitForDb,
		mapLegacyCommunity: legacyImport.mapLegacyCommunity,
		ensureLegacyImportSystemUser: legacyImport.ensureLegacyImportSystemUser,
		importLegacyCommunity: repo.importLegacyCommunity,
		loadLegacyCommunityKeywordIndex: repo.loadLegacyCommunityKeywordIndex,
		findLegacyCommunityByExternalId: repo.findLegacyCommunityByExternalId,
		registerCommunityLegacyResolution: repo.registerCommunityLegacyResolution,
		revokeCommunityLegacyResolution: repo.revokeCommunityLegacyResolution,
		getUserById: repo.getUserById,
		getUserByEmail: repo.getUserByEmail,
	};
}

type Deps = Awaited<ReturnType<typeof loadImportLegacyCommunitiesDependencies>>;

type ImportedRecord = {
	outcome: ImportLegacyCommunityResult["outcome"];
	communityLegacyId: string;
	communityId: string | null;
	status: string;
	visibility: "public" | "private";
	/** `published` del JSON; el estado final puede ser borrador (D5). */
	sourcePublished: boolean;
	relations: ImportLegacyCommunityResult["relations"];
	pending: ImportLegacyCommunityResult["pending"];
	appliedByResolution: ImportLegacyCommunityResult["appliedByResolution"];
	notices: LegacyCommunityNotice[];
	tagIssues?: ImportLegacyCommunityResult["tagIssues"];
	warnings: string[];
};

type BlockedRecord = {
	outcome: "blocked";
	index: number;
	communityLegacyId?: string;
	errors: string[];
};

type ErrorRecord = {
	outcome: "error";
	index: number;
	communityLegacyId?: string;
} & ImportErrorSummary;

export type CommunityRecord = ImportedRecord | BlockedRecord | ErrorRecord;

export interface ImportLegacyCommunitiesReport {
	runId: string;
	sourceFile: string;
	dryRun: boolean;
	startedAt: string;
	finishedAt: string;
	totals: {
		found: number;
		processed: number;
		created: number;
		updated: number;
		unchanged: number;
		wouldCreate: number;
		wouldUpdate: number;
		blocked: number;
		errored: number;
		/** Comunidades sin administrador activo: quedan en borrador (D5). */
		withoutAdmin: number;
		/** Borradores que reciben ahora su administrador y no se publican solos. */
		adminResolvedDraft: number;
		pendingRelations: number;
		identityConflicts: number;
		appliedByResolution: number;
	};
	records: CommunityRecord[];
}

export type ImportLegacyCommunitiesOptions =
	| {
			action: "import";
			sourceFile: string;
			/** `.json` exported for ODE and articles: Drupal id → external_id. */
			resourcesDir?: string;
			dryRun: boolean;
			limit?: number;
			only?: string;
			reportDir: string;
	  }
	| {
			action: "resolve";
			/** ID de Drupal de la comunidad. */
			community: string;
			kind: "admin" | "member";
			legacyId: string;
			userId: string;
			by: string;
			note: string | null;
	  }
	| { action: "revoke"; resolutionId: string; by: string };

function required(value: string | undefined, flag: string): string {
	const trimmed = value?.trim();
	if (!trimmed) throw new Error(`Falta ${flag}.\n${USAGE}`);
	return trimmed;
}

export function parseImportLegacyCommunitiesArgs(
	args: string[],
): ImportLegacyCommunitiesOptions {
	const [first, ...rest] = args;
	if (first === "resolve") {
		const { values } = parseArgs({
			args: rest,
			options: {
				community: { type: "string" },
				kind: { type: "string" },
				uid: { type: "string" },
				user: { type: "string" },
				by: { type: "string" },
				note: { type: "string" },
			},
			strict: true,
		});
		const kind = required(values.kind, "--kind");
		if (kind !== "admin" && kind !== "member") {
			throw new Error("--kind debe ser admin o member");
		}
		const uid = required(values.uid, "--uid");
		if (!/^\d+$/.test(uid)) throw new Error(`--uid inválido: ${uid}`);
		return {
			action: "resolve",
			community: required(values.community, "--community"),
			kind,
			legacyId: `${LEGACY_USER_ID_PREFIX}${uid}`,
			userId: required(values.user, "--user"),
			by: required(values.by, "--by"),
			note: values.note?.trim() || null,
		};
	}
	if (first === "revoke") {
		const { values } = parseArgs({
			args: rest,
			options: {
				resolution: { type: "string" },
				by: { type: "string" },
			},
			strict: true,
		});
		return {
			action: "revoke",
			resolutionId: required(values.resolution, "--resolution"),
			by: required(values.by, "--by"),
		};
	}
	const { values } = parseArgs({
		args,
		options: {
			"source-file": { type: "string" },
			"resources-dir": { type: "string" },
			"dry-run": { type: "boolean", default: false },
			limit: { type: "string" },
			only: { type: "string" },
			"report-dir": { type: "string" },
		},
		strict: true,
	});
	if (!values["source-file"]) throw new Error(`Falta --source-file.\n${USAGE}`);
	const limit = values.limit == null ? undefined : Number(values.limit);
	if (limit != null && (!Number.isInteger(limit) || limit <= 0)) {
		throw new Error(`--limit inválido: ${values.limit}`);
	}
	const only = values.only?.trim();
	if (values.only != null && !only) {
		throw new Error("--only necesita el id de una comunidad");
	}
	return {
		action: "import",
		sourceFile: path.resolve(values["source-file"]),
		...(values["resources-dir"]
			? { resourcesDir: path.resolve(values["resources-dir"]) }
			: {}),
		dryRun: Boolean(values["dry-run"]),
		limit,
		only,
		reportDir: path.resolve(
			values["report-dir"] ??
				path.join(
					import.meta.dir,
					"../../../../local-data/legacy-import-reports",
				),
		),
	};
}

export async function importLegacyCommunities(args: string[]) {
	const options = parseImportLegacyCommunitiesArgs(args);
	const deps = await loadImportLegacyCommunitiesDependencies();
	if (options.action !== "import") {
		try {
			await deps.waitForDb();
			await runLegacyCommunityResolutionCommand(options, deps);
		} catch (error) {
			throw withoutDbDetails(error);
		} finally {
			await closeCliDb(deps.getDb().db);
		}
		return;
	}
	const exitCode = await runImportLegacyCommunitiesCommand(options, deps);
	process.exit(exitCode);
}

/** Cuenta de quien resuelve o revoca, por su ID o su correo. */
async function resolveActor(deps: Deps, db: unknown, by: string) {
	const found = by.includes("@")
		? await deps.getUserByEmail(db as never, by)
		: await deps.getUserById(db as never, by);
	if (!found) throw new Error(`No hay ninguna cuenta para --by ${by}`);
	return found.id;
}

/**
 * `resolve` y `revoke` (R-7). Las comprobaciones (solo `admin`, UID vinculado
 * a una cuenta activa, relación en `identity_conflict`) las hace el
 * repositorio, en la misma transacción que la escritura y su evento.
 */
export async function runLegacyCommunityResolutionCommand(
	options: Exclude<ImportLegacyCommunitiesOptions, { action: "import" }>,
	deps: Deps,
	log: Pick<typeof console, "log"> = console,
) {
	const db = deps.getDb().db;
	if (options.action === "revoke") {
		const revokedBy = await resolveActor(deps, db, options.by);
		await deps.revokeCommunityLegacyResolution(db, {
			resolutionId: options.resolutionId,
			revokedBy,
		});
		log.log(`${TAG} Resolución ${options.resolutionId} revocada`);
		return;
	}
	const community = await deps.findLegacyCommunityByExternalId(
		db,
		options.community,
	);
	if (!community) {
		throw new Error(`Comunidad ${options.community} no importada`);
	}
	const resolvedBy = await resolveActor(deps, db, options.by);
	const resolution = await deps.registerCommunityLegacyResolution(db, {
		communityId: community.id,
		kind: options.kind,
		legacyId: options.legacyId,
		userId: options.userId,
		resolvedBy,
		note: options.note,
	});
	log.log(
		`${TAG} Resolución ${resolution.id} registrada: comunidad ${options.community}, ${options.kind} ${options.legacyId} → ${options.userId}. Se aplica en la siguiente importación.`,
	);
}

export async function runImportLegacyCommunitiesCommand(
	options: Extract<ImportLegacyCommunitiesOptions, { action: "import" }>,
	deps: Deps,
): Promise<number> {
	try {
		const report = await runImportLegacyCommunities(options, deps);
		await mkdir(options.reportDir, { recursive: true });
		const reportPath = path.join(
			options.reportDir,
			`informe_comunidades-${options.dryRun ? "dryrun-" : ""}${report.runId}.json`,
		);
		await Bun.write(reportPath, JSON.stringify(report, null, 2));
		const t = report.totals;
		console.log(`${TAG} Informe escrito en ${reportPath}`);
		console.log(
			`${TAG} Completado. ${options.dryRun ? "(dry-run) " : ""}` +
				(options.dryRun
					? `a_crear=${t.wouldCreate} a_actualizar=${t.wouldUpdate} `
					: `creadas=${t.created} actualizadas=${t.updated} `) +
				`sin_cambios=${t.unchanged} bloqueadas=${t.blocked} errores=${t.errored} ` +
				`sin_administrador=${t.withoutAdmin} relaciones_pendientes=${t.pendingRelations} ` +
				`conflictos_identidad=${t.identityConflicts}`,
		);
		return t.errored > 0 || t.blocked > 0 ? 1 : 0;
	} catch (error) {
		throw withoutDbDetails(error);
	} finally {
		await closeCliDb(deps.getDb().db);
	}
}

function sourceId(legacy: unknown): string | undefined {
	const id = (legacy as { id?: unknown } | null)?.id;
	const text =
		typeof id === "number"
			? String(id)
			: typeof id === "string"
				? id.trim()
				: "";
	return text || undefined;
}

/**
 * Drupal id → `external_id` from the resource export (#493). Only reads the
 * `.json` files, one at a time; an unreadable one is counted and skipped.
 */
export async function readLegacyDrupalIdIndex(
	resourcesDir: string,
): Promise<{ index: LegacyDrupalIdIndex; files: number; unreadable: number }> {
	const files = await findLegacyJsonFiles(resourcesDir);
	const records: Array<{ idDrupal: unknown; externalId: string }> = [];
	let unreadable = 0;
	for (const file of files) {
		try {
			const json = (await Bun.file(file.jsonPath).json()) as LegacyOdeJson;
			records.push({
				idDrupal: json?.idDrupal,
				externalId: resolveLegacyExternalId(json ?? {}),
			});
		} catch {
			unreadable++;
		}
	}
	return {
		index: buildLegacyDrupalIdIndex(records),
		files: files.length,
		unreadable,
	};
}

export async function runImportLegacyCommunities(
	options: {
		sourceFile: string;
		resourcesDir?: string;
		dryRun: boolean;
		limit?: number;
		only?: string;
	},
	deps: Deps,
): Promise<ImportLegacyCommunitiesReport> {
	const startedAt = new Date().toISOString();
	const raw = await Bun.file(options.sourceFile).json();
	if (!Array.isArray(raw)) {
		throw new Error("El JSON de comunidades debe contener un array en la raíz");
	}
	let drupalIndex: LegacyDrupalIdIndex | undefined;
	if (options.resourcesDir) {
		const read = await readLegacyDrupalIdIndex(options.resourcesDir);
		drupalIndex = read.index;
		const ambiguous = [...read.index.values()].filter((v) => v === null);
		console.log(
			`${TAG} Índice de IDs de Drupal: ${read.index.size - ambiguous.length} recursos de ${read.files} .json` +
				(ambiguous.length ? `, ${ambiguous.length} IDs ambiguos` : "") +
				(read.unreadable ? `, ${read.unreadable} .json ilegibles` : ""),
		);
	}
	await deps.waitForDb();
	const db = deps.getDb().db;
	if (!options.dryRun) await deps.ensureLegacyImportSystemUser(db);
	let keywordIndex:
		Awaited<ReturnType<Deps["loadLegacyCommunityKeywordIndex"]>> | undefined;

	const selected = raw
		.map((legacy: unknown, index: number) => ({ legacy, index }))
		.filter(({ legacy }) => !options.only || sourceId(legacy) === options.only)
		.slice(0, options.limit);

	const totals: ImportLegacyCommunitiesReport["totals"] = {
		found: raw.length,
		processed: selected.length,
		created: 0,
		updated: 0,
		unchanged: 0,
		wouldCreate: 0,
		wouldUpdate: 0,
		blocked: 0,
		errored: 0,
		withoutAdmin: 0,
		adminResolvedDraft: 0,
		pendingRelations: 0,
		identityConflicts: 0,
		appliedByResolution: 0,
	};
	const records: CommunityRecord[] = [];
	let missingSearchIds = 0;
	const counter = {
		created: "created",
		updated: "updated",
		unchanged: "unchanged",
		would_create: "wouldCreate",
		would_update: "wouldUpdate",
	} as const;

	for (const { legacy, index } of selected) {
		const communityLegacyId = sourceId(legacy);
		const reportedLegacyId = diagnosticId(communityLegacyId);
		const idField = reportedLegacyId
			? { communityLegacyId: reportedLegacyId }
			: {};
		if (!legacy || typeof legacy !== "object" || Array.isArray(legacy)) {
			totals.blocked++;
			records.push({
				outcome: "blocked",
				index,
				errors: ["El registro no es un objeto"],
			});
			console.warn(`[bloqueada] registro ${index}: no es un objeto`);
			continue;
		}
		try {
			const { mapped, blockingErrors } = deps.mapLegacyCommunity(
				legacy as LegacyCommunityJson,
				{ drupalIndex },
			);
			if (!mapped) {
				totals.blocked++;
				records.push({
					outcome: "blocked",
					index,
					...idField,
					errors: blockingErrors,
				});
				console.warn(
					`[bloqueada] registro ${index}${reportedLegacyId ? ` (${reportedLegacyId})` : ""}: ${blockingErrors.join("; ")}`,
				);
				continue;
			}
			if (!keywordIndex && mapped.labels.length) {
				keywordIndex = await deps.loadLegacyCommunityKeywordIndex(db);
			}
			const result = await deps.importLegacyCommunity(db, mapped, {
				dryRun: options.dryRun,
				keywordIndex,
			});
			totals[counter[result.outcome]]++;
			if (result.notices.includes("no_admin")) totals.withoutAdmin++;
			if (result.notices.includes("admin_resolved_draft")) {
				totals.adminResolvedDraft++;
			}
			totals.pendingRelations += result.pending.length;
			missingSearchIds += result.pending.filter(
				(item) => item.reason === "missing_search_id",
			).length;
			totals.identityConflicts += result.pending.filter(
				(item) => item.reason === "identity_conflict",
			).length;
			totals.appliedByResolution += result.appliedByResolution.length;
			const warnings = [...mapped.warnings];
			if (mapped.imagePath) {
				// La descarga de rutas relativas del portal llega con #521.
				warnings.push("image con ruta relativa: pendiente de descargar");
			}
			records.push({
				outcome: result.outcome,
				communityLegacyId: mapped.externalId,
				communityId: result.communityId,
				status: result.status,
				visibility: mapped.visibility,
				sourcePublished: mapped.published,
				relations: result.relations,
				// El informe tampoco repite correos que vengan en un ID (#543).
				pending: result.pending.map((item) => ({
					...item,
					legacyId: diagnosticId(item.legacyId) ?? item.legacyId,
					legacySearchId: diagnosticId(item.legacySearchId),
				})),
				appliedByResolution: result.appliedByResolution,
				notices: result.notices,
				...(result.tagIssues ? { tagIssues: result.tagIssues } : {}),
				warnings,
			});
			for (const pending of result.pending) {
				const legacyId = diagnosticId(pending.legacyId) ?? "[omitido]";
				const searchId = diagnosticId(pending.legacySearchId);
				console.warn(
					`[relación pendiente] comunidad ${mapped.externalId}: ${pending.kind} ${legacyId}${searchId ? ` (${searchId})` : ""}: ${pending.reason}`,
				);
			}
			for (const notice of result.notices) {
				console.warn(
					notice === "no_admin"
						? `[sin administrador] comunidad ${mapped.externalId}: queda en borrador hasta que un admin le asigne uno`
						: `[administrador resuelto] comunidad ${mapped.externalId}: sigue en borrador hasta que la publique un administrador`,
				);
			}
		} catch (error) {
			const summary = summarizeDbStepError(error);
			totals.errored++;
			records.push({ outcome: "error", index, ...idField, ...summary });
			console.error(
				`[error] registro ${index}${reportedLegacyId ? ` (${reportedLegacyId})` : ""}: ${formatImportError(summary)}`,
			);
		}
	}

	if (missingSearchIds > 0 && !drupalIndex) {
		console.warn(
			`${TAG} ${missingSearchIds} ODE o artículos solo traen el ID de Drupal: vuelve a ejecutar con --resources-dir <carpeta de .json de import:legacy-procomun> para enlazarlos`,
		);
	}

	return {
		runId: crypto.randomUUID(),
		sourceFile: options.sourceFile,
		dryRun: options.dryRun,
		startedAt,
		finishedAt: new Date().toISOString(),
		totals,
		records,
	};
}
