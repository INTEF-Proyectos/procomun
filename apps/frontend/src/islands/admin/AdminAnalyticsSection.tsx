import {
	ALL_RESOURCE_TYPES,
	resourceTypeDisplayName,
} from "@procomun/db/resource-types";
import { VALID_LICENSES } from "@procomun/db/validation";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
	AccountRemovalReportRow,
	AnalyticsReportKind,
	CollectionResourceCountRow,
	CommunityReportRow,
	MostActiveUserReportRow,
	ResourceCountSort,
	ResourceReportRow,
	TagResourceCountRow,
	UserLastAccessReportRow,
	UserRegistrationReportRow,
} from "../../lib/api-client.ts";
import { getApiClient } from "../../lib/get-api-client.ts";
import { communityReportColumns } from "./AdminCommunityReport.tsx";
import {
	COUNT_REPORT_LABELS,
	COUNT_SORT_LABELS,
	type CountReportKind,
	collectionCountColumns,
	type TypeCountTableRow,
	tagCountColumns,
	typeCountColumns,
	typeCountRows,
} from "./AdminResourceCountReport.tsx";
import { AdminTable, type Column } from "./AdminTable.tsx";
import {
	type FilterOptionsPage,
	type FilterOptionsRequest,
	FilterSelect,
} from "./FilterSelect.tsx";

const PAGE_SIZE = 20;

type Tab = "resources" | "users" | "communities" | "counts";
type UserReportKind =
	"registrations" | "last-access" | "most-active" | "removals";
type ReportKind =
	"resources" | "communities" | UserReportKind | CountReportKind;

export interface ReportFilters {
	from: string;
	to: string;
	license: string;
	tag: string;
	collectionId: string;
	resourceType: string;
}

const EMPTY_FILTERS: ReportFilters = {
	from: "",
	to: "",
	license: "",
	tag: "",
	collectionId: "",
	resourceType: "",
};

const USER_REPORT_LABELS: Record<UserReportKind, string> = {
	registrations: "Altas de usuarios",
	"last-access": "Último acceso",
	"most-active": "Usuarios más activos",
	removals: "Bajas de cuentas",
};

/** Solo se envían los filtros con valor; la API ignora los vacíos. */
export function reportQuery(filters: ReportFilters): Record<string, string> {
	return Object.fromEntries(
		Object.entries(filters).filter(([, value]) => value.trim() !== ""),
	);
}

export function formatReportDate(value: string | null | undefined): string {
	if (!value) return "—";
	return new Date(value).toLocaleDateString("es-ES", {
		day: "numeric",
		month: "short",
		year: "numeric",
	});
}

export function resourceColumns(): Column<ResourceReportRow>[] {
	return [
		{
			key: "title",
			label: "Recurso",
			render: (row) => <strong>{row.title}</strong>,
		},
		{ key: "license", label: "Licencia", render: (row) => row.license },
		{
			key: "type",
			label: "Tipo",
			render: (row) => resourceTypeDisplayName(row.resourceType),
		},
		{
			key: "status",
			label: "Estado",
			render: (row) => row.editorialStatus,
		},
		{
			key: "createdAt",
			label: "Alta",
			render: (row) => formatReportDate(row.createdAt),
		},
		{
			key: "views",
			label: "Visitas",
			render: (row) => row.viewCount.toLocaleString("es-ES"),
		},
		{
			key: "lastView",
			label: "Última visita",
			render: (row) => formatReportDate(row.lastViewedAt),
		},
		{
			key: "periodViews",
			label: "Visitas del periodo",
			render: (row) =>
				row.visitsInRange === null
					? "—"
					: row.visitsInRange.toLocaleString("es-ES"),
		},
	];
}

function registrationColumns(): Column<UserRegistrationReportRow>[] {
	return [
		{
			key: "name",
			label: "Usuario",
			render: (row) => <strong>{row.name ?? row.id}</strong>,
		},
		{ key: "role", label: "Rol", render: (row) => row.role },
		{
			key: "createdAt",
			label: "Alta",
			render: (row) => formatReportDate(row.createdAt),
		},
		{
			key: "lastLoginAt",
			label: "Último acceso",
			render: (row) => formatReportDate(row.lastLoginAt),
		},
	];
}

function lastAccessColumns(): Column<UserLastAccessReportRow>[] {
	return [
		{
			key: "name",
			label: "Usuario",
			render: (row) => <strong>{row.name ?? row.id}</strong>,
		},
		{ key: "role", label: "Rol", render: (row) => row.role },
		{
			key: "lastLoginAt",
			label: "Último acceso",
			render: (row) => formatReportDate(row.lastLoginAt),
		},
	];
}

function mostActiveColumns(): Column<MostActiveUserReportRow>[] {
	return [
		{
			key: "name",
			label: "Usuario",
			render: (row) => <strong>{row.name ?? row.id}</strong>,
		},
		{ key: "role", label: "Rol", render: (row) => row.role },
		{
			key: "events",
			label: "Eventos",
			render: (row) => row.activityCount.toLocaleString("es-ES"),
		},
		{
			key: "last",
			label: "Última actividad",
			render: (row) => formatReportDate(row.lastActivityAt),
		},
	];
}

function removalColumns(): Column<AccountRemovalReportRow>[] {
	return [
		{
			key: "requestedAt",
			label: "Fecha de baja",
			render: (row) => formatReportDate(row.requestedAt),
		},
		{ key: "origin", label: "Origen", render: (row) => row.origin },
		{
			key: "resources",
			label: "Recursos",
			render: (row) => row.resourcesChoice ?? "—",
		},
		{
			key: "case",
			label: "Expediente",
			render: (row) => row.caseReference ?? "—",
		},
		{
			key: "purgedAt",
			label: "Purga",
			render: (row) => formatReportDate(row.purgedAt),
		},
	];
}

export function AdminAnalyticsSection() {
	const [tab, setTab] = useState<Tab>("resources");
	const [userKind, setUserKind] = useState<UserReportKind>("registrations");
	const [filters, setFilters] = useState<ReportFilters>(EMPTY_FILTERS);
	const [page, setPage] = useState(1);
	const [total, setTotal] = useState(0);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");

	const [resourceRows, setResourceRows] = useState<ResourceReportRow[]>([]);
	const [registrationRows, setRegistrationRows] = useState<
		UserRegistrationReportRow[]
	>([]);
	const [lastAccessRows, setLastAccessRows] = useState<
		UserLastAccessReportRow[]
	>([]);
	const [mostActiveRows, setMostActiveRows] = useState<
		MostActiveUserReportRow[]
	>([]);
	const [removalRows, setRemovalRows] = useState<AccountRemovalReportRow[]>([]);
	const [countKind, setCountKind] = useState<CountReportKind>("tag-counts");
	const [countSort, setCountSort] = useState<ResourceCountSort>("total");
	const [tagCountRows, setTagCountRows] = useState<TagResourceCountRow[]>([]);
	const [collectionCountRows, setCollectionCountRows] = useState<
		CollectionResourceCountRow[]
	>([]);
	const [typeRows, setTypeRows] = useState<TypeCountTableRow[]>([]);

	const [communityRows, setCommunityRows] = useState<CommunityReportRow[]>([]);

	const report: ReportKind =
		tab === "users" ? userKind : tab === "counts" ? countKind : tab;

	const loadTagOptions = useCallback(
		async ({
			q,
			limit,
			offset,
		}: FilterOptionsRequest): Promise<FilterOptionsPage> => {
			const api = await getApiClient();
			const result = await api.listAdminTags({
				q: q || undefined,
				limit,
				offset,
			});
			return {
				data: result.data.map((tag) => ({
					value: tag.slug,
					label: tag.label,
				})),
				total: result.total,
			};
		},
		[],
	);

	const loadCollectionOptions = useCallback(
		async ({
			q,
			limit,
			offset,
		}: FilterOptionsRequest): Promise<FilterOptionsPage> => {
			const api = await getApiClient();
			const result = await api.listCollections({
				q: q || undefined,
				limit,
				offset,
			});
			return {
				data: result.data.map((collection) => ({
					value: collection.id,
					label: collection.title,
				})),
				total: result.total,
			};
		},
		[],
	);

	// Descarta la respuesta de una consulta anterior: si dos filtros se
	// suceden rápido, la tabla (y lo que se exporta) deben ser los vigentes.
	const requestSeq = useRef(0);

	const load = useCallback(async () => {
		const requestId = ++requestSeq.current;
		setLoading(true);
		setError("");
		const range = {
			from: filters.from || undefined,
			to: filters.to || undefined,
			limit: PAGE_SIZE,
			offset: (page - 1) * PAGE_SIZE,
		};
		const isCurrent = () => requestId === requestSeq.current;
		try {
			const api = await getApiClient();
			if (report === "resources") {
				const result = await api.listResourceReport({
					...range,
					license: filters.license || undefined,
					tag: filters.tag || undefined,
					collectionId: filters.collectionId || undefined,
					resourceType: filters.resourceType || undefined,
				});
				if (!isCurrent()) return;
				setResourceRows(result.data);
				setTotal(result.total);
			} else if (report === "tag-counts") {
				const result = await api.listTagResourceCountReport({
					...range,
					sort: countSort,
				});
				if (!isCurrent()) return;
				setTagCountRows(result.data);
				setTotal(result.total);
			} else if (report === "collection-counts") {
				const result = await api.listCollectionResourceCountReport({
					...range,
					sort: countSort,
				});
				if (!isCurrent()) return;
				setCollectionCountRows(result.data);
				setTotal(result.total);
			} else if (report === "type-counts") {
				const result = await api.getResourceTypeCountReport(range);
				if (!isCurrent()) return;
				setTypeRows(typeCountRows(result));
				setTotal(result.data.length);
			} else if (report === "communities") {
				const result = await api.listCommunityReport(range);
				if (!isCurrent()) return;
				setCommunityRows(result.data);
				setTotal(result.total);
			} else if (report === "registrations") {
				const result = await api.listUserRegistrationsReport(range);
				if (!isCurrent()) return;
				setRegistrationRows(result.data);
				setTotal(result.total);
			} else if (report === "last-access") {
				const result = await api.listUserLastAccessReport(range);
				if (!isCurrent()) return;
				setLastAccessRows(result.data);
				setTotal(result.total);
			} else if (report === "most-active") {
				const result = await api.listMostActiveUsersReport(range);
				if (!isCurrent()) return;
				setMostActiveRows(result.data);
				setTotal(result.total);
			} else {
				const result = await api.listAccountRemovalsReport(range);
				if (!isCurrent()) return;
				setRemovalRows(result.data);
				setTotal(result.total);
			}
		} catch {
			if (!isCurrent()) return;
			setError("No se pudo cargar el informe.");
			setTotal(0);
		} finally {
			if (isCurrent()) setLoading(false);
		}
	}, [report, filters, page, countSort]);

	useEffect(() => {
		void load();
	}, [load]);

	async function exportCsv() {
		try {
			const api = await getApiClient();
			const kind: AnalyticsReportKind = report;
			const { filename, csv } = await api.exportAnalyticsReport(
				kind,
				report === "resources"
					? reportQuery(filters)
					: {
							from: filters.from || undefined,
							to: filters.to || undefined,
							...(tab === "counts" && { sort: countSort }),
						},
			);
			const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
			const href = URL.createObjectURL(blob);
			const link = document.createElement("a");
			link.href = href;
			link.download = filename;
			link.click();
			URL.revokeObjectURL(href);
		} catch {
			setError("No se pudo exportar el informe.");
		}
	}

	function changeTab(next: Tab) {
		setTab(next);
		setPage(1);
	}

	function changeFilter(key: keyof ReportFilters, value: string) {
		setFilters((previous) => ({ ...previous, [key]: value }));
		setPage(1);
	}

	const reportTitle =
		report === "resources"
			? "Recursos"
			: tab === "counts"
				? COUNT_REPORT_LABELS[countKind]
				: tab === "communities"
					? "Contenidos publicados en comunidades"
					: USER_REPORT_LABELS[userKind];

	return (
		<section className="admin-section" aria-labelledby="admin-reports-title">
			<div className="admin-section-header">
				<h1 id="admin-reports-title">Informes</h1>
				<p>
					Consultas y exportaciones de actividad de la plataforma. Solo la
					administración puede verlas.
				</p>
			</div>

			<div className="admin-filter-bar">
				<div className="admin-filter-bar-inner">
					<div className="admin-status-pills">
						<span className="admin-filter-label">Tipo de informe</span>
						<div className="admin-status-pills-inner">
							<button
								type="button"
								className={`admin-status-pill${tab === "resources" ? " admin-status-pill-active" : ""}`}
								onClick={() => changeTab("resources")}
								aria-pressed={tab === "resources"}
							>
								Recursos
							</button>
							<button
								type="button"
								className={`admin-status-pill${tab === "users" ? " admin-status-pill-active" : ""}`}
								onClick={() => changeTab("users")}
								aria-pressed={tab === "users"}
							>
								Usuarios
							</button>
							<button
								type="button"
								className={`admin-status-pill${tab === "counts" ? " admin-status-pill-active" : ""}`}
								onClick={() => changeTab("counts")}
								aria-pressed={tab === "counts"}
							>
								Recuentos
							</button>
							<button
								type="button"
								className={`admin-status-pill${tab === "communities" ? " admin-status-pill-active" : ""}`}
								onClick={() => changeTab("communities")}
								aria-pressed={tab === "communities"}
							>
								Comunidades
							</button>
						</div>
					</div>

					{tab === "users" && (
						<div className="admin-filter-search">
							<label
								className="admin-filter-label"
								htmlFor="analytics-user-report"
							>
								Informe de usuarios
							</label>
							<select
								id="analytics-user-report"
								className="admin-search-input"
								value={userKind}
								onChange={(event) => {
									setUserKind(event.target.value as UserReportKind);
									setPage(1);
								}}
							>
								{Object.entries(USER_REPORT_LABELS).map(([value, label]) => (
									<option key={value} value={value}>
										{label}
									</option>
								))}
							</select>
						</div>
					)}

					{tab === "counts" && (
						<>
							<div className="admin-filter-search">
								<label
									className="admin-filter-label"
									htmlFor="analytics-count-report"
								>
									Recuento
								</label>
								<select
									id="analytics-count-report"
									className="admin-search-input"
									value={countKind}
									onChange={(event) => {
										setCountKind(event.target.value as CountReportKind);
										setPage(1);
									}}
								>
									{Object.entries(COUNT_REPORT_LABELS).map(([value, label]) => (
										<option key={value} value={value}>
											{label}
										</option>
									))}
								</select>
							</div>
							{countKind !== "type-counts" && (
								<div className="admin-filter-search">
									<label
										className="admin-filter-label"
										htmlFor="analytics-count-sort"
									>
										Ordenar por
									</label>
									<select
										id="analytics-count-sort"
										className="admin-search-input"
										value={countSort}
										onChange={(event) => {
											setCountSort(event.target.value as ResourceCountSort);
											setPage(1);
										}}
									>
										{Object.entries(COUNT_SORT_LABELS).map(([value, label]) => (
											<option key={value} value={value}>
												{label}
											</option>
										))}
									</select>
								</div>
							)}
						</>
					)}
				</div>
			</div>

			<div className="admin-filter-bar">
				<div className="admin-filter-bar-inner">
					<div className="admin-filter-search">
						<label className="admin-filter-label" htmlFor="analytics-from">
							Desde
						</label>
						<input
							id="analytics-from"
							type="date"
							className="admin-search-input"
							value={filters.from}
							onChange={(event) => changeFilter("from", event.target.value)}
						/>
					</div>
					<div className="admin-filter-search">
						<label className="admin-filter-label" htmlFor="analytics-to">
							Hasta
						</label>
						<input
							id="analytics-to"
							type="date"
							className="admin-search-input"
							value={filters.to}
							onChange={(event) => changeFilter("to", event.target.value)}
						/>
					</div>

					{tab === "resources" && (
						<>
							<div className="admin-filter-search">
								<label
									className="admin-filter-label"
									htmlFor="analytics-license"
								>
									Licencia
								</label>
								<select
									id="analytics-license"
									className="admin-search-input"
									value={filters.license}
									onChange={(event) =>
										changeFilter("license", event.target.value)
									}
								>
									<option value="">Todas</option>
									{VALID_LICENSES.map((license) => (
										<option key={license} value={license}>
											{license}
										</option>
									))}
								</select>
							</div>
							<div className="admin-filter-search">
								<label className="admin-filter-label" htmlFor="analytics-type">
									Tipo
								</label>
								<select
									id="analytics-type"
									className="admin-search-input"
									value={filters.resourceType}
									onChange={(event) =>
										changeFilter("resourceType", event.target.value)
									}
								>
									<option value="">Todos</option>
									{ALL_RESOURCE_TYPES.map((type) => (
										<option key={type.value} value={type.value}>
											{type.label}
										</option>
									))}
								</select>
							</div>
							<FilterSelect
								id="analytics-tag"
								label="Etiqueta"
								emptyLabel="Todas"
								searchPlaceholder="Buscar etiqueta..."
								value={filters.tag}
								onChange={(value) => changeFilter("tag", value)}
								load={loadTagOptions}
							/>
							<FilterSelect
								id="analytics-collection"
								label="Colección"
								emptyLabel="Todas"
								searchPlaceholder="Buscar colección..."
								value={filters.collectionId}
								onChange={(value) => changeFilter("collectionId", value)}
								load={loadCollectionOptions}
							/>
						</>
					)}

					<button
						type="button"
						className="admin-action-btn admin-action-btn--primary"
						onClick={exportCsv}
					>
						Exportar CSV
					</button>
				</div>
			</div>

			{error && <p role="alert">{error}</p>}

			<h2>{reportTitle}</h2>
			{report === "resources" && (
				<AdminTable
					columns={resourceColumns()}
					data={resourceRows}
					getKey={(row) => row.id}
					loading={loading}
					total={total}
					page={page}
					pageSize={PAGE_SIZE}
					onPageChange={setPage}
				/>
			)}
			{tab === "counts" && (
				<p>
					Cuenta los recursos en todos los estados editoriales, creados en el
					periodo: primero el total y después el desglose por estado. Los
					recursos eliminados no cuentan.
				</p>
			)}
			{report === "tag-counts" && (
				<AdminTable
					columns={tagCountColumns()}
					data={tagCountRows}
					getKey={(row) => row.id}
					loading={loading}
					total={total}
					page={page}
					pageSize={PAGE_SIZE}
					onPageChange={setPage}
				/>
			)}
			{report === "collection-counts" && (
				<AdminTable
					columns={collectionCountColumns()}
					data={collectionCountRows}
					getKey={(row) => row.id}
					loading={loading}
					total={total}
					page={page}
					pageSize={PAGE_SIZE}
					onPageChange={setPage}
				/>
			)}
			{report === "type-counts" && (
				<AdminTable
					columns={typeCountColumns()}
					data={typeRows}
					getKey={(row) =>
						row.isTotal ? "total" : `type-${row.resourceType ?? ""}`
					}
					loading={loading}
				/>
			)}
			{report === "communities" && (
				<>
					<p>
						Recursos publicados enlazados a cada comunidad en el periodo, por la
						fecha en que se enlazaron. Incluye las comunidades en borrador y las
						publicadas, aunque no tengan recursos.
					</p>
					<AdminTable
						columns={communityReportColumns()}
						data={communityRows}
						getKey={(row) => row.id}
						loading={loading}
						total={total}
						page={page}
						pageSize={PAGE_SIZE}
						onPageChange={setPage}
					/>
				</>
			)}
			{report === "registrations" && (
				<AdminTable
					columns={registrationColumns()}
					data={registrationRows}
					getKey={(row) => row.id}
					loading={loading}
					total={total}
					page={page}
					pageSize={PAGE_SIZE}
					onPageChange={setPage}
				/>
			)}
			{report === "last-access" && (
				<AdminTable
					columns={lastAccessColumns()}
					data={lastAccessRows}
					getKey={(row) => row.id}
					loading={loading}
					total={total}
					page={page}
					pageSize={PAGE_SIZE}
					onPageChange={setPage}
				/>
			)}
			{report === "most-active" && (
				<AdminTable
					columns={mostActiveColumns()}
					data={mostActiveRows}
					getKey={(row) => row.id}
					loading={loading}
					total={total}
					page={page}
					pageSize={PAGE_SIZE}
					onPageChange={setPage}
				/>
			)}
			{report === "removals" && (
				<AdminTable
					columns={removalColumns()}
					data={removalRows}
					getKey={(row) => row.id}
					loading={loading}
					total={total}
					page={page}
					pageSize={PAGE_SIZE}
					onPageChange={setPage}
				/>
			)}
		</section>
	);
}
