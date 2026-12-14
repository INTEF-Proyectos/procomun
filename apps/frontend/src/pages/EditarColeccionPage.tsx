import {
	canManageCollection,
	canSetCollectionVisibility,
	collectionStatusChangeError,
	hasMinRole,
} from "@procomun/db/validation";
import {
	type Dispatch,
	type FormEvent,
	type SetStateAction,
	useEffect,
	useRef,
	useState,
} from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
	CollectionMetadataFields,
	CollectionVisibilityField,
	EDITORIAL_STATUS_BADGES,
	EDITORIAL_STATUS_LABELS,
	VISIBILITY_LABELS,
} from "../islands/collections/CollectionFormFields.tsx";
import { AccessibleFeedback } from "../islands/shared/AccessibleFeedback.tsx";
import type {
	CollectionRecord,
	CollectionResourceRecord,
	PublicKnowledgeAreaCatalog,
	Resource,
	SessionUser,
} from "../lib/api-client.ts";
import {
	type CollectionFormState,
	type CollectionMetadata,
	changedFields,
	collectionFormFromRecord,
	collectionMetadataFromRecord,
	EMPTY_COLLECTION_FORM,
	EMPTY_COLLECTION_METADATA,
	editPayload,
	mergeResourceCandidates,
	visibilityOf,
} from "../lib/collection-editor.ts";
import { getApiClient } from "../lib/get-api-client.ts";
import { labelFor } from "../lib/labels.ts";
import { url } from "../lib/paths.ts";
import * as m from "../paraglide/messages.js";
import "../styles/editar.css";
import "../styles/editar-coleccion.css";
import "../islands/admin/AdminPageIsland.css";

const RESOURCE_SEARCH_LIMIT = 8;

type BusyAction =
	| "edit"
	| "resource-load"
	| "resource-search"
	| "resource-add"
	| "resource-remove"
	| "resource-reorder"
	| null;

/** Estado de la carga de los recursos enlazados con la colección. */
export type CollectionResourcesStatus = "loading" | "ready" | "error";

/** Destino de «Volver»: la página anterior o el listado de colecciones. */
export type CollectionBackTarget = "history" | "collections";

/**
 * Índice de la entrada actual en el historial de React Router. La primera
 * entrada de la pestaña es 0.
 */
function appHistoryIndex(historyState: unknown): number {
	const index = (historyState as { idx?: unknown } | null)?.idx;
	return typeof index === "number" && index > 0 ? index : 0;
}

function sameOrigin(urlValue: string, origin: string): boolean {
	if (!urlValue) return false;
	try {
		return new URL(urlValue).origin === origin;
	} catch {
		return false;
	}
}

/**
 * Decide a dónde lleva «Volver» (#646): a la página anterior solo si la
 * pestaña tiene una entrada anterior dentro de Procomún; si no (enlace abierto
 * directamente, pestaña nueva, marcador...), al listado de colecciones.
 *
 * React Router numera sus entradas en `history.state`, pero una carga completa
 * (el enlace «Editar» del perfil es un `<a>` normal) reinicia el contador. La
 * Navigation API permite entonces mirar la URL de la entrada anterior, y el
 * referente es el último recurso en navegadores que no la implementan.
 */
export function collectionBackTarget(input: {
	origin: string;
	historyState: unknown;
	referrer: string;
	navigationIndex?: number;
	navigationEntries?: { url: string | null }[];
}): CollectionBackTarget {
	if (appHistoryIndex(input.historyState) > 0) return "history";

	const previous = input.navigationEntries?.[(input.navigationIndex ?? 0) - 1];
	if (previous) {
		return previous.url && sameOrigin(previous.url, input.origin)
			? "history"
			: "collections";
	}

	return sameOrigin(input.referrer, input.origin) ? "history" : "collections";
}

interface Feedback {
	message: string;
	variant: "neutral" | "success" | "error";
}

function statusLabel(status: string) {
	return labelFor(EDITORIAL_STATUS_LABELS, status)?.() ?? status;
}

function truncate(text: string, maxLength: number) {
	if (text.length <= maxLength) return text;
	return `${text.slice(0, maxLength)}...`;
}

function formatDate(dateValue: CollectionRecord["updatedAt"]) {
	if (!dateValue) return "";
	return new Date(dateValue).toLocaleDateString("es-ES", {
		year: "numeric",
		month: "long",
		day: "numeric",
	});
}

export interface CollectionEditorProps {
	collection: CollectionRecord;
	user: SessionUser;
	form: CollectionFormState;
	setForm: Dispatch<SetStateAction<CollectionFormState>>;
	metadata: CollectionMetadata;
	setMetadata: Dispatch<SetStateAction<CollectionMetadata>>;
	catalog: PublicKnowledgeAreaCatalog | null;
	onCatalogRetry?: () => void;
	resourcesStatus: CollectionResourcesStatus;
	onRetryResources: () => void;
	resources: CollectionResourceRecord[];
	resourceSearch: string;
	onResourceSearchChange: (value: string) => void;
	resourceResults: Resource[];
	resourceFeedback: Feedback;
	busyAction: BusyAction;
	errorMessage: string;
	successMessage: string;
	onBack: () => void;
	onSubmit: (event: FormEvent<HTMLFormElement>) => void;
	onSearchResources: () => void;
	onAddResource: (resourceId: string) => void;
	onRemoveResource: (resourceId: string) => void;
	onReorder: (resourceId: string, direction: "up" | "down") => void;
}

/**
 * Secciones de la edición de una colección (#646), como «Editar recurso»:
 * datos, clasificación y recursos en la columna principal; acciones y
 * publicación en la lateral. Se separa del contenedor que carga los datos para
 * poder probarla sin navegador.
 */
export function CollectionEditView({
	collection,
	user,
	form,
	setForm,
	metadata,
	setMetadata,
	catalog,
	onCatalogRetry,
	resourcesStatus,
	onRetryResources,
	resources,
	resourceSearch,
	onResourceSearchChange,
	resourceResults,
	resourceFeedback,
	busyAction,
	errorMessage,
	successMessage,
	onBack,
	onSubmit,
	onSearchResources,
	onAddResource,
	onRemoveResource,
	onReorder,
}: CollectionEditorProps) {
	const canCurate = hasMinRole(user.role, "curator");
	const canChangeVisibility = canSetCollectionVisibility(user);
	const isPublic = visibilityOf(collection) === "public";
	const canRequestReview =
		!canCurate &&
		collection.editorialStatus !== "review" &&
		!collectionStatusChangeError(
			user,
			collection.editorialStatus,
			"review",
			visibilityOf(collection),
		);
	const busySaving = busyAction === "edit";
	const statusBadge = EDITORIAL_STATUS_BADGES[collection.editorialStatus] ?? "";
	const updated = formatDate(collection.updatedAt);

	return (
		<div id="collection-edit-page" className="edit-page">
			<button type="button" className="collection-edit-back" onClick={onBack}>
				<span className="material-symbols-outlined" aria-hidden="true">
					arrow_back
				</span>
				Volver
			</button>

			<div className="edit-header">
				<div className="edit-header-top">
					<h1 className="collection-edit-heading">{m.collection_edit()}</h1>
					<span className={`edit-badge ${statusBadge}`.trim()}>
						{statusLabel(collection.editorialStatus)}
					</span>
					<span className="edit-badge collection-edit-visibility">
						{VISIBILITY_LABELS[visibilityOf(collection)]()}
					</span>
					{updated && (
						<span className="edit-date">
							<span className="material-symbols-outlined" aria-hidden="true">
								calendar_today
							</span>
							{updated}
						</span>
					)}
				</div>
				{isPublic && collection.editorialStatus === "published" && (
					<a
						href={url(`colecciones?slug=${collection.slug}`)}
						className="edit-view-link"
					>
						<span className="material-symbols-outlined" aria-hidden="true">
							visibility
						</span>
						Ver ficha pública
					</a>
				)}
			</div>

			{errorMessage && (
				<div className="edit-msg edit-msg-error" role="alert">
					{errorMessage}
				</div>
			)}
			{successMessage && (
				<div className="edit-msg edit-msg-success" role="status">
					{successMessage}
				</div>
			)}

			<form className="edit-grid" onSubmit={onSubmit} noValidate>
				<div className="edit-main">
					<section
						className="edit-section"
						aria-labelledby="collection-basics-title"
					>
						<h2 id="collection-basics-title" className="edit-section-title">
							Datos de la colección
						</h2>
						<div className="edit-field edit-field-title">
							<label htmlFor="collection-edit-title">
								{m.collection_title()}
							</label>
							<input
								id="collection-edit-title"
								type="text"
								value={form.title}
								required
								onChange={(event) => {
									const value = event.currentTarget.value;
									setForm((current) => ({ ...current, title: value }));
								}}
							/>
						</div>
						<div className="edit-field">
							<label htmlFor="collection-edit-cover">
								{m.collection_cover_url()}
							</label>
							<input
								id="collection-edit-cover"
								type="url"
								placeholder="https://..."
								value={form.coverImageUrl}
								onChange={(event) => {
									const value = event.currentTarget.value;
									setForm((current) => ({
										...current,
										coverImageUrl: value,
									}));
								}}
							/>
							{form.coverImageUrl && (
								<img
									className="collection-edit-cover-preview"
									src={form.coverImageUrl}
									alt=""
								/>
							)}
						</div>
						<div className="edit-field">
							<label htmlFor="collection-edit-description">
								{m.collection_description()}
							</label>
							<textarea
								id="collection-edit-description"
								rows={6}
								value={form.description}
								required
								onChange={(event) => {
									const value = event.currentTarget.value;
									setForm((current) => ({
										...current,
										description: value,
									}));
								}}
							/>
						</div>
					</section>

					<section
						className="edit-section"
						aria-labelledby="collection-classification-title"
					>
						<h2
							id="collection-classification-title"
							className="edit-section-title"
						>
							Clasificación
						</h2>
						<CollectionMetadataFields
							idPrefix="collection-edit"
							legend="Metadatos"
							metadata={metadata}
							setMetadata={setMetadata}
							catalog={catalog}
							resourceAreas={collection.knowledgeAreas}
							onCatalogRetry={onCatalogRetry}
						/>
					</section>

					<section
						className="edit-section"
						aria-labelledby="collection-resources-title"
					>
						<h2 id="collection-resources-title" className="edit-section-title">
							{m.collection_resources()}
						</h2>
						<p className="collection-resource-section-copy">
							{m.collection_resources_hint()}
						</p>

						<label
							className="admin-form-check"
							htmlFor="collection-edit-ordered"
						>
							<input
								id="collection-edit-ordered"
								type="checkbox"
								checked={form.isOrdered}
								onChange={(event) => {
									const checked = event.currentTarget.checked;
									setForm((current) => ({ ...current, isOrdered: checked }));
								}}
							/>
							{m.collection_ordered()}
						</label>

						<div className="admin-toolbar collection-resource-toolbar">
							<label className="admin-toolbar-field collection-resource-search">
								<span className="admin-toolbar-label">
									{m.nav_search_label()}
								</span>
								<input
									type="search"
									placeholder={m.collection_resource_search_placeholder()}
									value={resourceSearch}
									onChange={(event) =>
										onResourceSearchChange(event.currentTarget.value)
									}
									onKeyDown={(event) => {
										if (event.key === "Enter") {
											event.preventDefault();
											onSearchResources();
										}
									}}
								/>
							</label>
							<button
								type="button"
								className="admin-btn"
								onClick={onSearchResources}
								disabled={busyAction === "resource-search"}
							>
								{m.common_search()}
							</button>
						</div>

						<div className="admin-table-wrap collection-resource-table-wrap">
							<div className="admin-table-overflow">
								<table className="admin-table">
									<caption className="sr-only">
										{m.collection_resources()}
									</caption>
									<thead>
										<tr>
											<th scope="col">{m.collection_position()}</th>
											<th scope="col">{m.collection_title()}</th>
											<th scope="col">{m.my_resources_status_legend()}</th>
											<th scope="col">{m.admin_reports_col_actions()}</th>
										</tr>
									</thead>
									<tbody>
										{resourcesStatus === "loading" ? (
											<tr className="admin-empty-row">
												<td colSpan={4}>{m.common_loading()}</td>
											</tr>
										) : resourcesStatus === "error" ? (
											<tr className="admin-empty-row">
												<td colSpan={4}>
													<p className="catalog-multiselect-error" role="alert">
														{m.collection_resources_load_error()}{" "}
														<button
															type="button"
															onClick={onRetryResources}
															disabled={busyAction === "resource-load"}
														>
															{m.common_retry()}
														</button>
													</p>
												</td>
											</tr>
										) : resources.length === 0 ? (
											<tr className="admin-empty-row">
												<td colSpan={4}>{m.collection_resources_empty()}</td>
											</tr>
										) : (
											resources.map((item, index) => (
												<tr key={item.resourceId}>
													<td>{index + 1}</td>
													<td>
														<strong>{item.title}</strong>
														<div>{truncate(item.description ?? "", 72)}</div>
													</td>
													<td>{statusLabel(item.editorialStatus)}</td>
													<td className="admin-actions-cell">
														<button
															type="button"
															className="admin-btn admin-btn--sm"
															disabled={
																index === 0 || busyAction === "resource-reorder"
															}
															onClick={() => onReorder(item.resourceId, "up")}
														>
															{m.collection_move_up()}
														</button>
														<button
															type="button"
															className="admin-btn admin-btn--sm"
															disabled={
																index === resources.length - 1 ||
																busyAction === "resource-reorder"
															}
															onClick={() => onReorder(item.resourceId, "down")}
														>
															{m.collection_move_down()}
														</button>
														<button
															type="button"
															className="admin-btn admin-btn--sm admin-btn--danger"
															disabled={busyAction === "resource-remove"}
															onClick={() => onRemoveResource(item.resourceId)}
														>
															{m.catalog_multiselect_remove_button()}
														</button>
													</td>
												</tr>
											))
										)}
									</tbody>
								</table>
							</div>
						</div>

						<div className="admin-table-wrap">
							<div className="admin-table-overflow">
								<table className="admin-table">
									<caption className="sr-only">
										{m.collection_search_resources()}
									</caption>
									<thead>
										<tr>
											<th scope="col">{m.collection_result()}</th>
											<th scope="col">{m.catalog_resource_type()}</th>
											<th scope="col">{m.admin_reports_col_actions()}</th>
										</tr>
									</thead>
									<tbody>
										{resourceResults.length === 0 ? (
											<tr className="admin-empty-row">
												<td colSpan={3}>{m.collection_search_resources()}</td>
											</tr>
										) : (
											resourceResults.map((item) => (
												<tr key={item.id}>
													<td>
														<strong>{item.title}</strong>
														<div>{truncate(item.description ?? "", 72)}</div>
													</td>
													<td>{item.resourceType}</td>
													<td className="admin-actions-cell">
														<button
															type="button"
															className="admin-btn admin-btn--sm admin-btn--primary"
															disabled={busyAction === "resource-add"}
															onClick={() => onAddResource(item.id)}
														>
															{m.collection_add_resource()}
														</button>
													</td>
												</tr>
											))
										)}
									</tbody>
								</table>
							</div>
						</div>

						<AccessibleFeedback
							message={resourceFeedback.message}
							variant={resourceFeedback.variant}
						/>
					</section>
				</div>

				<aside className="edit-sidebar">
					<div className="edit-sidebar-card">
						<h2 className="edit-sidebar-title">
							{m.admin_reports_col_actions()}
						</h2>
						<button
							type="submit"
							className="edit-save-btn"
							disabled={busySaving}
						>
							<span className="material-symbols-outlined" aria-hidden="true">
								save
							</span>
							{busySaving ? m.profile_saving() : m.common_save()}
						</button>
						{canRequestReview && (
							<button
								type="submit"
								value="review"
								className="edit-wf-btn edit-wf-btn-outline"
								disabled={busySaving}
							>
								{m.resource_submit_review()}
							</button>
						)}
					</div>

					<div className="edit-sidebar-card">
						<h2 className="edit-sidebar-title">Publicación</h2>
						{canCurate && (
							<div className="edit-field">
								<label htmlFor="collection-edit-status">
									{m.my_resources_status_legend()}
								</label>
								<select
									id="collection-edit-status"
									value={form.editorialStatus}
									onChange={(event) => {
										const value = event.currentTarget.value;
										setForm((current) => ({
											...current,
											editorialStatus: value,
										}));
									}}
								>
									{Object.entries(EDITORIAL_STATUS_LABELS).map(
										([value, label]) => (
											<option key={value} value={value}>
												{label()}
											</option>
										),
									)}
								</select>
							</div>
						)}
						<CollectionVisibilityField
							idPrefix="collection-edit"
							value={form.visibility}
							canChange={canChangeVisibility}
							onChange={(visibility) =>
								setForm((current) => ({ ...current, visibility }))
							}
						/>
					</div>
				</aside>
			</form>
		</div>
	);
}

/**
 * Página propia de edición de colecciones (#646). Sustituye al modal del CRUD:
 * carga la colección y la sesión, comprueba permisos y delega el formulario en
 * `CollectionEditView`.
 */
export default function EditarColeccionPage() {
	const [searchParams] = useSearchParams();
	const navigate = useNavigate();
	const collectionId = searchParams.get("id");

	const [state, setState] = useState<"loading" | "auth" | "notfound" | "ready">(
		"loading",
	);
	const [collection, setCollection] = useState<CollectionRecord | null>(null);
	const [user, setUser] = useState<SessionUser | null>(null);
	const [form, setForm] = useState<CollectionFormState>(EMPTY_COLLECTION_FORM);
	const [metadata, setMetadata] = useState<CollectionMetadata>(
		EMPTY_COLLECTION_METADATA,
	);
	const [catalog, setCatalog] = useState<PublicKnowledgeAreaCatalog | null>(
		null,
	);
	const [catalogFailed, setCatalogFailed] = useState(false);
	const [resources, setResources] = useState<CollectionResourceRecord[]>([]);
	const [resourcesStatus, setResourcesStatus] =
		useState<CollectionResourcesStatus>("loading");
	const [resourceSearch, setResourceSearch] = useState("");
	const [resourceResults, setResourceResults] = useState<Resource[]>([]);
	const [resourceFeedback, setResourceFeedback] = useState<Feedback>({
		message: "",
		variant: "neutral",
	});
	const [busyAction, setBusyAction] = useState<BusyAction>(null);
	const [errorMessage, setErrorMessage] = useState("");
	const [successMessage, setSuccessMessage] = useState("");
	// Lo que se cargó al abrir la edición: el PATCH lleva solo las diferencias.
	const loadedPayload = useRef<ReturnType<typeof editPayload> | null>(null);

	const loadCatalog = () => {
		void getApiClient()
			.then((api) => api.getKnowledgeAreaCatalog())
			.then((loaded) => {
				setCatalog(loaded);
				setCatalogFailed(false);
			})
			.catch(() => setCatalogFailed(true));
	};

	useEffect(() => {
		if (!collectionId) {
			setState("notfound");
			return;
		}
		const id = collectionId;
		let cancelled = false;

		void (async () => {
			try {
				const api = await getApiClient();
				const [session, loaded] = await Promise.all([
					api.getSession().catch(() => null),
					api.getCollectionById(id).catch(() => null),
				]);
				if (cancelled) return;
				if (!session?.user) {
					setState("auth");
					return;
				}
				if (!loaded || !canManageCollection(session.user, loaded)) {
					setState("notfound");
					return;
				}

				const loadedForm = collectionFormFromRecord(loaded);
				const loadedMetadata = collectionMetadataFromRecord(loaded);
				setUser(session.user);
				setCollection(loaded);
				setForm(loadedForm);
				setMetadata(loadedMetadata);
				loadedPayload.current = editPayload(
					loadedForm,
					loadedMetadata,
					canSetCollectionVisibility(session.user),
				);
				setState("ready");

				await Promise.all([
					api
						.listCollectionResources(loaded.id)
						.then((items) => {
							if (cancelled) return;
							setResources(items);
							setResourcesStatus("ready");
						})
						// #646: un fallo se avisa con reintento; no es una colección vacía.
						.catch(() => {
							if (!cancelled) setResourcesStatus("error");
						}),
					api
						.getKnowledgeAreaCatalog()
						.then((value) => {
							if (!cancelled) {
								setCatalog(value);
								setCatalogFailed(false);
							}
						})
						.catch(() => {
							if (!cancelled) setCatalogFailed(true);
						}),
				]);
			} catch {
				if (!cancelled) setState("notfound");
			}
		})();

		return () => {
			cancelled = true;
		};
	}, [collectionId]);

	async function searchResources(query: string, linked = resources) {
		if (!collection) return;
		setBusyAction("resource-search");
		setResourceFeedback({ message: "", variant: "neutral" });
		try {
			const api = await getApiClient();
			const options = {
				q: query || undefined,
				limit: RESOURCE_SEARCH_LIMIT,
				offset: 0,
			};
			// Si falla una de las dos búsquedas, valen los resultados de la otra.
			const settled = await Promise.allSettled([
				api.listAdminResources(options),
				...(hasMinRole(user?.role, "curator")
					? []
					: [api.listResources(options)]),
			]);
			const lists = settled.flatMap((result) =>
				result.status === "fulfilled" ? [result.value.data] : [],
			);
			if (lists.length === 0) throw new Error(m.catalog_error());
			setResourceResults(
				mergeResourceCandidates(
					lists,
					new Set([collection.id, ...linked.map((item) => item.resourceId)]),
				),
			);
		} catch {
			setResourceResults([]);
			setResourceFeedback({
				message: m.catalog_error(),
				variant: "error",
			});
		} finally {
			setBusyAction(null);
		}
	}

	async function reloadResources() {
		if (!collection) return [];
		const api = await getApiClient();
		try {
			const items = await api.listCollectionResources(collection.id);
			setResources(items);
			setResourcesStatus("ready");
			return items;
		} catch {
			// La lista se queda como estaba y la sección ofrece reintentar.
			setResourcesStatus("error");
			return resources;
		}
	}

	async function retryResources() {
		if (!collection) return;
		setBusyAction("resource-load");
		setResourcesStatus("loading");
		try {
			await reloadResources();
		} finally {
			setBusyAction(null);
		}
	}

	async function handleAddResource(resourceId: string) {
		if (!collection) return;
		setBusyAction("resource-add");
		setResourceFeedback({ message: "", variant: "neutral" });
		try {
			const api = await getApiClient();
			await api.addResourceToCollection(collection.id, resourceId);
			const linked = await reloadResources();
			await searchResources(resourceSearch.trim(), linked);
			setResourceFeedback({
				message: m.collection_resource_added(),
				variant: "success",
			});
		} catch {
			setResourceFeedback({
				message: m.collection_add_error(),
				variant: "error",
			});
		} finally {
			setBusyAction(null);
		}
	}

	async function handleRemoveResource(resourceId: string) {
		if (!collection) return;
		setBusyAction("resource-remove");
		setResourceFeedback({ message: "", variant: "neutral" });
		try {
			const api = await getApiClient();
			await api.removeResourceFromCollection(collection.id, resourceId);
			const linked = await reloadResources();
			await searchResources(resourceSearch.trim(), linked);
			setResourceFeedback({
				message: m.collection_resource_removed(),
				variant: "success",
			});
		} catch {
			setResourceFeedback({
				message: m.collection_remove_error(),
				variant: "error",
			});
		} finally {
			setBusyAction(null);
		}
	}

	async function handleReorder(resourceId: string, direction: "up" | "down") {
		if (!collection) return;
		setBusyAction("resource-reorder");
		setResourceFeedback({ message: "", variant: "neutral" });
		try {
			const api = await getApiClient();
			const result = await api.reorderCollectionResource(
				collection.id,
				resourceId,
				direction,
			);
			if (!result.ok) {
				setResourceFeedback({
					message: result.error ?? m.collection_reorder_error(),
					variant: "error",
				});
				return;
			}
			await reloadResources();
		} catch {
			setResourceFeedback({
				message: m.collection_reorder_error(),
				variant: "error",
			});
		} finally {
			setBusyAction(null);
		}
	}

	async function handleSubmit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!collection || !user) return;
		const submitter = (event.nativeEvent as SubmitEvent).submitter;
		const requestedStatus = hasMinRole(user.role, "curator")
			? form.editorialStatus
			: submitter?.getAttribute("value") === "review"
				? "review"
				: undefined;
		const statusError = collectionStatusChangeError(
			user,
			collection.editorialStatus,
			requestedStatus,
			visibilityOf(collection),
		);
		if (statusError) {
			setErrorMessage(statusError);
			return;
		}

		setBusyAction("edit");
		setErrorMessage("");
		setSuccessMessage("");

		try {
			const payload = editPayload(
				{
					...form,
					editorialStatus: requestedStatus ?? collection.editorialStatus,
				},
				metadata,
				canSetCollectionVisibility(user),
			);
			// #623: solo se envía lo que ha cambiado, para no pisar lo que otra
			// pestaña haya guardado mientras tanto.
			const changes = changedFields(loadedPayload.current ?? {}, payload);
			if (Object.keys(changes).length === 0) {
				setSuccessMessage("No hay cambios que guardar.");
				return;
			}
			const api = await getApiClient();
			const result = await api.updateCollection(collection.id, changes);
			if (!result.ok) {
				setErrorMessage(result.error ?? m.profile_save_error());
				return;
			}
			loadedPayload.current = payload;
			setForm((current) => ({
				...current,
				editorialStatus: payload.editorialStatus,
			}));
			setCollection((current) =>
				current
					? {
							...current,
							title: payload.title,
							description: payload.description,
							coverImageUrl: payload.coverImageUrl,
							editorialStatus: payload.editorialStatus,
							visibility: canSetCollectionVisibility(user)
								? payload.visibility
								: current.visibility,
							isOrdered: payload.isOrdered ? 1 : 0,
							language: payload.language,
						}
					: current,
			);
			setSuccessMessage("Cambios guardados correctamente");
		} catch {
			setErrorMessage(m.auth_connection_error());
		} finally {
			setBusyAction(null);
		}
	}

	if (state === "loading") {
		return (
			<div className="edit-page">
				<div className="edit-loading">Cargando colección...</div>
			</div>
		);
	}

	if (state === "auth") {
		return (
			<div className="edit-page">
				<div className="edit-auth">
					<span className="material-symbols-outlined" aria-hidden="true">
						lock
					</span>
					<p>
						Necesitas <a href={url("login")}>iniciar sesión</a> para editar
						colecciones.
					</p>
				</div>
			</div>
		);
	}

	if (state === "notfound" || !collection || !user) {
		return (
			<div className="edit-page">
				<div className="edit-auth">
					<span className="material-symbols-outlined" aria-hidden="true">
						search_off
					</span>
					<p>
						Colección no encontrada o sin permiso para editarla.{" "}
						<a href={url("colecciones")}>Volver a colecciones</a>
					</p>
				</div>
			</div>
		);
	}

	return (
		<CollectionEditView
			collection={collection}
			user={user}
			form={form}
			setForm={setForm}
			metadata={metadata}
			setMetadata={setMetadata}
			catalog={catalog}
			onCatalogRetry={catalogFailed && !catalog ? loadCatalog : undefined}
			resourcesStatus={resourcesStatus}
			onRetryResources={() => void retryResources()}
			resources={resources}
			resourceSearch={resourceSearch}
			onResourceSearchChange={setResourceSearch}
			resourceResults={resourceResults}
			resourceFeedback={resourceFeedback}
			busyAction={busyAction}
			errorMessage={errorMessage}
			successMessage={successMessage}
			onBack={() => {
				// #646: sin página anterior de la aplicación, «Volver» lleva al
				// listado de colecciones en vez de salir de Procomún.
				const navigation = (
					window as Window & {
						navigation?: {
							currentEntry?: { index: number };
							entries?: () => { url: string | null }[];
						};
					}
				).navigation;
				const target = collectionBackTarget({
					origin: window.location.origin,
					historyState: window.history.state,
					referrer: document.referrer,
					navigationIndex: navigation?.currentEntry?.index,
					navigationEntries: navigation?.entries?.(),
				});
				if (target === "history") {
					navigate(-1);
					return;
				}
				navigate(url("colecciones"), { replace: true });
			}}
			onSubmit={handleSubmit}
			onSearchResources={() => void searchResources(resourceSearch.trim())}
			onAddResource={(resourceId) => void handleAddResource(resourceId)}
			onRemoveResource={(resourceId) => void handleRemoveResource(resourceId)}
			onReorder={(resourceId, direction) =>
				void handleReorder(resourceId, direction)
			}
		/>
	);
}
