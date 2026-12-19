import {
	startTransition,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import type {
	UserActivityRecord,
	UserRecord,
	UserResourceRecord,
} from "../../lib/api-client.ts";
import { getApiClient } from "../../lib/get-api-client.ts";
import { url } from "../../lib/paths.ts";
import { AccessibleFeedback } from "../shared/AccessibleFeedback.tsx";
import { ModalFrame } from "../shared/ModalFrame.tsx";
import { AdminTable, type Column } from "./AdminTable.tsx";
import { runUserUpdate } from "./user-update.ts";

const PAGE_SIZE = 10;

/**
 * Última página válida para un total de resultados (#719). Tras bloquear la
 * última cuenta de la última página el total baja y la página pedida deja de
 * existir: hay que volver a la última que sí tiene filas.
 */
export function lastPageFor(
	total: number,
	pageSize: number = PAGE_SIZE,
): number {
	return Math.max(1, Math.ceil(total / pageSize));
}

const ROLE_OPTIONS = [
	{ value: "reader", label: "Lector" },
	{ value: "author", label: "Autor" },
	{ value: "editor", label: "Editor" },
	{ value: "curator", label: "Curador" },
	{ value: "admin", label: "Administrador" },
];

const ROLE_FILTER_OPTIONS = [{ value: "", label: "Todos" }, ...ROLE_OPTIONS];

/** #719: filtro del listado por cuenta activa o bloqueada. */
export type UserStatusFilter = "" | "active" | "blocked";

export const STATUS_FILTER_OPTIONS: {
	value: UserStatusFilter;
	label: string;
}[] = [
	{ value: "", label: "Todos" },
	{ value: "active", label: "Activos" },
	{ value: "blocked", label: "Bloqueados" },
];

/** Traduce el filtro de la interfaz al parámetro `status` de la API. */
export function userStatusQuery(
	filter: UserStatusFilter,
): "active" | "blocked" | undefined {
	return filter === "" ? undefined : filter;
}

/**
 * Última petición del listado (#719): los filtros se pueden cambiar antes de
 * que responda la petición anterior y, sin esta guarda, la respuesta vieja
 * pisa a la nueva y deja filas que no corresponden al filtro visible.
 */
export function createLatestRequestGuard() {
	let latest = 0;
	return {
		begin: () => {
			latest += 1;
			return latest;
		},
		isLatest: (token: number) => token === latest,
	};
}

function roleLabel(role: string): string {
	return ROLE_OPTIONS.find((o) => o.value === role)?.label ?? role;
}

function formatDate(d: UserRecord["createdAt"]): string {
	if (!d) return "-";
	return new Date(d as string | number).toLocaleDateString("es-ES", {
		day: "numeric",
		month: "short",
		year: "numeric",
	});
}

function formatDateTime(d: UserRecord["lastLoginAt"]): string {
	if (!d) return "Sin accesos registrados";
	return new Date(d as string | number).toLocaleString("es-ES", {
		day: "numeric",
		month: "short",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}

const RESOURCE_STATUS: Record<string, { label: string; className: string }> = {
	published: { label: "Publicado", className: "status-published" },
	review: { label: "En revisión", className: "status-review" },
	draft: { label: "Borrador", className: "status-draft" },
	archived: { label: "Archivado", className: "status-archived" },
};

interface UserDialogProps {
	user?: UserRecord | null;
	onClose: () => void;
	onSaved: () => void;
}

function UserDialog({ user, onClose, onSaved }: UserDialogProps) {
	const isEdit = !!user;
	const [name, setName] = useState(user?.name ?? "");
	const [email, setEmail] = useState(user?.email ?? "");
	const [role, setRole] = useState(user?.role ?? "author");
	const [password, setPassword] = useState("");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");

	async function handleSubmit(e: React.FormEvent) {
		e.preventDefault();
		if (saving) return;
		setSaving(true);
		setError("");

		try {
			const api = await getApiClient();
			if (user) {
				// #719: si la API rechaza el cambio, se queda el diálogo abierto
				// con el error; no se cierra como si se hubiera guardado.
				const outcome = await runUserUpdate(api, user.id, {
					name: name.trim(),
					role,
				});
				if (!outcome.ok) {
					setError(outcome.error);
					return;
				}
			} else {
				// Alta desde administración (DEF-019): crea el usuario sin tocar la
				// sesión del administrador (no usa el registro público de Better Auth).
				const result = await api.createUser({
					name: name.trim(),
					email: email.trim(),
					password,
					role,
				});
				if (!result.ok) {
					throw new Error(result.error || "Error al crear usuario");
				}
			}
			onSaved();
			onClose();
		} catch (err) {
			setError((err as Error).message || "Error al guardar");
		} finally {
			setSaving(false);
		}
	}

	const dialogRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		function handleMouseDown(e: MouseEvent) {
			if (dialogRef.current && !dialogRef.current.contains(e.target as Node)) {
				onClose();
			}
		}
		document.addEventListener("mousedown", handleMouseDown);
		return () => document.removeEventListener("mousedown", handleMouseDown);
	}, [onClose]);

	return (
		<div className="admin-dialog-overlay">
			<div
				ref={dialogRef}
				className="admin-dialog"
				role="dialog"
				aria-modal="true"
				aria-label={isEdit ? "Editar usuario" : "Crear usuario"}
			>
				<div className="admin-dialog-header">
					<h2>{isEdit ? "Editar usuario" : "Crear usuario"}</h2>
					<button
						type="button"
						className="admin-dialog-close"
						onClick={onClose}
						aria-label="Cerrar"
					>
						<span className="material-symbols-outlined">close</span>
					</button>
				</div>

				{error && <div className="admin-dialog-error">{error}</div>}

				<form onSubmit={handleSubmit} className="admin-dialog-form">
					<div className="admin-dialog-field">
						<label htmlFor="user-name">Nombre</label>
						<input
							id="user-name"
							type="text"
							value={name}
							onChange={(e) => setName(e.target.value)}
							placeholder="Nombre completo"
							required
						/>
					</div>

					{!isEdit && (
						<>
							<div className="admin-dialog-field">
								<label htmlFor="user-email">Correo electrónico</label>
								<input
									id="user-email"
									type="email"
									value={email}
									onChange={(e) => setEmail(e.target.value)}
									placeholder="email@ejemplo.com"
									required
								/>
							</div>
							<div className="admin-dialog-field">
								<label htmlFor="user-password">Contraseña</label>
								<input
									id="user-password"
									type="password"
									value={password}
									onChange={(e) => setPassword(e.target.value)}
									placeholder="Mínimo 8 caracteres"
									required
									minLength={8}
								/>
							</div>
						</>
					)}

					<div className="admin-dialog-field">
						<label htmlFor="user-role">Rol</label>
						<select
							id="user-role"
							value={role}
							onChange={(e) => setRole(e.target.value)}
						>
							{ROLE_OPTIONS.map((o) => (
								<option key={o.value} value={o.value}>
									{o.label}
								</option>
							))}
						</select>
					</div>

					<div className="admin-dialog-actions">
						<button
							type="button"
							className="admin-dialog-cancel"
							onClick={onClose}
						>
							Cancelar
						</button>
						<button
							type="submit"
							className="admin-dialog-submit"
							disabled={saving}
						>
							{saving
								? "Guardando..."
								: isEdit
									? "Guardar cambios"
									: "Crear usuario"}
						</button>
					</div>
				</form>
			</div>
		</div>
	);
}

/** Datos de la ficha de usuario que carga la administración (#719). */
export interface UserDetailData {
	activity: UserActivityRecord[];
	activityTotal: number;
	resources: UserResourceRecord[];
	resourcesTotal: number;
}

interface UserDetailContentProps {
	user: UserRecord;
	data: UserDetailData;
	activityLoading?: boolean;
	resourcesLoading?: boolean;
	activityError?: string;
	resourcesError?: string;
	onRetryActivity?: () => void;
	onRetryResources?: () => void;
	activityPage?: number;
	activityPageSize?: number;
	resourcesPage?: number;
	resourcesPageSize?: number;
	onActivityPageChange?: (page: number) => void;
	onResourcesPageChange?: (page: number) => void;
}

function initials(name: string): string {
	return name
		.split(/\s+/)
		.map((w) => w[0] ?? "")
		.slice(0, 2)
		.join("")
		.toUpperCase();
}

function MiniPager({
	page,
	pageSize,
	total,
	label,
	onChange,
}: {
	page: number;
	pageSize: number;
	total: number;
	label: string;
	onChange?: (page: number) => void;
}) {
	const totalPages = Math.max(1, Math.ceil(total / pageSize));
	if (!onChange || total <= pageSize) return null;
	return (
		<div className="admin-user-detail-pager">
			<button
				type="button"
				disabled={page <= 1}
				onClick={() => onChange(page - 1)}
				aria-label={`Página anterior de ${label}`}
			>
				<span className="material-symbols-outlined">chevron_left</span>
			</button>
			<span>
				Página {page} de {totalPages}
			</span>
			<button
				type="button"
				disabled={page >= totalPages}
				onClick={() => onChange(page + 1)}
				aria-label={`Página siguiente de ${label}`}
			>
				<span className="material-symbols-outlined">chevron_right</span>
			</button>
		</div>
	);
}

/**
 * Aviso de error de una sección de la ficha con su reintento (#719).
 */
function SectionError({
	message,
	onRetry,
}: {
	message: string;
	onRetry?: () => void;
}) {
	return (
		<div className="admin-user-detail-error" role="alert">
			<span>{message}</span>
			{onRetry ? (
				<button type="button" className="admin-toggle-btn" onClick={onRetry}>
					Reintentar
				</button>
			) : null}
		</div>
	);
}

/**
 * #719: ficha de una cuenta para la administración. Solo los datos necesarios
 * (ADR-0037): cuenta, último acceso autenticado, recursos asociados y actividad.
 */
export function UserDetailContent({
	user,
	data,
	activityLoading = false,
	resourcesLoading = false,
	activityError = "",
	resourcesError = "",
	onRetryActivity,
	onRetryResources,
	activityPage = 1,
	activityPageSize = 5,
	resourcesPage = 1,
	resourcesPageSize = 5,
	onActivityPageChange,
	onResourcesPageChange,
}: UserDetailContentProps) {
	const displayName = user.name || user.email;
	return (
		<div className="admin-user-detail">
			<div className="admin-user-detail-header">
				<div className="admin-author-avatar">{initials(displayName)}</div>
				<div className="admin-user-detail-identity">
					<h2>{displayName}</h2>
					<div className="admin-user-detail-muted">{user.email}</div>
				</div>
				<span
					className={`admin-active-badge ${user.isActive ? "admin-active-badge--active" : "admin-active-badge--inactive"}`}
				>
					{user.isActive ? "Activo" : "Bloqueado"}
				</span>
			</div>

			<dl className="admin-user-detail-meta">
				<div>
					<dt>Rol</dt>
					<dd>{roleLabel(user.role)}</dd>
				</div>
				<div>
					<dt>Registro</dt>
					<dd>{formatDate(user.createdAt)}</dd>
				</div>
				<div>
					<dt>Último acceso autenticado</dt>
					<dd>{formatDateTime(user.lastLoginAt)}</dd>
				</div>
			</dl>

			<section className="admin-user-detail-section">
				<h3>Recursos asociados ({data.resourcesTotal})</h3>
				{resourcesError ? (
					<SectionError message={resourcesError} onRetry={onRetryResources} />
				) : null}
				{resourcesLoading ? (
					<p className="admin-user-detail-empty">Cargando...</p>
				) : data.resources.length === 0 ? (
					resourcesError ? null : (
						<p className="admin-user-detail-empty">
							Esta cuenta todavía no ha creado recursos.
						</p>
					)
				) : (
					<ul className="admin-user-detail-list">
						{data.resources.map((resource) => {
							const status = RESOURCE_STATUS[resource.editorialStatus] ?? {
								label: resource.editorialStatus,
								className: "status-draft",
							};
							return (
								<li key={resource.id} className="admin-user-detail-item">
									<a
										href={url(`editar?id=${resource.id}`)}
										className="admin-user-detail-link"
									>
										{resource.title}
									</a>
									<span className={`status-badge ${status.className}`}>
										<span className="status-badge-dot" />
										{status.label}
									</span>
									<span className="admin-date-cell">
										{formatDate(resource.updatedAt)}
									</span>
								</li>
							);
						})}
					</ul>
				)}
				<MiniPager
					page={resourcesPage}
					pageSize={resourcesPageSize}
					total={data.resourcesTotal}
					label="recursos"
					onChange={onResourcesPageChange}
				/>
			</section>

			<section className="admin-user-detail-section">
				<h3>Actividad disponible ({data.activityTotal})</h3>
				{activityError ? (
					<SectionError message={activityError} onRetry={onRetryActivity} />
				) : null}
				{activityLoading ? (
					<p className="admin-user-detail-empty">Cargando...</p>
				) : data.activity.length === 0 ? (
					activityError ? null : (
						<p className="admin-user-detail-empty">
							No hay actividad registrada para esta cuenta.
						</p>
					)
				) : (
					<ul className="admin-user-detail-list">
						{data.activity.map((event) => (
							<li key={event.id} className="admin-user-detail-item">
								<div>
									<strong>{event.description}</strong>
									<div className="admin-user-detail-muted">
										{event.type}
										{event.resourceTitle ? ` · ${event.resourceTitle}` : ""}
									</div>
								</div>
								<span className="admin-date-cell">
									{formatDateTime(event.createdAt)}
								</span>
							</li>
						))}
					</ul>
				)}
				<MiniPager
					page={activityPage}
					pageSize={activityPageSize}
					total={data.activityTotal}
					label="actividad"
					onChange={onActivityPageChange}
				/>
			</section>
		</div>
	);
}

const DETAIL_ACTIVITY_PAGE_SIZE = 5;
const DETAIL_RESOURCES_PAGE_SIZE = 5;

/**
 * Mensaje de error de una sección de la ficha (#719): distingue el fallo de
 * red del error HTTP para que el aviso sea útil.
 */
function detailErrorMessage(prefix: string, error: unknown): string {
	if (error instanceof TypeError) {
		return `${prefix}: fallo de conexión. Revisa tu conexión y reinténtalo.`;
	}
	if (error instanceof Error && error.message) {
		return `${prefix}: ${error.message}`;
	}
	return `${prefix}. Inténtalo de nuevo.`;
}

function UserDetailDialog({
	userId,
	onClose,
}: {
	userId: string;
	onClose: () => void;
}) {
	const [user, setUser] = useState<UserRecord | null>(null);
	const [userLoading, setUserLoading] = useState(true);
	const [activityPage, setActivityPage] = useState(1);
	const [resourcesPage, setResourcesPage] = useState(1);
	const [data, setData] = useState<UserDetailData>({
		activity: [],
		activityTotal: 0,
		resources: [],
		resourcesTotal: 0,
	});
	const [activityLoading, setActivityLoading] = useState(true);
	const [resourcesLoading, setResourcesLoading] = useState(true);
	const [activityError, setActivityError] = useState("");
	const [resourcesError, setResourcesError] = useState("");
	// Descarta respuestas viejas al cambiar de página, cerrar o reintentar.
	const activityRequest = useRef(0);
	const resourcesRequest = useRef(0);

	useEffect(() => {
		let cancelled = false;
		(async () => {
			const api = await getApiClient();
			const found = await api.getUserById(userId);
			if (!cancelled) setUser(found);
		})()
			.catch(() => {
				if (!cancelled) setUser(null);
			})
			.finally(() => {
				if (!cancelled) setUserLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [userId]);

	// Cada sección carga y falla por su cuenta (#719): un error de la actividad
	// no borra los recursos ya cargados (ni al revés), y cada una se reintenta
	// sin volver a pedir la otra.
	const loadActivity = useCallback(async () => {
		const request = ++activityRequest.current;
		setActivityLoading(true);
		try {
			const api = await getApiClient();
			const result = await api.listUserActivity(userId, {
				limit: DETAIL_ACTIVITY_PAGE_SIZE,
				offset: (activityPage - 1) * DETAIL_ACTIVITY_PAGE_SIZE,
			});
			if (activityRequest.current !== request) return;
			setData((prev) => ({
				...prev,
				activity: result.data,
				activityTotal: result.total,
			}));
			setActivityError("");
		} catch (error) {
			if (activityRequest.current === request) {
				setActivityError(
					detailErrorMessage("No se pudo cargar la actividad", error),
				);
			}
		} finally {
			if (activityRequest.current === request) setActivityLoading(false);
		}
	}, [userId, activityPage]);

	const loadResources = useCallback(async () => {
		const request = ++resourcesRequest.current;
		setResourcesLoading(true);
		try {
			const api = await getApiClient();
			const result = await api.listUserResources(userId, {
				limit: DETAIL_RESOURCES_PAGE_SIZE,
				offset: (resourcesPage - 1) * DETAIL_RESOURCES_PAGE_SIZE,
			});
			if (resourcesRequest.current !== request) return;
			setData((prev) => ({
				...prev,
				resources: result.data,
				resourcesTotal: result.total,
			}));
			setResourcesError("");
		} catch (error) {
			if (resourcesRequest.current === request) {
				setResourcesError(
					detailErrorMessage("No se pudieron cargar los recursos", error),
				);
			}
		} finally {
			if (resourcesRequest.current === request) setResourcesLoading(false);
		}
	}, [userId, resourcesPage]);

	useEffect(() => {
		void loadActivity();
		return () => {
			// eslint-disable-next-line react-hooks/exhaustive-deps -- es un contador, no un nodo: invalidar la petición en curso es justo lo que se busca.
			activityRequest.current++;
		};
	}, [loadActivity]);

	useEffect(() => {
		void loadResources();
		return () => {
			// eslint-disable-next-line react-hooks/exhaustive-deps -- es un contador, no un nodo: invalidar la petición en curso es justo lo que se busca.
			resourcesRequest.current++;
		};
	}, [loadResources]);

	return (
		<ModalFrame
			open
			titleId="admin-user-detail-title"
			className="admin-dialog admin-dialog--wide"
			onClose={onClose}
		>
			<div className="admin-dialog-header">
				<h2 id="admin-user-detail-title">Ficha de usuario</h2>
				<button
					type="button"
					className="admin-dialog-close"
					onClick={onClose}
					aria-label="Cerrar"
				>
					<span className="material-symbols-outlined">close</span>
				</button>
			</div>
			<div className="admin-dialog-form">
				{user ? (
					<UserDetailContent
						user={user}
						data={data}
						activityLoading={activityLoading}
						resourcesLoading={resourcesLoading}
						activityError={activityError}
						resourcesError={resourcesError}
						onRetryActivity={() => void loadActivity()}
						onRetryResources={() => void loadResources()}
						activityPage={activityPage}
						activityPageSize={DETAIL_ACTIVITY_PAGE_SIZE}
						resourcesPage={resourcesPage}
						resourcesPageSize={DETAIL_RESOURCES_PAGE_SIZE}
						onActivityPageChange={setActivityPage}
						onResourcesPageChange={setResourcesPage}
					/>
				) : (
					<p className="admin-user-detail-empty">
						{userLoading
							? "Cargando ficha..."
							: "No se ha podido cargar la cuenta."}
					</p>
				)}
			</div>
		</ModalFrame>
	);
}

export function AdminUsersSection() {
	const [rows, setRows] = useState<UserRecord[]>([]);
	const [search, setSearch] = useState("");
	const [roleFilter, setRoleFilter] = useState("");
	const [statusFilter, setStatusFilter] = useState<UserStatusFilter>("");
	const [page, setPage] = useState(1);
	const [total, setTotal] = useState(0);
	const [loading, setLoading] = useState(true);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [actionError, setActionError] = useState("");
	const [dialogUser, setDialogUser] = useState<UserRecord | null | "create">(
		null,
	);
	const [detailUserId, setDetailUserId] = useState<string | null>(null);
	const requestGuard = useRef(createLatestRequestGuard());

	const loadUsers = useCallback(
		async (
			nextPage: number,
			nextSearch: string,
			nextRole: string,
			nextStatus: UserStatusFilter,
		) => {
			const token = requestGuard.current.begin();
			setLoading(true);
			try {
				const api = await getApiClient();
				const result = await api.listUsers({
					q: nextSearch || undefined,
					role: nextRole || undefined,
					status: userStatusQuery(nextStatus),
					limit: PAGE_SIZE,
					offset: (nextPage - 1) * PAGE_SIZE,
				});
				// Una respuesta obsoleta (otro filtro ya ha lanzado su petición) no
				// puede pedir la página correctora: esa petición nueva pasaría a ser
				// la vigente y pisaría el filtro actual.
				if (!requestGuard.current.isLatest(token)) return;
				const lastPage = lastPageFor(result.total);
				if (nextPage > lastPage) {
					// La página pedida ya no existe (por ejemplo, al bloquear la
					// única cuenta de la última página): se pide la última válida
					// conservando búsqueda y filtros.
					await loadUsers(lastPage, nextSearch, nextRole, nextStatus);
					return;
				}
				startTransition(() => {
					if (!requestGuard.current.isLatest(token)) return;
					setRows(result.data);
					setTotal(result.total);
					setPage(nextPage);
				});
			} catch {
				if (requestGuard.current.isLatest(token)) {
					setRows([]);
					setTotal(0);
				}
			} finally {
				if (requestGuard.current.isLatest(token)) setLoading(false);
			}
		},
		[],
	);

	useEffect(() => {
		void loadUsers(1, "", "", "");
	}, [loadUsers]);

	function applySearch() {
		void loadUsers(1, search.trim(), roleFilter, statusFilter);
	}
	function applyRoleFilter(role: string) {
		setRoleFilter(role);
		void loadUsers(1, search.trim(), role, statusFilter);
	}
	function applyStatusFilter(status: UserStatusFilter) {
		setStatusFilter(status);
		void loadUsers(1, search.trim(), roleFilter, status);
	}

	async function toggleActive(user: UserRecord) {
		setBusyId(user.id);
		setActionError("");
		try {
			const api = await getApiClient();
			const outcome = await runUserUpdate(api, user.id, {
				isActive: !user.isActive,
			});
			if (!outcome.ok) {
				setActionError(outcome.error);
				return;
			}
			// El estado cambia: si hay filtro por estado, la fila puede dejar de
			// corresponder, así que se recarga el listado.
			await loadUsers(page, search.trim(), roleFilter, statusFilter);
		} catch {
			setActionError("No se pudo actualizar la cuenta. Inténtalo de nuevo.");
		} finally {
			setBusyId(null);
		}
	}

	async function deleteUser(user: UserRecord) {
		if (
			!confirm(
				`¿Eliminar el usuario "${user.name || user.email}"? Esta acción no se puede deshacer.`,
			)
		)
			return;
		setBusyId(user.id);
		try {
			const api = await getApiClient();
			const result = await api.deleteUser(user.id);
			if (result.ok) {
				setRows((prev) => prev.filter((u) => u.id !== user.id));
				setTotal((prev) => prev - 1);
			}
		} finally {
			setBusyId(null);
		}
	}

	const columns: Column<UserRecord>[] = [
		{
			key: "name",
			label: "Nombre",
			render: (u) => (
				<div className="admin-author-cell">
					<div className="admin-author-avatar">
						{(u.name || u.email)
							.split(/\s+/)
							.map((w) => w[0] ?? "")
							.slice(0, 2)
							.join("")
							.toUpperCase()}
					</div>
					<div>
						<span className="admin-author-name">{u.name || u.email}</span>
						<div
							style={{
								fontSize: "0.75rem",
								color: "var(--color-on-surface-variant)",
							}}
						>
							{u.email}
						</div>
					</div>
				</div>
			),
		},
		{
			key: "role",
			label: "Rol",
			render: (u) => {
				const label =
					ROLE_OPTIONS.find((o) => o.value === u.role)?.label ?? u.role;
				const color =
					u.role === "admin"
						? "status-published"
						: u.role === "curator"
							? "status-review"
							: u.role === "editor" || u.role === "author"
								? "status-draft"
								: "";
				return (
					<span className={`status-badge ${color}`}>
						<span className="status-badge-dot" />
						{label}
					</span>
				);
			},
		},
		{
			key: "status",
			label: "Estado",
			render: (u) => (
				<span
					className={`admin-active-badge ${u.isActive ? "admin-active-badge--active" : "admin-active-badge--inactive"}`}
				>
					{u.isActive ? "Activo" : "Bloqueado"}
				</span>
			),
		},
		{
			key: "createdAt",
			label: "Registro",
			render: (u) => (
				<span className="admin-date-cell">{formatDate(u.createdAt)}</span>
			),
		},
		{
			key: "actions",
			label: "Acciones",
			headerClassName: "admin-table-th-right",
			render: (u) => (
				<div className="admin-actions-cell">
					<button
						type="button"
						className="admin-action-btn"
						onClick={() => setDetailUserId(u.id)}
						aria-label="Ver ficha"
					>
						<span className="material-symbols-outlined">visibility</span>
					</button>
					<button
						type="button"
						className="admin-action-btn admin-action-btn--primary"
						onClick={() => setDialogUser(u)}
						disabled={busyId === u.id}
						aria-label="Editar"
					>
						<span className="material-symbols-outlined">edit</span>
					</button>
					{u.role !== "admin" && (
						<>
							<button
								type="button"
								className="admin-toggle-btn"
								disabled={busyId === u.id}
								onClick={() => void toggleActive(u)}
							>
								{u.isActive ? "Bloquear" : "Desbloquear"}
							</button>
							<button
								type="button"
								className="admin-action-btn admin-action-btn--danger"
								onClick={() => void deleteUser(u)}
								disabled={busyId === u.id}
								aria-label="Eliminar"
							>
								<span className="material-symbols-outlined">delete</span>
							</button>
						</>
					)}
				</div>
			),
		},
	];

	return (
		<>
			<div className="admin-section-header">
				<h1>Gestión de Usuarios</h1>
				<p>Administración de roles y estado de usuarios de la plataforma</p>
			</div>

			<div className="admin-filter-bar">
				<div className="admin-filter-bar-inner">
					<div className="admin-filter-search">
						<span className="admin-filter-label">Buscar usuario</span>
						<div className="admin-search-wrap">
							<input
								type="search"
								className="admin-search-input"
								placeholder="Nombre o email..."
								value={search}
								onChange={(e) => setSearch(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === "Enter") {
										e.preventDefault();
										applySearch();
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
						<span className="admin-filter-label">Filtrar por rol</span>
						<div className="admin-status-pills-inner">
							{ROLE_FILTER_OPTIONS.map((f) => (
								<button
									key={f.value}
									type="button"
									className={`admin-status-pill${roleFilter === f.value ? " admin-status-pill-active" : ""}`}
									onClick={() => applyRoleFilter(f.value)}
								>
									{f.label}
								</button>
							))}
						</div>
					</div>
					<div className="admin-status-pills">
						<span className="admin-filter-label">Filtrar por estado</span>
						<div className="admin-status-pills-inner">
							{STATUS_FILTER_OPTIONS.map((f) => (
								<button
									key={f.value}
									type="button"
									className={`admin-status-pill${statusFilter === f.value ? " admin-status-pill-active" : ""}`}
									onClick={() => applyStatusFilter(f.value)}
								>
									{f.label}
								</button>
							))}
						</div>
					</div>
					<div style={{ alignSelf: "flex-end" }}>
						<button
							type="button"
							className="admin-create-submit"
							onClick={() => setDialogUser("create")}
						>
							<span
								className="material-symbols-outlined"
								style={{ fontSize: "18px" }}
							>
								person_add
							</span>
							Crear usuario
						</button>
					</div>
				</div>
			</div>

			{actionError ? (
				<AccessibleFeedback
					message={actionError}
					variant="error"
					polite={false}
				/>
			) : null}

			<AdminTable<UserRecord>
				columns={columns}
				data={rows}
				getKey={(u) => u.id}
				loading={loading}
				total={total}
				page={page}
				pageSize={PAGE_SIZE}
				onPageChange={(p) =>
					void loadUsers(p, search.trim(), roleFilter, statusFilter)
				}
				emptyMessage="No hay usuarios para los filtros actuales."
			/>

			{dialogUser && (
				<UserDialog
					user={dialogUser === "create" ? null : dialogUser}
					onClose={() => setDialogUser(null)}
					onSaved={() => void loadUsers(page, search, roleFilter, statusFilter)}
				/>
			)}

			{detailUserId && (
				<UserDetailDialog
					userId={detailUserId}
					onClose={() => setDetailUserId(null)}
				/>
			)}
		</>
	);
}
