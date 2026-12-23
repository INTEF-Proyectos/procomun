import {
	canManageResource,
	canReviewResource,
	canTransition,
} from "@procomun/db/validation";
import { startTransition, useCallback, useEffect, useState } from "react";
import type {
	AdminResourceListOptions,
	BulkDeleteResult,
	BulkStatusResult,
	Resource,
	ReviewChecklistInput,
	SessionData,
} from "../../lib/api-client.ts";
import { getApiClient } from "../../lib/get-api-client.ts";
import { url } from "../../lib/paths.ts";
import {
	ALL_RESOURCE_TYPES,
	resourceTypeLabel,
} from "@procomun/db/resource-types";
import {
	LANGUAGE_OPTIONS,
	LICENSE_OPTIONS,
} from "../resources/resource-form-options.ts";
import { ValidatedBadge } from "../../ui/ValidatedBadge.tsx";
import { AccessibleFeedback } from "../shared/AccessibleFeedback.tsx";
import {
	type AdminResourceAction,
	AdminResourceActionDialog,
	bulkRequestIds,
} from "./AdminResourceActionDialog.tsx";
import { AdminTable, type Column } from "./AdminTable.tsx";

const PAGE_SIZE = 10;

const STATUS_MAP: Record<string, { label: string; className: string }> = {
	published: { label: "Publicado", className: "status-published" },
	review: { label: "En Revision", className: "status-review" },
	changes_requested: {
		label: "Correcciones solicitadas",
		className: "status-review",
	},
	rejected: { label: "Rechazado", className: "status-archived" },
	draft: { label: "Borrador", className: "status-draft" },
	archived: { label: "Archivado", className: "status-archived" },
};

/** Filtros de estado del listado admin (incluye archivados, #303). */
export const ADMIN_RESOURCE_STATUS_FILTERS = [
	{ value: "", label: "Todos" },
	{ value: "published", label: "Publicado" },
	{ value: "review", label: "En Revision" },
	{ value: "changes_requested", label: "Correcciones solicitadas" },
	{ value: "rejected", label: "Rechazado" },
	{ value: "draft", label: "Borrador" },
	{ value: "archived", label: "Archivado" },
] as const;

/** Filtros visibles del listado de recursos del panel (#718). */
export interface AdminResourceFilters {
	search: string;
	status: string;
	validation: "" | "validated" | "not_validated";
	resourceType: string;
	language: string;
	license: string;
	authorEmail: string;
	createdFrom: string;
	createdTo: string;
}

export const EMPTY_ADMIN_RESOURCE_FILTERS: AdminResourceFilters = {
	search: "",
	status: "",
	validation: "",
	resourceType: "",
	language: "",
	license: "",
	authorEmail: "",
	createdFrom: "",
	createdTo: "",
};

/**
 * Parámetros del listado del panel a partir de los filtros visibles. Los
 * vacíos no viajan y el texto se recorta; los filtros son los mismos que ya
 * acepta el buscador del catálogo, más el correo y la fecha de creación (#718).
 */
export function buildAdminResourceListParams(
	filters: AdminResourceFilters,
	page: number,
	pageSize = PAGE_SIZE,
): AdminResourceListOptions {
	const params: AdminResourceListOptions = {
		limit: pageSize,
		offset: (page - 1) * pageSize,
	};
	const q = filters.search.trim();
	if (q) params.q = q;
	if (filters.status) params.status = filters.status;
	if (filters.validation) params.validation = filters.validation;
	if (filters.resourceType) params.resourceType = filters.resourceType;
	if (filters.language) params.language = filters.language;
	if (filters.license) params.license = filters.license;
	const authorEmail = filters.authorEmail.trim();
	if (authorEmail) params.authorEmail = authorEmail;
	if (filters.createdFrom) params.createdFrom = filters.createdFrom;
	if (filters.createdTo) params.createdTo = filters.createdTo;
	return params;
}

/**
 * Transiciones de ciclo de vida que el usuario puede hacer sobre el recurso
 * desde el listado: publicar y despublicar (archivar). Mismas reglas que la
 * API, así no se ofrecen acciones que el servidor rechazaría (#718).
 */
export function availableListingTransitions(
	user: SessionData["user"] | null,
	resource: Resource,
): ("published" | "archived")[] {
	if (!user || !canManageResource(user, resource)) return [];
	return (["published", "archived"] as const).filter((target) =>
		canTransition(resource.editorialStatus, target, user.role),
	);
}

const STATUS_VERBS: Record<string, [string, string]> = {
	published: ["publicado", "publicados"],
	archived: ["despublicado", "despublicados"],
};

/** Tope de fallos que se listan en el resumen; el resto se cuenta. */
const MAX_FAILURES_IN_SUMMARY = 5;

/**
 * Fallos de un lote con su título y su error, para que el usuario sepa qué
 * revisar y no solo cuántos fallaron.
 */
function failureSummary(
	results: Array<{ id: string; ok: boolean; error?: string }>,
	titles: Record<string, string> = {},
): string {
	const failures = results.filter((result) => !result.ok);
	if (failures.length === 0) return "";
	const shown = failures.slice(0, MAX_FAILURES_IN_SUMMARY).map((failure) => {
		const who = titles[failure.id] ? `«${titles[failure.id]}»` : failure.id;
		return `${who} (${failure.error ?? "sin detalle"})`;
	});
	const rest = failures.length - MAX_FAILURES_IN_SUMMARY;
	return `${shown.join(", ")}${rest > 0 ? ` y ${rest} más` : ""}`;
}

/** Resumen legible del resultado de un cambio de estado en lote (#718). */
export function summarizeBulkStatus(
	result: BulkStatusResult,
	status: string,
	titles: Record<string, string> = {},
): string {
	const [one, many] = STATUS_VERBS[status] ?? ["actualizado", "actualizados"];
	const done =
		result.succeeded === 1
			? `1 recurso ${one}`
			: `${result.succeeded} recursos ${many}`;
	if (result.failed === 0) return `${done} correctamente.`;
	const detail = failureSummary(result.results, titles);
	return `${done}. ${
		result.failed === 1
			? "1 recurso no cambió"
			: `${result.failed} recursos no cambiaron`
	}: ${detail || "revisa permisos o estado"}.`;
}

/** Resumen legible del resultado de un borrado en lote (#718). */
export function summarizeBulkDelete(
	result: BulkDeleteResult,
	titles: Record<string, string> = {},
): string {
	const done =
		result.succeeded === 1
			? "1 recurso eliminado"
			: `${result.succeeded} recursos eliminados`;
	if (result.failed === 0) return `${done}.`;
	const detail = failureSummary(result.results, titles);
	return `${done}. ${
		result.failed === 1
			? "1 recurso no se pudo eliminar"
			: `${result.failed} recursos no se pudieron eliminar`
	}: ${detail || "revisa permisos o estado"}.`;
}

function formatDate(d: Resource["createdAt"]): string {
	if (!d) return "-";
	return new Date(d).toLocaleDateString("es-ES", {
		day: "numeric",
		month: "short",
		year: "numeric",
	});
}

function getResourceIcon(type: string): {
	icon: string;
	className: string;
} {
	const t = type?.toLowerCase() ?? "";
	if (t.includes("ode") || t.includes("scorm") || t.includes("learning"))
		return { icon: "menu_book", className: "admin-resource-icon--book" };
	if (t.includes("video") || t.includes("multimedia") || t.includes("audio"))
		return { icon: "smart_display", className: "admin-resource-icon--video" };
	if (t.includes("document") || t.includes("pdf") || t.includes("text"))
		return { icon: "description", className: "admin-resource-icon--doc" };
	return { icon: "article", className: "admin-resource-icon--default" };
}

function getTypeBadgeClass(type: string): string {
	const t = type?.toLowerCase() ?? "";
	if (t.includes("ode") || t.includes("scorm") || t.includes("learning"))
		return "type-badge--ode";
	if (t.includes("video") || t.includes("multimedia") || t.includes("audio"))
		return "type-badge--multimedia";
	if (t.includes("document") || t.includes("pdf") || t.includes("text"))
		return "type-badge--document";
	return "type-badge--default";
}

function getInitials(name: string): string {
	return name
		.split(/\s+/)
		.map((w) => w[0] ?? "")
		.slice(0, 2)
		.join("")
		.toUpperCase();
}

export function buildAdminResourceColumns(options: {
	user: SessionData["user"] | null;
	busyAction?: boolean;
	onDelete: (resource: Resource) => void;
	onTransition?: (resource: Resource, target: "published" | "archived") => void;
}): Column<Resource>[] {
	const { user, busyAction = false, onDelete, onTransition } = options;
	const canEdit = (r: Resource) => !!user && canManageResource(user, r);
	const canReview = (r: Resource) => !!user && canReviewResource(user, r);
	return [
		{
			key: "title",
			label: "Titulo del Recurso",
			render: (r) => {
				const iconInfo = getResourceIcon(r.resourceType);
				const destination = canReview(r)
					? url(`editar?id=${r.id}`)
					: url(`recurso?slug=${r.slug}`);
				return (
					<div className="admin-resource-cell">
						<div className={`admin-resource-icon ${iconInfo.className}`}>
							<span className="material-symbols-outlined">{iconInfo.icon}</span>
						</div>
						<div>
							<a href={destination} className="admin-resource-title">
								{r.title}
							</a>
							<div className="admin-resource-id">ID: {r.id.slice(0, 12)}</div>
						</div>
					</div>
				);
			},
		},
		{
			key: "type",
			label: "Tipo",
			render: (r) => (
				<span className={`type-badge ${getTypeBadgeClass(r.resourceType)}`}>
					{r.resourceType ? resourceTypeLabel(r.resourceType) : "-"}
				</span>
			),
		},
		{
			key: "language",
			label: "Idioma",
			render: (r) => (
				<span style={{ fontSize: "0.875rem", fontWeight: 500 }}>
					{r.language || "-"}
				</span>
			),
		},
		{
			key: "status",
			label: "Estado",
			render: (r) => {
				const s = STATUS_MAP[r.editorialStatus] ?? {
					label: r.editorialStatus,
					className: "status-draft",
				};
				return (
					<div className="admin-resource-status">
						<div className={`status-badge ${s.className}`}>
							<span className="status-badge-dot" />
							{s.label}
						</div>
						<ValidatedBadge resource={r} />
					</div>
				);
			},
		},
		{
			key: "author",
			label: "Autor",
			render: (r) => {
				const name = r.createdByName || r.author || "Sin autor";
				return (
					<div className="admin-author-cell">
						<div className="admin-author-avatar">{getInitials(name)}</div>
						<span className="admin-author-name">{name}</span>
					</div>
				);
			},
		},
		{
			key: "createdAt",
			label: "Creado",
			render: (r) => (
				<span className="admin-date-cell">{formatDate(r.createdAt)}</span>
			),
		},
		{
			key: "updatedAt",
			label: "Ultima Act.",
			render: (r) => (
				<span className="admin-date-cell">{formatDate(r.updatedAt)}</span>
			),
		},
		{
			key: "actions",
			label: "Acciones",
			headerClassName: "admin-table-th-right",
			className: "",
			render: (r) => {
				const transitions = availableListingTransitions(user, r);
				return (
					<div className="admin-actions-cell">
						{canEdit(r) ? (
							<>
								{transitions.map((target) => (
									<button
										key={target}
										type="button"
										className={`admin-action-btn ${
											target === "published"
												? "admin-action-btn--publish"
												: "admin-action-btn--unpublish"
										}`}
										disabled={busyAction}
										onClick={() => onTransition?.(r, target)}
										aria-label={`${target === "published" ? "Publicar" : "Despublicar"} ${r.title}`}
									>
										<span className="material-symbols-outlined">
											{target === "published" ? "publish" : "unpublished"}
										</span>
									</button>
								))}
								<a
									href={url(`editar?id=${r.id}`)}
									className="admin-action-btn admin-action-btn--edit"
									aria-label={`Editar ${r.title}`}
								>
									<span className="material-symbols-outlined">edit</span>
								</a>
								<button
									type="button"
									className="admin-action-btn admin-action-btn--delete"
									disabled={busyAction}
									onClick={() => onDelete(r)}
									aria-label={`Eliminar ${r.title}`}
								>
									<span className="material-symbols-outlined">delete</span>
								</button>
							</>
						) : canReview(r) ? (
							// #496: the edit page, read-only, with the editorial actions.
							<a
								href={url(`editar?id=${r.id}`)}
								className="admin-resource-readonly"
								aria-label={`Revisar ${r.title}`}
							>
								Revisar
							</a>
						) : (
							<a
								href={url(`recurso?slug=${r.slug}`)}
								className="admin-resource-readonly"
								aria-label={`Solo lectura: ${r.title}`}
							>
								Solo lectura
							</a>
						)}
					</div>
				);
			},
		},
	];
}

export function AdminResourcesSection() {
	const [rows, setRows] = useState<Resource[]>([]);
	const [session, setSession] = useState<SessionData | null>(null);
	const [filters, setFilters] = useState<AdminResourceFilters>(
		EMPTY_ADMIN_RESOURCE_FILTERS,
	);
	const [page, setPage] = useState(1);
	const [total, setTotal] = useState(0);
	const [loading, setLoading] = useState(true);
	const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(
		new Set(),
	);
	const [pendingAction, setPendingAction] = useState<{
		action: AdminResourceAction;
		resources: Resource[];
	} | null>(null);
	const [actionBusy, setActionBusy] = useState(false);
	const [feedback, setFeedback] = useState<{
		variant: "success" | "error";
		message: string;
	} | null>(null);

	// Stat counts
	const [statTotal, setStatTotal] = useState(0);
	const [statPublished, setStatPublished] = useState(0);
	const [statReview, setStatReview] = useState(0);
	const [statDraft, setStatDraft] = useState(0);
	const [statArchived, setStatArchived] = useState(0);

	const loadStats = useCallback(async () => {
		try {
			const api = await getApiClient();
			const [all, pub, rev, dra, arch] = await Promise.all([
				api.listAdminResources({ limit: 1, offset: 0 }),
				api.listAdminResources({ limit: 1, offset: 0, status: "published" }),
				api.listAdminResources({ limit: 1, offset: 0, status: "review" }),
				api.listAdminResources({ limit: 1, offset: 0, status: "draft" }),
				api.listAdminResources({ limit: 1, offset: 0, status: "archived" }),
			]);
			setStatTotal(all.total);
			setStatPublished(pub.total);
			setStatReview(rev.total);
			setStatDraft(dra.total);
			setStatArchived(arch.total);
		} catch {
			/* keep zeros */
		}
	}, []);

	const loadResources = useCallback(
		async (nextPage: number, nextFilters: AdminResourceFilters) => {
			setLoading(true);
			try {
				const api = await getApiClient();
				const result = await api.listAdminResources(
					buildAdminResourceListParams(nextFilters, nextPage),
				);
				startTransition(() => {
					setRows(result.data);
					setTotal(result.total);
					setPage(nextPage);
					setFilters(nextFilters);
					setSelectedKeys(new Set());
				});
			} catch {
				setRows([]);
				setTotal(0);
			} finally {
				setLoading(false);
			}
		},
		[],
	);

	useEffect(() => {
		void (async () => {
			try {
				const api = await getApiClient();
				setSession(await api.getSession());
			} catch {
				setSession(null);
			}
			await loadStats();
			await loadResources(1, EMPTY_ADMIN_RESOURCE_FILTERS);
		})();
	}, [loadStats, loadResources]);

	const user = session?.user ?? null;
	const canSelect = (r: Resource) => !!user && canManageResource(user, r);

	function applyFilters(next: AdminResourceFilters) {
		void loadResources(1, next);
	}

	function clearFilters() {
		applyFilters(EMPTY_ADMIN_RESOURCE_FILTERS);
	}

	function updateFilter<K extends keyof AdminResourceFilters>(
		key: K,
		value: AdminResourceFilters[K],
	) {
		setFilters((current) => ({ ...current, [key]: value }));
	}

	function toggleRow(key: string, selected: boolean) {
		setSelectedKeys((current) => {
			const next = new Set(current);
			if (selected) next.add(key);
			else next.delete(key);
			return next;
		});
	}

	function toggleAll(selected: boolean) {
		setSelectedKeys(
			selected ? new Set(rows.filter(canSelect).map((r) => r.id)) : new Set(),
		);
	}

	function openAction(action: AdminResourceAction, resources: Resource[]) {
		if (resources.length === 0) return;
		setFeedback(null);
		setPendingAction({ action, resources });
	}

	async function handleActionConfirm(options: {
		checklist?: ReviewChecklistInput;
		reason?: string;
	}) {
		if (!pendingAction) return;
		// Solo viaja lo que el diálogo ha anunciado como elegible.
		const ids = bulkRequestIds(
			pendingAction.resources,
			pendingAction.action,
			user?.role ?? "reader",
		);
		if (ids.length === 0) {
			setPendingAction(null);
			setFeedback({
				variant: "error",
				message: "Ningún recurso seleccionado permite esta acción.",
			});
			return;
		}
		const titles = Object.fromEntries(
			pendingAction.resources.map((resource) => [resource.id, resource.title]),
		);
		setActionBusy(true);
		try {
			const api = await getApiClient();
			if (pendingAction.action === "delete") {
				const result = await api.bulkDeleteResources(ids);
				setFeedback({
					variant: result.failed > 0 ? "error" : "success",
					message: summarizeBulkDelete(result, titles),
				});
			} else {
				const result = await api.bulkUpdateResourceStatus({
					ids,
					status: pendingAction.action,
					reason: options.reason,
					checklist: options.checklist,
				});
				setFeedback({
					variant: result.failed > 0 ? "error" : "success",
					message: summarizeBulkStatus(result, pendingAction.action, titles),
				});
			}
		} catch (error) {
			// Revisión de #736: un fallo de red o un 500 no dice qué se aplicó;
			// el lote pudo cambiar recursos antes de cortarse.
			const reason =
				error instanceof Error
					? error.message
					: "No se pudo completar la operación";
			setFeedback({
				variant: "error",
				message: `${reason}. La lista se ha recargado con el estado actual.`,
			});
		}
		// Con éxito, éxito parcial o error, la lista sale siempre del servidor.
		const affected = pendingAction.resources.length;
		setPendingAction(null);
		try {
			await loadStats();
			await loadResources(
				affected >= rows.length && page > 1 ? page - 1 : page,
				filters,
			);
		} finally {
			setActionBusy(false);
		}
	}

	const publishedPct =
		statTotal > 0 ? Math.round((statPublished / statTotal) * 100) : 0;

	const columns = buildAdminResourceColumns({
		user,
		busyAction: actionBusy,
		onDelete: (resource) => openAction("delete", [resource]),
		onTransition: (resource, target) => openAction(target, [resource]),
	});

	const selectedResources = rows.filter((r) => selectedKeys.has(r.id));

	return (
		<>
			<div className="admin-section-header">
				<h1>Listado de Recursos</h1>
				<p>Gestion centralizada de contenidos educativos</p>
			</div>

			{/* Stat cards */}
			<div className="admin-stats-grid">
				<div className="admin-stat-card">
					<div className="admin-stat-card-top">
						<div className="admin-stat-icon admin-stat-icon--total">
							<span className="material-symbols-outlined">library_books</span>
						</div>
						<span className="admin-stat-label">Total</span>
					</div>
					<div className="admin-stat-value">
						{statTotal.toLocaleString("es-ES")}
					</div>
					<div className="admin-stat-subtitle admin-stat-subtitle--secondary">
						Recursos en la plataforma
					</div>
				</div>

				<div className="admin-stat-card">
					<div className="admin-stat-card-top">
						<div className="admin-stat-icon admin-stat-icon--published">
							<span className="material-symbols-outlined">check_circle</span>
						</div>
						<span className="admin-stat-label">Publicados</span>
					</div>
					<div className="admin-stat-value">
						{statPublished.toLocaleString("es-ES")}
					</div>
					<div className="admin-stat-subtitle admin-stat-subtitle--muted">
						{publishedPct}% de efectividad
					</div>
				</div>

				<div className="admin-stat-card">
					<div className="admin-stat-card-top">
						<div className="admin-stat-icon admin-stat-icon--review">
							<span className="material-symbols-outlined">pending_actions</span>
						</div>
						<span className="admin-stat-label">En Revision</span>
					</div>
					<div className="admin-stat-value">
						{statReview.toLocaleString("es-ES")}
					</div>
					<div className="admin-stat-subtitle admin-stat-subtitle--tertiary">
						Requiere atencion
					</div>
				</div>

				<div className="admin-stat-card">
					<div className="admin-stat-card-top">
						<div className="admin-stat-icon admin-stat-icon--draft">
							<span className="material-symbols-outlined">draft</span>
						</div>
						<span className="admin-stat-label">Borradores</span>
					</div>
					<div className="admin-stat-value">
						{statDraft.toLocaleString("es-ES")}
					</div>
					<div className="admin-stat-subtitle admin-stat-subtitle--muted">
						Sin finalizar
					</div>
				</div>

				<div className="admin-stat-card">
					<div className="admin-stat-card-top">
						<div className="admin-stat-icon admin-stat-icon--archived">
							<span className="material-symbols-outlined">inventory_2</span>
						</div>
						<span className="admin-stat-label">Archivados</span>
					</div>
					<div className="admin-stat-value">
						{statArchived.toLocaleString("es-ES")}
					</div>
					<div className="admin-stat-subtitle admin-stat-subtitle--muted">
						Retirados del catalogo
					</div>
				</div>
			</div>

			{/* Filter bar */}
			<div className="admin-filter-bar">
				<div className="admin-filter-bar-inner">
					<div className="admin-filter-search">
						<span className="admin-filter-label">Busqueda avanzada</span>
						<div className="admin-search-wrap">
							<input
								type="search"
								className="admin-search-input"
								placeholder="Buscar por titulo, autor o palabra clave..."
								value={filters.search}
								onChange={(e) => updateFilter("search", e.target.value)}
								onKeyDown={(e) => {
									if (e.key === "Enter") {
										e.preventDefault();
										applyFilters(filters);
									}
								}}
							/>
							<span
								className="material-symbols-outlined admin-search-icon"
								aria-hidden="true"
							>
								search
							</span>
						</div>
					</div>
					<div className="admin-status-pills">
						<span className="admin-filter-label">Estado del Recurso</span>
						<div className="admin-status-pills-inner">
							{ADMIN_RESOURCE_STATUS_FILTERS.map((f) => (
								<button
									key={f.value}
									type="button"
									className={`admin-status-pill${filters.status === f.value ? " admin-status-pill-active" : ""}`}
									onClick={() => applyFilters({ ...filters, status: f.value })}
								>
									{f.label}
								</button>
							))}
						</div>
					</div>
				</div>

				<div className="admin-filter-grid">
					<label className="admin-filter-field">
						<span className="admin-filter-label">Validación</span>
						<select
							value={filters.validation}
							onChange={(e) =>
								applyFilters({
									...filters,
									validation: e.target
										.value as AdminResourceFilters["validation"],
								})
							}
						>
							<option value="">Todos</option>
							<option value="validated">Validados</option>
							<option value="not_validated">Sin validar</option>
						</select>
					</label>
					<label className="admin-filter-field">
						<span className="admin-filter-label">Tipo de recurso</span>
						<select
							value={filters.resourceType}
							onChange={(e) =>
								applyFilters({ ...filters, resourceType: e.target.value })
							}
						>
							<option value="">Todos</option>
							{ALL_RESOURCE_TYPES.map((option) => (
								<option key={option.value} value={option.value}>
									{option.label}
								</option>
							))}
						</select>
					</label>
					<label className="admin-filter-field">
						<span className="admin-filter-label">Idioma</span>
						<select
							value={filters.language}
							onChange={(e) =>
								applyFilters({ ...filters, language: e.target.value })
							}
						>
							<option value="">Todos</option>
							{LANGUAGE_OPTIONS.map((option) => (
								<option key={option.value} value={option.value}>
									{option.label}
								</option>
							))}
						</select>
					</label>
					<label className="admin-filter-field">
						<span className="admin-filter-label">Licencia</span>
						<select
							value={filters.license}
							onChange={(e) =>
								applyFilters({ ...filters, license: e.target.value })
							}
						>
							<option value="">Todas</option>
							{LICENSE_OPTIONS.map((option) => (
								<option key={option.value} value={option.value}>
									{option.label}
								</option>
							))}
						</select>
					</label>
					<label className="admin-filter-field">
						<span className="admin-filter-label">Correo del autor</span>
						<input
							type="email"
							value={filters.authorEmail}
							placeholder="autor@ejemplo.org"
							onChange={(e) => updateFilter("authorEmail", e.target.value)}
							onKeyDown={(e) => {
								if (e.key === "Enter") {
									e.preventDefault();
									applyFilters(filters);
								}
							}}
						/>
					</label>
					<label className="admin-filter-field">
						<span className="admin-filter-label">Creado desde</span>
						<input
							type="date"
							value={filters.createdFrom}
							onChange={(e) =>
								applyFilters({ ...filters, createdFrom: e.target.value })
							}
						/>
					</label>
					<label className="admin-filter-field">
						<span className="admin-filter-label">Creado hasta</span>
						<input
							type="date"
							value={filters.createdTo}
							onChange={(e) =>
								applyFilters({ ...filters, createdTo: e.target.value })
							}
						/>
					</label>
					<div className="admin-filter-actions">
						<button
							type="button"
							className="admin-btn admin-btn--primary"
							onClick={() => applyFilters(filters)}
						>
							Aplicar filtros
						</button>
						<button type="button" className="admin-btn" onClick={clearFilters}>
							Limpiar
						</button>
					</div>
				</div>
			</div>

			<AccessibleFeedback
				message={feedback?.message ?? ""}
				variant={feedback?.variant ?? "neutral"}
				polite={feedback?.variant !== "error"}
			/>

			{selectedKeys.size > 0 ? (
				<section className="admin-bulk-bar" aria-label="Operaciones masivas">
					<span className="admin-bulk-count">
						{selectedKeys.size} seleccionados
					</span>
					<button
						type="button"
						className="admin-btn admin-btn--primary"
						disabled={actionBusy}
						onClick={() => openAction("published", selectedResources)}
					>
						Publicar
					</button>
					<button
						type="button"
						className="admin-btn"
						disabled={actionBusy}
						onClick={() => openAction("archived", selectedResources)}
					>
						Despublicar
					</button>
					<button
						type="button"
						className="admin-btn admin-btn--danger"
						disabled={actionBusy}
						onClick={() => openAction("delete", selectedResources)}
					>
						Eliminar
					</button>
					<button
						type="button"
						className="admin-btn"
						disabled={actionBusy}
						onClick={() => setSelectedKeys(new Set())}
					>
						Quitar selección
					</button>
				</section>
			) : null}

			{/* Data table */}
			<AdminTable<Resource>
				columns={columns}
				data={rows}
				getKey={(r) => r.id}
				loading={loading}
				total={total}
				page={page}
				pageSize={PAGE_SIZE}
				onPageChange={(p) => void loadResources(p, filters)}
				emptyMessage="No hay recursos para los filtros actuales."
				selectable
				selectedKeys={selectedKeys}
				onToggleRow={toggleRow}
				onToggleAll={toggleAll}
				isRowSelectable={canSelect}
				rowSelectionLabel={(r) => `Seleccionar ${r.title}`}
			/>

			{pendingAction ? (
				<AdminResourceActionDialog
					open
					action={pendingAction.action}
					resources={pendingAction.resources}
					userRole={user?.role ?? "reader"}
					busy={actionBusy}
					onCancel={() => setPendingAction(null)}
					onConfirm={(options) => void handleActionConfirm(options)}
				/>
			) : null}
		</>
	);
}
