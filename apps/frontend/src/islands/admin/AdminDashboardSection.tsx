import { useEffect, useState } from "react";
import {
	type BadgeSettings,
	badgeSettingsFromSettings,
	badgeSettingsToSettings,
	DEFAULT_BADGE_SETTINGS,
} from "../../lib/badge-settings.ts";
import { getApiClient } from "../../lib/get-api-client.ts";
import { url } from "../../lib/paths.ts";
import type { AdminSection } from "./AdminPageIsland.tsx";

interface DashboardStats {
	total: number;
	published: number;
	review: number;
	draft: number;
}

interface AdminDashboardSectionProps {
	onNavigate: (section: AdminSection) => void;
	canManageCollections: boolean;
	canManageCategories: boolean;
}

export function AdminDashboardSection({
	onNavigate,
	canManageCollections,
	canManageCategories,
}: AdminDashboardSectionProps) {
	const [stats, setStats] = useState<DashboardStats>({
		total: 0,
		published: 0,
		review: 0,
		draft: 0,
	});
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		(async () => {
			try {
				const api = await getApiClient();
				const [all, published, review, draft] = await Promise.all([
					api.listAdminResources({ limit: 1, offset: 0 }),
					api.listAdminResources({
						limit: 1,
						offset: 0,
						status: "published",
					}),
					api.listAdminResources({
						limit: 1,
						offset: 0,
						status: "review",
					}),
					api.listAdminResources({
						limit: 1,
						offset: 0,
						status: "draft",
					}),
				]);
				setStats({
					total: all.total,
					published: published.total,
					review: review.total,
					draft: draft.total,
				});
			} catch {
				/* keep zeros */
			} finally {
				setLoading(false);
			}
		})();
	}, []);

	const publishedPct =
		stats.total > 0 ? Math.round((stats.published / stats.total) * 100) : 0;

	return (
		<>
			<div className="admin-section-header">
				<h1>Panel de Gestion</h1>
				<p>Vista general de recursos educativos y accesos rapidos</p>
			</div>

			<div className="admin-stats-grid">
				<div className="admin-stat-card">
					<div className="admin-stat-card-top">
						<div className="admin-stat-icon admin-stat-icon--total">
							<span className="material-symbols-outlined">library_books</span>
						</div>
						<span className="admin-stat-label">Total</span>
					</div>
					<div className="admin-stat-value">
						{loading ? "..." : stats.total.toLocaleString("es-ES")}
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
						{loading ? "..." : stats.published.toLocaleString("es-ES")}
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
						{loading ? "..." : stats.review.toLocaleString("es-ES")}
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
						{loading ? "..." : stats.draft.toLocaleString("es-ES")}
					</div>
					<div className="admin-stat-subtitle admin-stat-subtitle--muted">
						Sin finalizar
					</div>
				</div>
			</div>

			<div className="admin-section-header">
				<h2
					style={{
						fontFamily: "var(--font-display)",
						fontSize: "1.25rem",
						fontWeight: 700,
					}}
				>
					Acciones rapidas
				</h2>
			</div>

			<div className="admin-quick-actions">
				<button
					type="button"
					className="admin-quick-action"
					onClick={() => onNavigate("resources")}
				>
					<div className="admin-quick-action-icon">
						<span className="material-symbols-outlined">library_books</span>
					</div>
					<div className="admin-quick-action-text">
						<strong>Gestionar Recursos</strong>
						<span>Ver, buscar y editar recursos</span>
					</div>
				</button>

				{canManageCollections ? (
					<button
						type="button"
						className="admin-quick-action"
						onClick={() => onNavigate("collections")}
					>
						<div className="admin-quick-action-icon">
							<span className="material-symbols-outlined">
								collections_bookmark
							</span>
						</div>
						<div className="admin-quick-action-text">
							<strong>Gestionar Colecciones</strong>
							<span>Organizar contenidos en colecciones</span>
						</div>
					</button>
				) : null}
				{canManageCategories ? (
					<button
						type="button"
						className="admin-quick-action"
						onClick={() => onNavigate("categories")}
					>
						<div className="admin-quick-action-icon">
							<span className="material-symbols-outlined">category</span>
						</div>
						<div className="admin-quick-action-text">
							<strong>Gestionar Categorias</strong>
							<span>Taxonomias y clasificacion</span>
						</div>
					</button>
				) : null}
				<a
					href={url("nuevo")}
					className="admin-quick-action"
					style={{ textDecoration: "none", color: "inherit" }}
				>
					<div
						className="admin-quick-action-icon"
						style={{
							background: "var(--color-primary)",
							color: "var(--color-on-primary)",
						}}
					>
						<span className="material-symbols-outlined">add_circle</span>
					</div>
					<div className="admin-quick-action-text">
						<strong>Crear Recurso</strong>
						<span>Subir un nuevo recurso educativo</span>
					</div>
				</a>
			</div>

			{/* Badge settings */}
			<BadgeSettingsSection />

			{/* Mantenimiento automático (#664) */}
			<MaintenanceSettingsSection />

			{/* Dev tools — only on localhost/preview */}
			<DevToolsSection />
		</>
	);
}

function MaintenanceSettingsSection() {
	const [settings, setSettings] = useState({
		maintenance_account_removal_enabled: "false",
		maintenance_launch_date: "",
	});
	const [loaded, setLoaded] = useState(false);
	const [saving, setSaving] = useState(false);
	const [message, setMessage] = useState("");

	useEffect(() => {
		void (async () => {
			try {
				const api = await getApiClient();
				const all = await api.getSettings();
				setSettings((prev) => ({ ...prev, ...all }));
			} catch {
				/* use defaults */
			} finally {
				setLoaded(true);
			}
		})();
	}, []);

	async function handleSave() {
		setSaving(true);
		setMessage("");
		try {
			const api = await getApiClient();
			await api.updateSettings(settings);
			setMessage("Configuracion guardada");
			setTimeout(() => setMessage(""), 3000);
		} catch {
			setMessage("Error al guardar");
		} finally {
			setSaving(false);
		}
	}

	if (!loaded) return null;

	const accountRemovalEnabled =
		settings.maintenance_account_removal_enabled === "true";

	return (
		<div style={{ marginTop: "2rem" }}>
			<div className="admin-section-header">
				<h2
					style={{
						fontFamily: "var(--font-display)",
						fontSize: "1.25rem",
						fontWeight: 700,
					}}
				>
					<span
						className="material-symbols-outlined"
						style={{
							fontSize: "20px",
							marginRight: "0.5rem",
							verticalAlign: "middle",
						}}
					>
						cleaning_services
					</span>
					Mantenimiento automatico
				</h2>
				<p>
					Retira los recursos publicados sin visitas en 12 meses y elimina los
					borradores vencidos. La baja automatica de cuentas inactivas esta
					desactivada salvo que se active aqui.
				</p>
			</div>
			<div
				className="admin-dev-tools"
				style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}
			>
				<label
					className="admin-dev-tools-row"
					style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}
				>
					<span className="admin-dev-tools-label">
						Puesta en produccion (referencia de inactividad)
					</span>
					<input
						type="date"
						className="admin-dev-tools-select"
						value={settings.maintenance_launch_date}
						onChange={(e) =>
							setSettings({
								...settings,
								maintenance_launch_date: e.target.value,
							})
						}
						style={{ width: "100%" }}
					/>
				</label>
				<label
					className="admin-dev-tools-row"
					style={{
						display: "flex",
						alignItems: "center",
						gap: "0.5rem",
					}}
				>
					<input
						type="checkbox"
						checked={accountRemovalEnabled}
						onChange={(e) =>
							setSettings({
								...settings,
								maintenance_account_removal_enabled: e.target.checked
									? "true"
									: "false",
							})
						}
					/>
					<span className="admin-dev-tools-label">
						Dar de baja cuentas inactivas sin recursos (aviso 30 dias antes)
					</span>
				</label>
			</div>
			<div
				style={{
					marginTop: "1rem",
					display: "flex",
					alignItems: "center",
					gap: "1rem",
				}}
			>
				<button
					type="button"
					className="admin-dev-btn admin-dev-btn--primary"
					onClick={handleSave}
					disabled={saving}
				>
					<span className="material-symbols-outlined" aria-hidden="true">
						save
					</span>
					{saving ? "Guardando..." : "Guardar el mantenimiento"}
				</button>
				{message && (
					<span style={{ fontSize: "0.875rem", color: "var(--color-primary)" }}>
						{message}
					</span>
				)}
			</div>
		</div>
	);
}

function BadgeSettingsSection() {
	const [settings, setSettings] = useState<BadgeSettings>(
		DEFAULT_BADGE_SETTINGS,
	);
	// Sin una carga correcta no se puede guardar: si falla el GET, el formulario
	// tendría los valores por defecto y guardarlos sobrescribiría los umbrales
	// reales (#749).
	const [loadState, setLoadState] = useState<"loading" | "ready" | "error">(
		"loading",
	);
	const [reloadToken, setReloadToken] = useState(0);
	const [saving, setSaving] = useState(false);
	const [message, setMessage] = useState<{
		kind: "success" | "error";
		text: string;
	} | null>(null);

	// biome-ignore lint/correctness/useExhaustiveDependencies: reloadToken fuerza a reintentar la carga.
	useEffect(() => {
		let cancelled = false;
		setLoadState("loading");
		void (async () => {
			try {
				const api = await getApiClient();
				const all = await api.getSettings();
				if (cancelled) return;
				// Solo los cuatro umbrales de badges: el resto de ajustes de la
				// plataforma no entra en el formulario ni se reenvía al guardar
				// (#750).
				setSettings(badgeSettingsFromSettings(all));
				setLoadState("ready");
			} catch {
				if (!cancelled) setLoadState("error");
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [reloadToken]);

	async function handleSave() {
		if (loadState !== "ready") return;
		setSaving(true);
		setMessage(null);
		try {
			const api = await getApiClient();
			await api.updateSettings(badgeSettingsToSettings(settings));
			setMessage({ kind: "success", text: "Configuracion guardada" });
			setTimeout(() => setMessage(null), 3000);
		} catch {
			setMessage({ kind: "error", text: "Error al guardar" });
		} finally {
			setSaving(false);
		}
	}

	const ready = loadState === "ready";

	return (
		<div style={{ marginTop: "2rem" }}>
			<div className="admin-section-header">
				<h2
					style={{
						fontFamily: "var(--font-display)",
						fontSize: "1.25rem",
						fontWeight: 700,
					}}
				>
					<span
						className="material-symbols-outlined"
						style={{
							fontSize: "20px",
							marginRight: "0.5rem",
							verticalAlign: "middle",
						}}
					>
						tune
					</span>
					Configuracion de Badges
				</h2>
				<p>
					Define los criterios para mostrar "Novedad" y "Destacado" en las
					tarjetas de recursos
				</p>
			</div>
			{loadState === "error" && (
				<p
					role="alert"
					style={{ margin: "0 0 1rem", color: "var(--color-error)" }}
				>
					No se pudo cargar la configuración de badges.{" "}
					<button
						type="button"
						className="admin-dev-btn"
						onClick={() => setReloadToken((token) => token + 1)}
					>
						Reintentar
					</button>
				</p>
			)}
			<div
				className="admin-dev-tools"
				style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}
			>
				<label
					className="admin-dev-tools-row"
					style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}
				>
					<span className="admin-dev-tools-label">
						Novedad: dias desde creacion
					</span>
					<input
						type="number"
						className="admin-dev-tools-select"
						value={settings.badge_novedad_days}
						onChange={(e) =>
							setSettings({ ...settings, badge_novedad_days: e.target.value })
						}
						disabled={!ready}
						min="1"
						max="365"
						style={{ width: "100%" }}
					/>
				</label>
				<label
					className="admin-dev-tools-row"
					style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}
				>
					<span className="admin-dev-tools-label">
						Destacado: minimo valoraciones
					</span>
					<input
						type="number"
						className="admin-dev-tools-select"
						value={settings.badge_destacado_min_ratings}
						onChange={(e) =>
							setSettings({
								...settings,
								badge_destacado_min_ratings: e.target.value,
							})
						}
						disabled={!ready}
						min="1"
						max="100"
						style={{ width: "100%" }}
					/>
				</label>
				<label
					className="admin-dev-tools-row"
					style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}
				>
					<span className="admin-dev-tools-label">Destacado: media minima</span>
					<input
						type="number"
						className="admin-dev-tools-select"
						value={settings.badge_destacado_min_avg}
						onChange={(e) =>
							setSettings({
								...settings,
								badge_destacado_min_avg: e.target.value,
							})
						}
						disabled={!ready}
						min="1"
						max="5"
						step="0.1"
						style={{ width: "100%" }}
					/>
				</label>
				<label
					className="admin-dev-tools-row"
					style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}
				>
					<span className="admin-dev-tools-label">
						Destacado: minimo favoritos
					</span>
					<input
						type="number"
						className="admin-dev-tools-select"
						value={settings.badge_destacado_min_favorites}
						onChange={(e) =>
							setSettings({
								...settings,
								badge_destacado_min_favorites: e.target.value,
							})
						}
						disabled={!ready}
						min="1"
						max="100"
						style={{ width: "100%" }}
					/>
				</label>
			</div>
			<div
				style={{
					marginTop: "1rem",
					display: "flex",
					alignItems: "center",
					gap: "1rem",
				}}
			>
				<button
					type="button"
					className="admin-dev-btn admin-dev-btn--primary"
					onClick={handleSave}
					disabled={saving || !ready}
				>
					<span className="material-symbols-outlined">save</span>
					{saving ? "Guardando..." : "Guardar cambios"}
				</button>
				{message && (
					<span
						role={message.kind === "error" ? "alert" : "status"}
						style={{
							fontSize: "0.875rem",
							color:
								message.kind === "error"
									? "var(--color-error)"
									: "var(--color-primary)",
						}}
					>
						{message.text}
					</span>
				)}
			</div>
		</div>
	);
}

function DevToolsSection() {
	const [visible, setVisible] = useState(false);
	const [seedCount, setSeedCount] = useState("10");
	const [seedStatus, setSeedStatus] = useState("");
	const [seedBusy, setSeedBusy] = useState(false);

	useEffect(() => {
		const isDev = window.location.hostname === "localhost";
		setVisible(isDev);
	}, []);

	if (!visible) return null;

	async function runSeed(clean: boolean) {
		const msg = clean
			? "¿Borrar recursos generados y crear nuevos?"
			: "¿Generar recursos aleatorios?";
		if (!confirm(msg)) return;
		setSeedBusy(true);
		setSeedStatus("Generando...");
		try {
			const api = await getApiClient();
			const result = await api.seedResources(Number(seedCount), clean);
			setSeedStatus(
				`Creados ${result.count} recursos en ${result.durationMs}ms.`,
			);
		} catch {
			setSeedStatus("Error al generar recursos");
		} finally {
			setSeedBusy(false);
		}
	}

	return (
		<div style={{ marginTop: "2rem" }}>
			<div className="admin-section-header">
				<h2
					style={{
						fontFamily: "var(--font-display)",
						fontSize: "1.25rem",
						fontWeight: 700,
					}}
				>
					<span
						className="material-symbols-outlined"
						style={{
							fontSize: "20px",
							marginRight: "0.5rem",
							verticalAlign: "middle",
						}}
					>
						science
					</span>
					Herramientas de desarrollo
				</h2>
			</div>
			<div className="admin-dev-tools">
				<div className="admin-dev-tools-row">
					{/* #529: el rotulo era un <span> suelto, asi que el select no tenia
					    nombre accesible y axe lo marcaba como defecto serio. Se asocia
					    con aria-labelledby para reutilizar el texto que ya se ve, en vez
					    de repetirlo en un aria-label. */}
					<span className="admin-dev-tools-label" id="admin-seed-count-label">
						Generar recursos de prueba:
					</span>
					<select
						className="admin-dev-tools-select"
						aria-labelledby="admin-seed-count-label"
						value={seedCount}
						onChange={(e) => setSeedCount(e.target.value)}
						disabled={seedBusy}
					>
						<option value="10">10</option>
						<option value="100">100</option>
						<option value="1000">1.000</option>
						<option value="10000">10.000</option>
					</select>
					<button
						type="button"
						className="admin-dev-btn admin-dev-btn--primary"
						onClick={() => runSeed(false)}
						disabled={seedBusy}
					>
						<span className="material-symbols-outlined">play_arrow</span>
						{seedBusy ? "Generando..." : "Ejecutar"}
					</button>
					<button
						type="button"
						className="admin-dev-btn admin-dev-btn--danger"
						onClick={() => runSeed(true)}
						disabled={seedBusy}
					>
						<span className="material-symbols-outlined">delete_sweep</span>
						Limpiar y ejecutar
					</button>
				</div>
				{seedStatus && <div className="admin-dev-status">{seedStatus}</div>}
			</div>
		</div>
	);
}
