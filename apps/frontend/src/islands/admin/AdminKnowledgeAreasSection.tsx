import { type FormEvent, useCallback, useEffect, useState } from "react";
import type {
	KnowledgeAreaCatalog,
	KnowledgeAreaRecord,
} from "../../lib/api-client.ts";
import { getApiClient } from "../../lib/get-api-client.ts";
import { formAreaOptions } from "../../lib/knowledge-area-field.ts";
import { url } from "../../lib/paths.ts";
import { CatalogMultiSelect } from "../resources/CatalogMultiSelect.tsx";
import { ModalFrame } from "../shared/ModalFrame.tsx";
import { AdminTable, type Column } from "./AdminTable.tsx";
import {
	curationReviewPayload,
	filterKnowledgeAreas,
	type KnowledgeAreaStatusFilter,
	knowledgeAreaErrorMessage,
	type OpenedCurationReview,
} from "./knowledge-area-admin.ts";

const EMPTY_CATALOG: KnowledgeAreaCatalog = {
	blocks: [],
	areas: [],
	professionalFamilies: [],
};

type FormState = { label: string; description: string; blockId: string };

/**
 * Catálogo de áreas de conocimiento (issue #448, ADR-0045). Admin y curator
 * crean, editan, mueven de bloque y desactivan áreas. No se borran: un área
 * desactivada conserva sus recursos y deja de ofrecerse.
 */
export function AdminKnowledgeAreasSection() {
	const [catalog, setCatalog] = useState<KnowledgeAreaCatalog>(EMPTY_CATALOG);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState("");
	const [q, setQ] = useState("");
	const [blockId, setBlockId] = useState("");
	const [status, setStatus] = useState<KnowledgeAreaStatusFilter>("all");
	const [statusMsg, setStatusMsg] = useState("");

	// null: cerrado; "new": alta; un área: edición.
	const [editing, setEditing] = useState<KnowledgeAreaRecord | "new" | null>(
		null,
	);
	const [form, setForm] = useState<FormState>({
		label: "",
		description: "",
		blockId: "",
	});
	const [formBusy, setFormBusy] = useState(false);
	const [formError, setFormError] = useState("");
	const [toggleBusy, setToggleBusy] = useState<string | null>(null);

	const load = useCallback(async () => {
		setLoading(true);
		try {
			const api = await getApiClient();
			setCatalog(await api.listAdminKnowledgeAreas());
			setLoadError("");
		} catch {
			setLoadError("No se pudo cargar el catálogo de áreas.");
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const blockLabel = (id: string) =>
		catalog.blocks.find((block) => block.id === id)?.label ?? id;

	function openCreate() {
		setEditing("new");
		setForm({ label: "", description: "", blockId: blockId || "" });
		setFormError("");
	}

	function openEdit(area: KnowledgeAreaRecord) {
		setEditing(area);
		setForm({
			label: area.label,
			description: area.description ?? "",
			blockId: area.blockId,
		});
		setFormError("");
	}

	async function handleSubmit(event: FormEvent) {
		event.preventDefault();
		if (!editing) return;
		setFormBusy(true);
		setFormError("");
		try {
			const api = await getApiClient();
			const input = {
				label: form.label,
				description: form.description.trim() || null,
				blockId: form.blockId,
			};
			const saved =
				editing === "new"
					? await api.createAdminKnowledgeArea(input)
					: await api.updateAdminKnowledgeArea(editing.id, input);
			setEditing(null);
			setStatusMsg(
				editing === "new"
					? `Área «${saved.label}» creada.`
					: `Área «${saved.label}» guardada.`,
			);
			await load();
		} catch (err) {
			setFormError(
				knowledgeAreaErrorMessage(err, "No se pudo guardar el área."),
			);
		} finally {
			setFormBusy(false);
		}
	}

	async function toggleActive(area: KnowledgeAreaRecord) {
		setToggleBusy(area.id);
		try {
			const api = await getApiClient();
			const saved = await api.updateAdminKnowledgeArea(area.id, {
				active: !area.active,
			});
			setStatusMsg(
				saved.active
					? `Área «${saved.label}» activada.`
					: `Área «${saved.label}» desactivada: deja de ofrecerse y sus recursos la conservan.`,
			);
			await load();
		} catch (err) {
			setStatusMsg(
				knowledgeAreaErrorMessage(
					err,
					"No se pudo cambiar el estado del área.",
				),
			);
		} finally {
			setToggleBusy(null);
		}
	}

	const rows = filterKnowledgeAreas(catalog.areas, { q, blockId, status });

	const columns: Column<KnowledgeAreaRecord>[] = [
		{
			key: "label",
			label: "Área",
			render: (area) => (
				<div>
					<div className="admin-resource-title">{area.label}</div>
					{area.description ? (
						<div className="admin-collection-meta">{area.description}</div>
					) : null}
				</div>
			),
		},
		{
			key: "block",
			label: "Bloque",
			render: (area) => (
				<span className="admin-collection-meta">
					{blockLabel(area.blockId)}
				</span>
			),
		},
		{
			key: "usage",
			label: "Recursos",
			render: (area) => (
				<span className="admin-collection-meta">{area.usageCount}</span>
			),
		},
		{
			key: "status",
			label: "Estado",
			render: (area) => (
				<span
					className={`admin-active-badge ${
						area.active
							? "admin-active-badge--active"
							: "admin-active-badge--inactive"
					}`}
				>
					{area.active ? "Activa" : "Inactiva"}
				</span>
			),
		},
		{
			key: "actions",
			label: "Acciones",
			headerClassName: "admin-table-th-right",
			render: (area) => (
				<div className="admin-actions-cell">
					<button
						type="button"
						className="admin-action-btn admin-action-btn--edit"
						onClick={() => openEdit(area)}
						aria-label={`Editar ${area.label}`}
					>
						<span className="material-symbols-outlined" aria-hidden="true">
							edit
						</span>
					</button>
					<button
						type="button"
						className="admin-toggle-btn"
						disabled={toggleBusy === area.id}
						onClick={() => void toggleActive(area)}
						aria-label={`${area.active ? "Desactivar" : "Activar"} ${area.label}`}
					>
						{area.active ? "Desactivar" : "Activar"}
					</button>
				</div>
			),
		},
	];

	return (
		<>
			<div className="admin-section-header">
				<h1>Áreas de conocimiento</h1>
				<p>
					Catálogo de áreas que se asignan a los recursos (máximo 3 por
					recurso). Los bloques son fijos. Un área no se borra: al desactivarla
					deja de ofrecerse y los recursos que ya la tienen la conservan.
				</p>
			</div>

			<LegacyCuration catalog={catalog} />
			<div className="admin-filter-bar">
				<div className="admin-filter-bar-inner">
					<div className="admin-filter-search">
						<label className="admin-filter-label" htmlFor="areas-search">
							Buscar área
						</label>
						<div className="admin-search-wrap">
							<input
								id="areas-search"
								type="search"
								className="admin-search-input"
								placeholder="Denominación o descripción..."
								value={q}
								onChange={(e) => setQ(e.target.value)}
							/>
							<span
								className="material-symbols-outlined admin-search-icon"
								aria-hidden="true"
							>
								search
							</span>
						</div>
					</div>
					<div className="admin-form-field">
						<label htmlFor="areas-block-filter">Bloque</label>
						<select
							id="areas-block-filter"
							value={blockId}
							onChange={(e) => setBlockId(e.target.value)}
						>
							<option value="">Todos</option>
							{catalog.blocks.map((block) => (
								<option key={block.id} value={block.id}>
									{block.label}
								</option>
							))}
						</select>
					</div>
					<div className="admin-form-field">
						<label htmlFor="areas-status-filter">Estado</label>
						<select
							id="areas-status-filter"
							value={status}
							onChange={(e) =>
								setStatus(e.target.value as KnowledgeAreaStatusFilter)
							}
						>
							<option value="all">Todas</option>
							<option value="active">Activas</option>
							<option value="inactive">Inactivas</option>
						</select>
					</div>
					<div style={{ display: "flex", alignItems: "flex-end" }}>
						<button
							type="button"
							className="admin-form-btn admin-form-btn--primary"
							style={{ height: "3.5rem" }}
							onClick={openCreate}
						>
							Nueva área
						</button>
					</div>
				</div>
				{statusMsg || loadError ? (
					<p className="admin-list-status" role="status">
						{loadError || statusMsg}
					</p>
				) : null}
			</div>

			<AdminTable<KnowledgeAreaRecord>
				columns={columns}
				data={rows}
				getKey={(area) => area.id}
				loading={loading}
				emptyMessage="No hay áreas para los filtros actuales."
			/>

			<details className="admin-filter-bar">
				<summary>
					Familias profesionales ({catalog.professionalFamilies.length})
				</summary>
				<p className="admin-collection-meta">
					Lista oficial de Formación Profesional. Se actualiza con un cambio de
					código, no desde este panel.
				</p>
				<ul>
					{catalog.professionalFamilies.map((family) => (
						<li key={family.id}>{family.label}</li>
					))}
				</ul>
			</details>

			{editing ? (
				<ModalFrame
					open
					className="admin-edit-dialog"
					titleId="knowledge-area-form-title"
					onClose={() => setEditing(null)}
				>
					<form onSubmit={(e) => void handleSubmit(e)}>
						<h2 id="knowledge-area-form-title">
							{editing === "new" ? "Nueva área" : `Editar «${editing.label}»`}
						</h2>
						<div className="admin-form-field">
							<label htmlFor="knowledge-area-label">Denominación</label>
							<input
								id="knowledge-area-label"
								value={form.label}
								maxLength={120}
								onChange={(e) => setForm({ ...form, label: e.target.value })}
								required
							/>
						</div>
						<div className="admin-form-field">
							<label htmlFor="knowledge-area-description">
								Descripción (opcional)
							</label>
							<textarea
								id="knowledge-area-description"
								rows={3}
								maxLength={1000}
								value={form.description}
								onChange={(e) =>
									setForm({ ...form, description: e.target.value })
								}
							/>
						</div>
						<div className="admin-form-field">
							<label htmlFor="knowledge-area-block">Bloque</label>
							<select
								id="knowledge-area-block"
								value={form.blockId}
								onChange={(e) => setForm({ ...form, blockId: e.target.value })}
								required
							>
								<option value="">Selecciona...</option>
								{catalog.blocks.map((block) => (
									<option key={block.id} value={block.id}>
										{block.label}
									</option>
								))}
							</select>
						</div>
						{formError ? (
							<p className="admin-form-error" role="alert">
								{formError}
							</p>
						) : null}
						<div className="admin-dialog-actions">
							<button
								type="button"
								className="admin-btn"
								onClick={() => setEditing(null)}
							>
								Cancelar
							</button>
							<button
								type="submit"
								className="admin-btn admin-btn--primary"
								disabled={formBusy}
							>
								{formBusy ? "Guardando..." : "Guardar"}
							</button>
						</div>
					</form>
				</ModalFrame>
			) : null}
		</>
	);
}

type PendingArea = {
	resourceId: string;
	slug: string;
	title: string;
	reason: string;
	source: string[];
	areaIds: string[];
	/** Versión de la revisión: último guardado, o `null` si nadie la tocó. */
	reviewedAt: string | null;
};
const endpoint = "/api/admin/knowledge-areas/curation";

/** Aviso con la acción que desbloquea una revisión pisada por otra sesión. */
export function CurationConflictNotice({
	onReload,
	busy,
}: {
	onReload: () => void;
	busy: boolean;
}) {
	return (
		<div className="admin-form-error" role="alert">
			<p>
				Otra sesión ha cambiado esta revisión. Recárgala para ver las áreas y el
				motivo vigentes antes de guardar.
			</p>
			<button
				type="button"
				className="admin-form-btn"
				onClick={onReload}
				disabled={busy}
			>
				Recargar revisión
			</button>
		</div>
	);
}

function LegacyCuration({ catalog }: { catalog: KnowledgeAreaCatalog }) {
	const [query, setQuery] = useState<{ q: string; offset: number } | null>(
		null,
	);
	const [page, setPage] = useState<{
		data: PendingArea[];
		more: boolean;
	} | null>(null);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [editing, setEditing] = useState<PendingArea | null>(null);
	// Revisión tal como se abrió: base para distinguir un cambio real y para
	// que el servidor detecte un guardado desactualizado (#755).
	const [opened, setOpened] = useState<OpenedCurationReview>({
		areaIds: [],
		reviewedAt: null,
	});
	const [conflict, setConflict] = useState(false);
	useEffect(() => {
		if (!query) return;
		const abort = new AbortController();
		setPage(null);
		setError("");
		fetch(
			endpoint +
				"?" +
				new URLSearchParams({ q: query.q, offset: String(query.offset) }),
			{ signal: abort.signal },
		)
			.then(async (res) => {
				if (!res.ok) throw Error();
				const result = await res.json();
				if (!abort.signal.aborted) setPage(result);
			})
			.catch(() => {
				if (!abort.signal.aborted)
					setError("No se pudieron cargar los recursos pendientes.");
			});
		return () => abort.abort();
	}, [query]);
	async function save(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!editing || !query) return;
		const reason =
			String(new FormData(event.currentTarget).get("reason") ?? "").trim() ||
			null;
		setBusy(true);
		setError("");
		try {
			const res = await fetch(
				endpoint + "/" + encodeURIComponent(editing.resourceId),
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(
						curationReviewPayload(editing.areaIds, opened, reason),
					),
				},
			);
			if (!res.ok) {
				const data = await res.json().catch(() => ({}));
				setConflict(res.status === 409);
				setError(
					knowledgeAreaErrorMessage(data, "No se pudo guardar la revisión."),
				);
				return;
			}
			setEditing(null);
			setOpened({ areaIds: [], reviewedAt: null });
			setConflict(false);
			setQuery({
				...query,
				offset:
					page?.data.length === 1 && !reason
						? Math.max(0, query.offset - 20)
						: query.offset,
			});
		} catch {
			setError("No se pudo guardar la revisión.");
		} finally {
			setBusy(false);
		}
	}
	function openReview(row: PendingArea) {
		setEditing(row);
		setOpened(row);
		setConflict(false);
		setError("");
	}
	async function reloadReview() {
		if (!editing || !query) return;
		setBusy(true);
		setError("");
		try {
			const res = await fetch(
				endpoint +
					"?" +
					new URLSearchParams({ q: query.q, offset: String(query.offset) }),
			);
			if (!res.ok) throw new Error();
			const result: { data: PendingArea[]; more: boolean } = await res.json();
			setPage(result);
			const fresh = result.data.find(
				(row) => row.resourceId === editing.resourceId,
			);
			if (!fresh) {
				setEditing(null);
				setOpened({ areaIds: [], reviewedAt: null });
				setConflict(false);
				setError("La revisión ya no está pendiente.");
				return;
			}
			setEditing(fresh);
			setOpened(fresh);
			setConflict(false);
		} catch {
			setError("No se pudo recargar la revisión.");
		} finally {
			setBusy(false);
		}
	}
	if (!query)
		return (
			<button
				type="button"
				className="admin-form-btn admin-form-btn--primary"
				onClick={() => setQuery({ q: "", offset: 0 })}
			>
				Revisar recursos importados
			</button>
		);
	const options = formAreaOptions(catalog.areas, editing?.areaIds ?? []);
	return (
		<section className="area-curation" aria-label="Curación de áreas">
			<h2>Recursos pendientes de clasificación</h2>
			{error && !editing && <p role="alert">{error}</p>}
			{editing ? (
				<form className="admin-filter-bar" onSubmit={save}>
					<h3>{editing.title}</h3>
					<p>Origen: {editing.source.join(", ") || "Sin dato de origen"}</p>
					<p>{editing.reason}</p>
					<CatalogMultiSelect
						id="review-areas"
						legend="Áreas asignadas"
						searchLabel="Buscar un área"
						options={options}
						groups={catalog.blocks}
						selected={options.filter((a) => editing.areaIds.includes(a.id))}
						max={3}
						maxMessage="Selecciona como máximo tres áreas"
						markInactive
						onChange={(areaIds) => setEditing({ ...editing, areaIds })}
					/>
					<label className="admin-form-field">
						Motivo para dejar pendiente (en blanco para resolver){" "}
						<input name="reason" maxLength={500} />
					</label>
					{conflict ? (
						<CurationConflictNotice
							onReload={() => void reloadReview()}
							busy={busy}
						/>
					) : error ? (
						<p role="alert">{error}</p>
					) : null}
					<button
						className="admin-form-btn admin-form-btn--primary"
						type="submit"
						disabled={busy}
					>
						Guardar revisión
					</button>
					<button
						className="admin-form-btn"
						type="button"
						disabled={busy}
						onClick={() => {
							setEditing(null);
							setOpened({ areaIds: [], reviewedAt: null });
							setConflict(false);
							setError("");
						}}
					>
						Cancelar
					</button>
				</form>
			) : (
				<>
					<form
						className="admin-filter-bar"
						onSubmit={(e) => {
							e.preventDefault();
							setQuery({
								q: String(new FormData(e.currentTarget).get("q") ?? ""),
								offset: 0,
							});
						}}
					>
						<label className="admin-form-field">
							Filtrar por título o motivo{" "}
							<input name="q" defaultValue={query.q} maxLength={120} />
						</label>
						<button
							className="admin-form-btn admin-form-btn--primary"
							type="submit"
						>
							Filtrar
						</button>
						<button
							className="admin-form-btn"
							type="button"
							onClick={() => setQuery(null)}
						>
							Cerrar listado
						</button>
					</form>
					{!page && !error && <p role="status">Cargando…</p>}
					{page?.data.length === 0 && (
						<p role="status">No hay recursos pendientes para este filtro.</p>
					)}
					{page?.data.map((row) => (
						<article key={row.resourceId} className="admin-filter-bar">
							<h3>
								<a href={url("recurso?slug=" + encodeURIComponent(row.slug))}>
									{row.title}
								</a>
							</h3>
							<p>Origen: {row.source.join(", ") || "Sin dato de origen"}</p>
							<p>
								Áreas:{" "}
								{catalog.areas
									.filter((a) => row.areaIds.includes(a.id))
									.map((a) => a.label)
									.join(", ") || "Sin asignar"}
							</p>
							<p>{row.reason}</p>
							<button
								className="admin-form-btn"
								type="button"
								aria-label={"Revisar " + row.title}
								onClick={() => openReview(row)}
							>
								Revisar
							</button>
						</article>
					))}
					{query.offset > 0 && (
						<button
							className="admin-form-btn"
							type="button"
							onClick={() => setQuery({ ...query, offset: query.offset - 20 })}
						>
							Anterior
						</button>
					)}
					{page?.more && (
						<button
							className="admin-form-btn"
							type="button"
							onClick={() => setQuery({ ...query, offset: query.offset + 20 })}
						>
							Siguiente
						</button>
					)}
				</>
			)}
		</section>
	);
}
