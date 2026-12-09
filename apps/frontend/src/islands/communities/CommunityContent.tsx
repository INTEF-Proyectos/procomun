import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import {
	COMMUNITY_CONTENT_PAGE_SIZE,
	totalPages,
} from "../../lib/communities.ts";
import {
	type CommunityResourceItem,
	type CommunityResourcesPage,
	communityApi,
} from "../../lib/community-api.ts";
import { url } from "../../lib/paths.ts";
import { resourceCardMedia } from "../../lib/resource-card-media.ts";
import { resourceTypeLabel } from "../../lib/resource-display.ts";
import { CardTypeMarker } from "../../ui/CardTypeMarker.tsx";
import "../collections/PublicCollectionsIsland.css";
import "../../lib/paraglide-client.ts";
import * as m from "../../paraglide/messages.js";

/** Opciones del filtro por tipo con su recuento (RF-008). */
export function typeFilterOptions(
	typeCounts: CommunityResourcesPage["typeCounts"],
) {
	const total = typeCounts.reduce((sum, row) => sum + row.count, 0);
	return [
		{
			value: "",
			label: m.community_content_all_types({ count: String(total) }),
		},
		...typeCounts.map((row) => ({
			value: row.resourceType,
			label: `${resourceTypeLabel(row.resourceType)} (${row.count})`,
		})),
	];
}

export function CommunityResourceCard({
	resource,
	action,
}: {
	resource: CommunityResourceItem;
	action?: ReactNode;
}) {
	const media = resourceCardMedia(resource);
	return (
		<article className="collection-resource-card">
			{media.kind === "image" ? (
				<div className="col-res-preview">
					<img src={media.url} alt="" />
				</div>
			) : (
				<div className="col-res-preview col-res-preview-empty">
					<CardTypeMarker icon={media.icon} />
				</div>
			)}
			<p className="collection-resource-type">
				{resourceTypeLabel(resource.resourceType)}
			</p>
			<h3>
				<a
					className={action ? undefined : "card-stretched-link"}
					href={url(`recurso?slug=${encodeURIComponent(resource.slug)}`)}
				>
					{resource.title}
				</a>
			</h3>
			{resource.description ? (
				<p>
					{resource.description.length > 180
						? `${resource.description.slice(0, 180)}…`
						: resource.description}
				</p>
			) : null}
			{action ? <div className="community-list-actions">{action}</div> : null}
		</article>
	);
}

/**
 * Contenido de la comunidad: buscador interno, filtro por tipo con su
 * recuento y paginación. `renderAction` añade un botón por recurso (quitar).
 */
export function CommunityContent({
	slug,
	reloadKey = 0,
	renderAction,
	idPrefix = "community-content",
}: {
	slug: string;
	reloadKey?: number;
	renderAction?: (resource: CommunityResourceItem) => ReactNode;
	idPrefix?: string;
}) {
	const [query, setQuery] = useState("");
	const [applied, setApplied] = useState("");
	const [type, setType] = useState("");
	const [page, setPage] = useState(1);
	const [result, setResult] = useState<CommunityResourcesPage | null>(null);
	const [failed, setFailed] = useState(false);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		// reloadKey vuelve a pedir la lista tras enlazar o quitar un recurso.
		void reloadKey;
		let active = true;
		setLoading(true);
		void communityApi
			.resources(slug, {
				q: applied || undefined,
				type: type || undefined,
				limit: COMMUNITY_CONTENT_PAGE_SIZE,
				offset: (page - 1) * COMMUNITY_CONTENT_PAGE_SIZE,
			})
			.then((next) => {
				if (!active) return;
				setResult(next);
				setFailed(false);
			})
			.catch(() => active && setFailed(true))
			.finally(() => active && setLoading(false));
		return () => {
			active = false;
		};
	}, [slug, applied, type, page, reloadKey]);

	const pages = totalPages(result?.total ?? 0, COMMUNITY_CONTENT_PAGE_SIZE);
	return (
		<div>
			<form
				className="community-toolbar"
				onSubmit={(event: FormEvent) => {
					event.preventDefault();
					setApplied(query.trim());
					setPage(1);
				}}
			>
				<div className="community-field">
					<label htmlFor={`${idPrefix}-search`}>
						{m.community_content_search_label()}
					</label>
					<input
						id={`${idPrefix}-search`}
						type="search"
						value={query}
						onChange={(event) => setQuery(event.currentTarget.value)}
					/>
				</div>
				<button
					type="submit"
					className="community-btn community-btn--secondary"
				>
					{m.hero_search_btn()}
				</button>
				<div className="community-field">
					<label htmlFor={`${idPrefix}-type`}>
						{m.community_content_type_label()}
					</label>
					<select
						id={`${idPrefix}-type`}
						value={type}
						onChange={(event) => {
							setType(event.currentTarget.value);
							setPage(1);
						}}
					>
						{typeFilterOptions(result?.typeCounts ?? []).map((option) => (
							<option key={option.value} value={option.value}>
								{option.label}
							</option>
						))}
					</select>
				</div>
			</form>

			<p aria-live="polite" className="community-field-help">
				{loading
					? m.community_loading()
					: failed
						? ""
						: (result?.total ?? 0) === 1
							? m.community_resources_one()
							: m.community_resources_other({
									count: String(result?.total ?? 0),
								})}
			</p>
			{failed ? (
				<p role="alert" className="community-field-error">
					{m.community_content_error()}
				</p>
			) : null}
			{!loading && !failed && result && result.data.length === 0 ? (
				<p>{m.community_content_empty()}</p>
			) : null}
			<div className="collection-resource-grid">
				{(result?.data ?? []).map((resource) => (
					<CommunityResourceCard
						key={resource.id}
						resource={resource}
						action={renderAction?.(resource)}
					/>
				))}
			</div>
			<nav
				className="collections-pagination community-pagination"
				aria-label={m.community_content_pagination()}
				hidden={(result?.total ?? 0) <= COMMUNITY_CONTENT_PAGE_SIZE}
			>
				<button
					type="button"
					disabled={loading || page <= 1}
					onClick={() => setPage(page - 1)}
				>
					{m.community_previous()}
				</button>
				<span>
					{m.community_page_of({ page: String(page), total: String(pages) })}
				</span>
				<button
					type="button"
					disabled={loading || page >= pages}
					onClick={() => setPage(page + 1)}
				>
					{m.community_next()}
				</button>
			</nav>
		</div>
	);
}
