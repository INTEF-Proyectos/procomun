import { type FormEvent, useCallback, useEffect, useState } from "react";
import type { AdminCatalogKeyword } from "../../lib/api-client.ts";
import { getApiClient } from "../../lib/get-api-client.ts";
import { ROLE_LEVELS, roleLevelOf } from "../../lib/shared-utils.ts";
import { ConfirmDialog } from "../shared/ConfirmDialog.tsx";
import { ModalFrame } from "../shared/ModalFrame.tsx";
import { AdminTable, type Column } from "./AdminTable.tsx";
import {
	filterAdminKeywords,
	type KeywordStatusFilter,
	keywordDeleteBlocked,
	keywordDeleteMessage,
	keywordErrorMessage,
} from "./keyword-admin.ts";

/**
 * Gestión del catálogo de palabras clave (#384 / #721, ADR-0042). Administración
 * puede renombrar (conserva id y asociaciones), editar alias, fusionar duplicados
 * y retirar términos; borrar solo se permite cuando no queda ninguna asociación.
 */
export function AdminKeywordsSection() {
	const [rows, setRows] = useState<AdminCatalogKeyword[]>([]);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState("");
	const [q, setQ] = useState("");
	const [status, setStatus] = useState<KeywordStatusFilter>("all");
	const [statusMsg, setStatusMsg] = useState("");
	const [userRole, setUserRole] = useState("curator");

	const [editTarget, setEditTarget] = useState<AdminCatalogKeyword | null>(
		null,
	);
	const [editLabel, setEditLabel] = useState("");
	const [editAliases, setEditAliases] = useState("");
	const [editBusy, setEditBusy] = useState(false);
	const [editError, setEditError] = useState("");

	const [mergeSource, setMergeSource] = useState<AdminCatalogKeyword | null>(
		null,
	);
	const [mergeTargetId, setMergeTargetId] = useState("");
	const [mergeBusy, setMergeBusy] = useState(false);
	const [mergeError, setMergeError] = useState("");

	const [retireTarget, setRetireTarget] = useState<AdminCatalogKeyword | null>(
		null,
	);
	const [deleteTarget, setDeleteTarget] = useState<AdminCatalogKeyword | null>(
		null,
	);
	const [actionBusy, setActionBusy] = useState(false);

	const load = useCallback(async () => {
		setLoading(true);
		try {
			const api = await getApiClient();
			setRows(await api.listAdminCatalogKeywords());
			setLoadError("");
		} catch {
			setLoadError("No se pudo cargar el catálogo de palabras clave.");
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void (async () => {
			try {
				const api = await getApiClient();
				const session = await api.getSession();
				setUserRole(session?.user.role ?? "curator");
			} catch {
				/* keep default */
			}
			await load();
		})();
	}, [load]);

	const isAdmin = roleLevelOf(userRole) >= ROLE_LEVELS.admin;

	function openEdit(keyword: AdminCatalogKeyword) {
		setEditTarget(keyword);
		setEditLabel(keyword.label);
		setEditAliases(keyword.aliases.join("\n"));
		setEditError("");
	}

	async function handleEdit(event: FormEvent) {
		event.preventDefault();
		if (!editTarget) return;
		setEditBusy(true);
		setEditError("");
		try {
			const api = await getApiClient();
			const saved = await api.updateAdminCatalogKeyword(editTarget.id, {
				label: editLabel.trim(),
				aliases: editAliases
					.split("\n")
					.map((alias) => alias.trim())
					.filter(Boolean),
			});
			setEditTarget(null);
			setStatusMsg(`Palabra clave «${saved.label}» guardada.`);
			await load();
		} catch (err) {
			setEditError(
				keywordErrorMessage(err, "No se pudo guardar la palabra clave."),
			);
		} finally {
			setEditBusy(false);
		}
	}

	async function handleMerge(event: FormEvent) {
		event.preventDefault();
		if (!mergeSource || !mergeTargetId) return;
		setMergeBusy(true);
		setMergeError("");
		try {
			const api = await getApiClient();
			const result = await api.mergeAdminCatalogKeywords(
				mergeSource.id,
				mergeTargetId,
			);
			setMergeSource(null);
			setStatusMsg(
				`«${mergeSource.label}» fusionada en «${result.target.label}»: ${result.reassigned} asociaciones movidas.`,
			);
			await load();
		} catch (err) {
			setMergeError(keywordErrorMessage(err, "No se pudo fusionar."));
		} finally {
			setMergeBusy(false);
		}
	}

	async function handleRetire() {
		if (!retireTarget) return;
		setActionBusy(true);
		try {
			const api = await getApiClient();
			const saved = await api.updateAdminCatalogKeyword(retireTarget.id, {
				retired: !retireTarget.retired,
			});
			setRetireTarget(null);
			setStatusMsg(
				saved.retired
					? `«${saved.label}» retirada: deja de ofrecerse y conserva sus asociaciones.`
					: `«${saved.label}» reactivada.`,
			);
			await load();
		} catch (err) {
			setRetireTarget(null);
			setStatusMsg(keywordErrorMessage(err, "No se pudo cambiar el estado."));
		} finally {
			setActionBusy(false);
		}
	}

	async function handleDelete() {
		if (!deleteTarget) return;
		setActionBusy(true);
		try {
			const api = await getApiClient();
			await api.deleteAdminCatalogKeyword(deleteTarget.id);
			setDeleteTarget(null);
			setStatusMsg(`«${deleteTarget.label}» eliminada.`);
			await load();
		} catch (err) {
			setDeleteTarget(null);
			setStatusMsg(keywordErrorMessage(err, "No se pudo eliminar."));
		} finally {
			setActionBusy(false);
		}
	}

	const visible = filterAdminKeywords(rows, { q, status });

	const columns: Column<AdminCatalogKeyword>[] = [
		{
			key: "label",
			label: "Palabra clave",
			render: (keyword) => (
				<div>
					<div className="admin-resource-title">{keyword.label}</div>
					<div className="admin-resource-id">{keyword.slug}</div>
				</div>
			),
		},
		{
			key: "aliases",
			label: "Alias",
			render: (keyword) => (
				<span className="admin-collection-meta">
					{keyword.aliases.length > 0 ? keyword.aliases.join(", ") : "—"}
				</span>
			),
		},
		{
			key: "usage",
			label: "Uso",
			render: (keyword) => (
				<span className="admin-collection-meta">
					{keyword.resources} recursos · {keyword.collections} colecciones ·{" "}
					{keyword.communities} comunidades
				</span>
			),
		},
		{
			key: "status",
			label: "Estado",
			render: (keyword) => (
				<span
					className={`admin-active-badge ${
						keyword.retired
							? "admin-active-badge--inactive"
							: "admin-active-badge--active"
					}`}
				>
					{keyword.retired ? "Retirada" : "Activa"}
					{keyword.synonyms > 0 ? ` · ${keyword.synonyms} fusionadas` : ""}
				</span>
			),
		},
		...(isAdmin
			? [
					{
						key: "actions",
						label: "Acciones",
						headerClassName: "admin-table-th-right",
						render: (keyword: AdminCatalogKeyword) => (
							<div className="admin-actions-cell">
								<button
									type="button"
									className="admin-action-btn admin-action-btn--edit"
									onClick={() => openEdit(keyword)}
									aria-label={`Editar ${keyword.label}`}
								>
									<span
										className="material-symbols-outlined"
										aria-hidden="true"
									>
										edit
									</span>
								</button>
								<button
									type="button"
									className="admin-action-btn admin-action-btn--edit"
									onClick={() => {
										setMergeSource(keyword);
										setMergeTargetId("");
										setMergeError("");
									}}
									aria-label={`Fusionar ${keyword.label}`}
								>
									<span
										className="material-symbols-outlined"
										aria-hidden="true"
									>
										merge
									</span>
								</button>
								<button
									type="button"
									className="admin-toggle-btn"
									onClick={() => setRetireTarget(keyword)}
									aria-label={`${keyword.retired ? "Reactivar" : "Retirar"} ${keyword.label}`}
								>
									{keyword.retired ? "Reactivar" : "Retirar"}
								</button>
								<button
									type="button"
									className="admin-action-btn admin-action-btn--delete"
									title={
										keywordDeleteBlocked(keyword)
											? "Tiene asociaciones: fusiónala o retírala"
											: undefined
									}
									onClick={() => {
										if (keywordDeleteBlocked(keyword)) {
											setStatusMsg(keywordDeleteMessage(keyword));
											return;
										}
										setDeleteTarget(keyword);
									}}
									aria-label={`Eliminar ${keyword.label}`}
								>
									<span
										className="material-symbols-outlined"
										aria-hidden="true"
									>
										delete
									</span>
								</button>
							</div>
						),
					},
				]
			: []),
	];

	return (
		<>
			<div className="admin-section-header">
				<h1>Palabras clave</h1>
				<p>
					Catálogo controlado que se asigna a recursos, colecciones y
					comunidades (máximo 5 por recurso). Renombrar conserva el
					identificador y las asociaciones; fusionar las mueve al destino;
					retirar solo deja de ofrecerlas.
				</p>
			</div>

			<div className="admin-filter-bar">
				<div className="admin-filter-bar-inner">
					<div className="admin-filter-search">
						<label className="admin-filter-label" htmlFor="keywords-search">
							Buscar palabra clave
						</label>
						<div className="admin-search-wrap">
							<input
								id="keywords-search"
								type="search"
								className="admin-search-input"
								placeholder="Denominación o alias..."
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
						<label htmlFor="keywords-status-filter">Estado</label>
						<select
							id="keywords-status-filter"
							value={status}
							onChange={(e) => setStatus(e.target.value as KeywordStatusFilter)}
						>
							<option value="all">Todas</option>
							<option value="active">Activas</option>
							<option value="retired">Retiradas</option>
						</select>
					</div>
				</div>
				{loadError || statusMsg ? (
					<p className="admin-list-status" role="status">
						{loadError || statusMsg}
					</p>
				) : null}
			</div>

			<AdminTable<AdminCatalogKeyword>
				columns={columns}
				data={visible}
				getKey={(keyword) => keyword.id}
				loading={loading}
				emptyMessage="No hay palabras clave para los filtros actuales."
			/>

			{editTarget ? (
				<ModalFrame
					open
					className="admin-edit-dialog"
					titleId="keyword-edit-title"
					onClose={() => setEditTarget(null)}
				>
					<form onSubmit={(e) => void handleEdit(e)}>
						<h2 id="keyword-edit-title">Editar «{editTarget.label}»</h2>
						<div className="admin-form-field">
							<label htmlFor="keyword-edit-label">Denominación</label>
							<input
								id="keyword-edit-label"
								value={editLabel}
								maxLength={100}
								onChange={(e) => setEditLabel(e.target.value)}
								required
							/>
						</div>
						<div className="admin-form-field">
							<label htmlFor="keyword-edit-aliases">
								Alias (uno por línea)
							</label>
							<textarea
								id="keyword-edit-aliases"
								rows={4}
								value={editAliases}
								onChange={(e) => setEditAliases(e.target.value)}
							/>
						</div>
						{editError ? (
							<p className="admin-form-error" role="alert">
								{editError}
							</p>
						) : null}
						<div className="admin-dialog-actions">
							<button
								type="button"
								className="admin-btn"
								onClick={() => setEditTarget(null)}
							>
								Cancelar
							</button>
							<button
								type="submit"
								className="admin-btn admin-btn--primary"
								disabled={editBusy}
							>
								{editBusy ? "Guardando..." : "Guardar"}
							</button>
						</div>
					</form>
				</ModalFrame>
			) : null}

			{mergeSource ? (
				<ModalFrame
					open
					className="admin-edit-dialog"
					titleId="keyword-merge-title"
					onClose={() => setMergeSource(null)}
				>
					<form onSubmit={(e) => void handleMerge(e)}>
						<h2 id="keyword-merge-title">Fusionar «{mergeSource.label}»</h2>
						<p className="admin-collection-meta">
							Los recursos, colecciones, comunidades y alias pasarán al destino
							y esta quedará como sinónimo, sin ofrecerse.
						</p>
						<div className="admin-form-field">
							<label htmlFor="keyword-merge-target">
								Palabra clave destino
							</label>
							<select
								id="keyword-merge-target"
								value={mergeTargetId}
								onChange={(e) => setMergeTargetId(e.target.value)}
								required
							>
								<option value="">Selecciona...</option>
								{rows
									.filter((keyword) => keyword.id !== mergeSource.id)
									.map((keyword) => (
										<option key={keyword.id} value={keyword.id}>
											{keyword.label}
											{keyword.retired ? " (retirada)" : ""} ·{" "}
											{keyword.resources} recursos
										</option>
									))}
							</select>
						</div>
						{mergeError ? (
							<p className="admin-form-error" role="alert">
								{mergeError}
							</p>
						) : null}
						<div className="admin-dialog-actions">
							<button
								type="button"
								className="admin-btn"
								onClick={() => setMergeSource(null)}
							>
								Cancelar
							</button>
							<button
								type="submit"
								className="admin-btn admin-btn--primary"
								disabled={mergeBusy || !mergeTargetId}
							>
								{mergeBusy ? "Fusionando..." : "Fusionar"}
							</button>
						</div>
					</form>
				</ModalFrame>
			) : null}

			<ConfirmDialog
				open={retireTarget !== null}
				title={
					retireTarget?.retired
						? "Reactivar palabra clave"
						: "Retirar palabra clave"
				}
				message={
					retireTarget?.retired
						? `«${retireTarget.label}» volverá a ofrecerse en el autocompletado y podrá seleccionarse en recursos, colecciones y comunidades.`
						: `«${retireTarget?.label}» dejará de ofrecerse, pero los recursos, colecciones y comunidades que ya la tienen la conservarán.`
				}
				confirmLabel={retireTarget?.retired ? "Reactivar" : "Retirar"}
				busyLabel="Guardando..."
				busy={actionBusy}
				onCancel={() => setRetireTarget(null)}
				onConfirm={() => void handleRetire()}
			/>

			<ConfirmDialog
				open={deleteTarget !== null}
				title="Eliminar palabra clave"
				message={deleteTarget ? keywordDeleteMessage(deleteTarget) : ""}
				confirmLabel="Eliminar"
				busy={actionBusy}
				onCancel={() => setDeleteTarget(null)}
				onConfirm={() => void handleDelete()}
			/>
		</>
	);
}
