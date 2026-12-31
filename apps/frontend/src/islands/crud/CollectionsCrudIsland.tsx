import {
	canManageCollection,
	canSetCollectionVisibility,
	collectionDeleteError,
	hasMinRole,
} from "@procomun/db/validation";
import {
	type FormEvent,
	startTransition,
	useCallback,
	useEffect,
	useState,
} from "react";
import type {
	CollectionRecord,
	PublicKnowledgeAreaCatalog,
} from "../../lib/api-client.ts";
import {
	collectionEditPath,
	createErrorMessage,
	EMPTY_COLLECTION_FORM,
	EMPTY_COLLECTION_METADATA,
	metadataPayload,
	visibilityOf,
} from "../../lib/collection-editor.ts";
import { getApiClient } from "../../lib/get-api-client.ts";
import { labelFor } from "../../lib/labels.ts";
import * as m from "../../paraglide/messages.js";
import {
	CollectionMetadataFields,
	CollectionVisibilityField,
	EDITORIAL_STATUS_BADGES,
	EDITORIAL_STATUS_LABELS,
	VISIBILITY_LABELS,
} from "../collections/CollectionFormFields.tsx";
import { AccessibleFeedback } from "../shared/AccessibleFeedback.tsx";
import { ConfirmDialog } from "../shared/ConfirmDialog.tsx";
import { type CrudColumn, CrudTable } from "./CrudTable.tsx";
import "../admin/AdminPageIsland.css";

const PAGE_SIZE = 20;

function statusLabel(status: string) {
	return labelFor(EDITORIAL_STATUS_LABELS, status)?.() ?? status;
}

function statusBadgeClass(status: string) {
	return EDITORIAL_STATUS_BADGES[status] ?? "";
}

function formatDate(dateValue: CollectionRecord["updatedAt"]) {
	if (!dateValue) return "-";
	return new Date(dateValue).toLocaleDateString("es-ES");
}

function coverPreview(url: string | null | undefined) {
	if (!url) return m.collection_no_cover();
	return m.collection_has_cover();
}

type CollectionViewer = { id: string; role?: string };

export interface CollectionColumnHandlers {
	user?: CollectionViewer;
	editHref: (row: CollectionRecord) => string;
	onDelete: (row: CollectionRecord) => void;
}

/** Columnas densas del listado admin de colecciones (#304). */
export function buildCollectionColumns(
	handlers: CollectionColumnHandlers,
): CrudColumn<CollectionRecord>[] {
	return [
		{
			id: "title",
			header: m.collection_title(),
			cell: (row) => (
				<div className="admin-collection-cell">
					<div className="admin-collection-title">{row.title}</div>
					<div className="admin-collection-meta">
						{row.curatorName ?? m.collection_no_curator()}
					</div>
				</div>
			),
		},
		{
			id: "status",
			header: m.my_resources_status_legend(),
			cell: (row) => (
				<span
					className={`admin-badge ${statusBadgeClass(row.editorialStatus)}`.trim()}
				>
					{statusLabel(row.editorialStatus)}
				</span>
			),
		},
		{
			id: "visibility",
			header: m.collection_visibility(),
			cell: (row) => (
				<span className="admin-badge">
					{VISIBILITY_LABELS[visibilityOf(row)]()}
				</span>
			),
		},
		{
			id: "description",
			header: m.collection_description(),
			className: "admin-collection-cell--clamp",
			cell: (row) => {
				const text = (row.description ?? "").trim();
				if (!text) return <span className="admin-collection-meta">-</span>;
				return (
					<span className="admin-collection-ellipsis" title={text}>
						{text}
					</span>
				);
			},
		},
		{
			id: "cover",
			header: m.collection_cover(),
			className: "admin-collection-cell--clamp",
			cell: (row) => {
				const url = row.coverImageUrl?.trim() || "";
				const label = coverPreview(url || null);
				return (
					<span
						className="admin-collection-cover admin-collection-meta"
						title={url || undefined}
					>
						{label}
					</span>
				);
			},
		},
		{
			id: "resources",
			header: m.author_resources_title(),
			cell: (row) => (
				<span className="admin-collection-meta">
					{String(row.resourceCount ?? 0)}
				</span>
			),
		},
		{
			id: "updatedAt",
			header: m.collection_updated(),
			cell: (row) => (
				<span className="admin-collection-meta">
					{formatDate(row.updatedAt)}
				</span>
			),
		},
		{
			id: "actions",
			header: m.admin_reports_col_actions(),
			className: "admin-actions-cell",
			cell: (row) =>
				(!handlers.user || canManageCollection(handlers.user, row)) && (
					<div className="admin-actions-cell">
						<a
							className="admin-action-btn admin-action-btn--edit"
							href={handlers.editHref(row)}
						>
							<span className="material-symbols-outlined" aria-hidden="true">
								edit
							</span>
							<span className="sr-only">
								{m.profile_edit_resource({ title: row.title })}
							</span>
						</a>
						{/* #613: quien no es curator borra solo sus privadas. */}
						{(!handlers.user ||
							!collectionDeleteError(handlers.user, {
								visibility: visibilityOf(row),
							})) && (
							<button
								type="button"
								className="admin-action-btn admin-action-btn--delete"
								onClick={() => handlers.onDelete(row)}
								aria-label={`Eliminar ${row.title}`}
							>
								<span className="material-symbols-outlined" aria-hidden="true">
									delete
								</span>
							</button>
						)}
					</div>
				),
		},
	];
}

export function CollectionsCrudIsland({
	user,
}: {
	user?: CollectionViewer;
} = {}) {
	const canCurate = !user || hasMinRole(user.role, "curator");
	// #613: solo el equipo editorial pone la visibilidad.
	const canChangeVisibility = !user || canSetCollectionVisibility(user);
	const [rows, setRows] = useState<CollectionRecord[]>([]);
	const [search, setSearch] = useState("");
	const [appliedSearch, setAppliedSearch] = useState("");
	const [offset, setOffset] = useState(0);
	const [total, setTotal] = useState(0);
	const [statusMessage, setStatusMessage] = useState<string>(m.common_loading);
	const [createForm, setCreateForm] = useState(EMPTY_COLLECTION_FORM);
	const [createFeedback, setCreateFeedback] = useState<{
		message: string;
		variant: "neutral" | "success" | "error";
	}>({
		message: "",
		variant: "neutral",
	});
	const [createMetadata, setCreateMetadata] = useState(
		EMPTY_COLLECTION_METADATA,
	);
	const [catalog, setCatalog] = useState<PublicKnowledgeAreaCatalog | null>(
		null,
	);
	const [catalogFailed, setCatalogFailed] = useState(false);
	// Cambia tras cada alta: los buscadores del formulario vuelven a montarse
	// y no arrastran el texto ni los avisos de la colección anterior.
	const [createFormKey, setCreateFormKey] = useState(0);

	const [deleteTarget, setDeleteTarget] = useState<CollectionRecord | null>(
		null,
	);
	const [busyAction, setBusyAction] = useState<"create" | "delete" | null>(
		null,
	);

	const loadCollections = useCallback(
		async (nextOffset: number, nextSearch: string) => {
			setStatusMessage(m.common_loading());

			try {
				const api = await getApiClient();
				const result = await api.listCollections({
					q: nextSearch || undefined,
					limit: PAGE_SIZE,
					offset: nextOffset,
				});

				if (!Array.isArray(result.data))
					throw new Error(m.collection_load_error());

				startTransition(() => {
					setRows(result.data);
					setOffset(result.offset);
					setTotal(result.total);
					setStatusMessage(m.collection_count({ count: String(result.total) }));
				});
			} catch {
				setRows([]);
				setTotal(0);
				setStatusMessage(m.collection_load_error());
			}
		},
		[],
	);

	// El aviso sigue a la vista mientras se reintenta y solo se quita al
	// cargar: así el botón no desaparece bajo el foco.
	const loadCatalog = useCallback(() => {
		void getApiClient()
			.then((api) => api.getKnowledgeAreaCatalog())
			.then((loaded) => {
				setCatalog(loaded);
				setCatalogFailed(false);
			})
			.catch(() => setCatalogFailed(true));
	}, []);

	useEffect(() => {
		void loadCollections(0, "");
		loadCatalog();
	}, [loadCollections, loadCatalog]);

	const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
	const currentPage = Math.floor(offset / PAGE_SIZE) + 1;

	const columns = buildCollectionColumns({
		user,
		editHref: (row) => collectionEditPath(row.id),
		onDelete: (row) => {
			setDeleteTarget(row);
		},
	});

	async function applyFilters() {
		const nextSearch = search.trim();
		setAppliedSearch(nextSearch);
		setOffset(0);
		await loadCollections(0, nextSearch);
	}

	async function handleCreate(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setBusyAction("create");
		setCreateFeedback({ message: "", variant: "neutral" });

		try {
			const api = await getApiClient();
			await api.createCollection({
				title: createForm.title,
				description: createForm.description,
				coverImageUrl: createForm.coverImageUrl || null,
				// #613: la API ignora la de quien no es curator; no se manda.
				...(canChangeVisibility && { visibility: createForm.visibility }),
				isOrdered: createForm.isOrdered,
				...metadataPayload(createMetadata),
			});
			setCreateForm(EMPTY_COLLECTION_FORM);
			setCreateMetadata(EMPTY_COLLECTION_METADATA);
			setCreateFormKey((key) => key + 1);
			setCreateFeedback({ message: "Colección creada.", variant: "success" });
			await loadCollections(0, appliedSearch);
		} catch (error) {
			setCreateFeedback({
				message: createErrorMessage(error),
				variant: "error",
			});
		} finally {
			setBusyAction(null);
		}
	}

	async function handleDelete() {
		if (!deleteTarget) return;
		setBusyAction("delete");

		try {
			const api = await getApiClient();
			await api.deleteCollection(deleteTarget.id);
			const nextOffset =
				rows.length === 1 && offset > 0
					? Math.max(0, offset - PAGE_SIZE)
					: offset;
			setDeleteTarget(null);
			await loadCollections(nextOffset, appliedSearch);
		} catch {
			setStatusMessage("No se pudo eliminar la colección.");
		} finally {
			setBusyAction(null);
		}
	}

	return (
		<>
			{/* #613: cualquier usuario crea colecciones. */}
			<section className="admin-inline-form">
				<h3>Nueva colección</h3>
				<form onSubmit={handleCreate}>
					<div className="admin-form-row">
						<div className="admin-form-field">
							<label htmlFor="collection-create-title">
								{m.collection_title()}
							</label>
							<input
								id="collection-create-title"
								value={createForm.title}
								onChange={(event) => {
									const value = event.currentTarget.value;
									setCreateForm((current) => ({ ...current, title: value }));
								}}
								required
							/>
						</div>
						<div className="admin-form-field">
							<label htmlFor="collection-create-cover">
								{m.collection_cover_url()}
							</label>
							<input
								id="collection-create-cover"
								type="url"
								placeholder="https://..."
								value={createForm.coverImageUrl}
								onChange={(event) => {
									const value = event.currentTarget.value;
									setCreateForm((current) => ({
										...current,
										coverImageUrl: value,
									}));
								}}
							/>
						</div>
					</div>
					<div className="admin-form-row admin-form-row--full">
						<div className="admin-form-field">
							<label htmlFor="collection-create-description">
								{m.collection_description()}
							</label>
							<textarea
								id="collection-create-description"
								rows={4}
								value={createForm.description}
								onChange={(event) => {
									const value = event.currentTarget.value;
									setCreateForm((current) => ({
										...current,
										description: value,
									}));
								}}
								required
							/>
						</div>
					</div>
					<div className="admin-form-row admin-form-row--full">
						<label
							className="admin-form-check"
							htmlFor="collection-create-ordered"
						>
							<input
								id="collection-create-ordered"
								type="checkbox"
								checked={createForm.isOrdered}
								onChange={(event) => {
									const checked = event.currentTarget.checked;
									setCreateForm((current) => ({
										...current,
										isOrdered: checked,
									}));
								}}
							/>
							{m.collection_ordered()}
						</label>
					</div>
					<CollectionVisibilityField
						idPrefix="collection-create"
						value={createForm.visibility}
						canChange={canChangeVisibility}
						onChange={(visibility) =>
							setCreateForm((current) => ({ ...current, visibility }))
						}
					/>
					<CollectionMetadataFields
						key={createFormKey}
						idPrefix="collection-create"
						metadata={createMetadata}
						setMetadata={setCreateMetadata}
						catalog={catalog}
						onCatalogRetry={catalogFailed && !catalog ? loadCatalog : undefined}
					/>
					<div className="admin-form-actions">
						<button
							type="submit"
							className="admin-form-btn admin-form-btn--primary"
							disabled={busyAction === "create"}
						>
							{busyAction === "create" ? "Creando..." : "Crear colección"}
						</button>
					</div>
				</form>
				<AccessibleFeedback
					id="collections-create-feedback"
					message={createFeedback.message}
					variant={createFeedback.variant}
				/>
			</section>

			<section className="admin-toolbar">
				<label className="admin-toolbar-field">
					<span className="admin-toolbar-label">{m.common_search()}</span>
					<input
						type="search"
						placeholder={m.collection_search_hint()}
						value={search}
						onChange={(event) => setSearch(event.currentTarget.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter") {
								event.preventDefault();
								void applyFilters();
							}
						}}
					/>
				</label>
				<button
					type="button"
					className="admin-btn"
					onClick={() => void applyFilters()}
				>
					{m.collection_apply()}
				</button>
			</section>

			<div className="admin-list-status" aria-live="polite">
				{statusMessage}
			</div>

			<CrudTable
				columns={columns}
				rows={rows}
				getRowKey={(row) => row.id}
				emptyMessage={
					// Sin búsqueda, el propietario aún no tiene colecciones (revisión de #624).
					canCurate || appliedSearch
						? m.collection_empty()
						: m.collection_mine_empty()
				}
			/>

			{total > PAGE_SIZE && (
				<div className="admin-pager">
					<button
						type="button"
						onClick={() =>
							void loadCollections(
								Math.max(0, offset - PAGE_SIZE),
								appliedSearch,
							)
						}
						disabled={offset === 0}
					>
						{m.common_previous()}
					</button>
					<span className="admin-pager-label">
						{m.collection_page({
							page: String(currentPage),
							total: String(totalPages),
						})}
					</span>
					<button
						type="button"
						onClick={() =>
							void loadCollections(offset + PAGE_SIZE, appliedSearch)
						}
						disabled={offset + PAGE_SIZE >= total}
					>
						{m.common_next()}
					</button>
				</div>
			)}

			<ConfirmDialog
				open={deleteTarget !== null}
				title="Eliminar colección"
				message={`¿Seguro que deseas eliminar "${deleteTarget?.title ?? "esta colección"}"?`}
				confirmLabel="Eliminar"
				busy={busyAction === "delete"}
				onCancel={() => setDeleteTarget(null)}
				onConfirm={() => void handleDelete()}
			/>
		</>
	);
}
