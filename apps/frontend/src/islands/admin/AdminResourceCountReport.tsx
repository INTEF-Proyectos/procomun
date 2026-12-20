/**
 * Columns of the resource count reports (#774): by tag, by collection and by
 * type. Every report counts all editorial states: the total first, then the
 * published resources and then each other state.
 */
import { RESOURCE_TYPES } from "@procomun/db/resource-types";
import { VALID_STATUSES } from "@procomun/db/validation";
import type {
	CollectionResourceCountRow,
	ResourceCounts,
	ResourceCountSort,
	ResourceTypeCountRow,
	TagResourceCountRow,
} from "../../lib/api-client.ts";
import { EDITORIAL_STATUS_MAP } from "../../lib/types/editorial.ts";
import type { Column } from "./AdminTable.tsx";
import "../../lib/paraglide-client.ts";
import * as m from "../../paraglide/messages.js";

export type CountReportKind =
	"tag-counts" | "collection-counts" | "type-counts";

export const COUNT_REPORT_LABELS: Record<CountReportKind, string> = {
	"tag-counts": "Recursos por etiqueta",
	"collection-counts": "Recursos por colección",
	"type-counts": "Global por tipo",
};

export const COUNT_SORT_LABELS: Record<ResourceCountSort, string> = {
	total: "Total de recursos",
	published: "Recursos publicados",
	name: "Nombre",
};

const COUNT_STATUSES = [
	"published",
	...VALID_STATUSES.filter((status) => status !== "published"),
] as const;

function count(value: number) {
	return value.toLocaleString("es-ES");
}

export function countColumns<T extends ResourceCounts>(): Column<T>[] {
	return [
		{ key: "total", label: "Total", render: (row) => count(row.total) },
		...COUNT_STATUSES.map((status) => ({
			key: status,
			label: EDITORIAL_STATUS_MAP[status].label,
			render: (row: T) => count(row.byStatus[status]),
		})),
	];
}

export function tagCountColumns(): Column<TagResourceCountRow>[] {
	return [
		{
			key: "label",
			label: "Etiqueta",
			render: (row) => <strong>{row.label}</strong>,
		},
		...countColumns<TagResourceCountRow>(),
	];
}

export function collectionCountColumns(): Column<CollectionResourceCountRow>[] {
	return [
		{
			key: "title",
			label: "Colección",
			render: (row) => <strong>{row.title}</strong>,
		},
		{
			key: "visibility",
			label: "Visibilidad",
			render: (row) =>
				row.visibility === "public"
					? m.collection_visibility_public()
					: row.visibility === "private"
						? m.collection_visibility_private()
						: row.visibility,
		},
		{
			key: "editorialStatus",
			label: "Estado de la colección",
			render: (row) =>
				EDITORIAL_STATUS_MAP[
					row.editorialStatus as keyof typeof EDITORIAL_STATUS_MAP
				]?.label ?? row.editorialStatus,
		},
		...countColumns<CollectionResourceCountRow>(),
	];
}

/** Type label from the current catalogue; an unknown stored value as is. */
export function resourceTypeLabel(type: string | null): string {
	if (type === null) return "Sin tipo";
	return RESOURCE_TYPES.find((entry) => entry.value === type)?.label ?? type;
}

/** The type report row; `isTotal` marks the platform total shown first. */
export type TypeCountTableRow = ResourceTypeCountRow & { isTotal?: boolean };

export function typeCountRows(report: {
	data: ResourceTypeCountRow[];
	totals: ResourceCounts;
}): TypeCountTableRow[] {
	return [
		{ ...report.totals, resourceType: null, isTotal: true },
		...report.data,
	];
}

export function typeCountColumns(): Column<TypeCountTableRow>[] {
	return [
		{
			key: "type",
			label: "Tipo",
			render: (row) =>
				row.isTotal ? (
					<strong>Todos los tipos</strong>
				) : (
					resourceTypeLabel(row.resourceType)
				),
		},
		...countColumns<TypeCountTableRow>(),
	];
}
