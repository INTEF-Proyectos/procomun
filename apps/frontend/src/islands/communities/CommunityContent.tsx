import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import type { Resource } from "../../lib/api-client.ts";
import {
	COMMUNITY_CONTENT_PAGE_SIZE,
	totalPages,
} from "../../lib/communities.ts";
import {
	type CommunityResourceItem,
	type CommunityResourcesPage,
	communityApi,
} from "../../lib/community-api.ts";
import { getApiClient } from "../../lib/get-api-client.ts";
import { url } from "../../lib/paths.ts";
import { resourceCardMedia } from "../../lib/resource-card-media.ts";
import { resourceTypeLabel } from "../../lib/resource-display.ts";
import { CardTypeMarker } from "../../ui/CardTypeMarker.tsx";
import { SectionFeedback, useSectionAction } from "./CommunityShared.tsx";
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
				// Si al quitar recursos o filtrar baja el total, la página actual
				// puede dejar de existir: vuelve a la última válida.
				const last = totalPages(next.total, COMMUNITY_CONTENT_PAGE_SIZE);
				if (page > last) {
					setPage(last);
					return;
				}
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

/** Enlazar recursos publicados del catálogo y quitar los enlazados. */
export function ContentPanel({
	slug,
	memberId,
}: {
	slug: string;
	memberId?: string;
}) {
	const { feedback, busy, feedbackRef, run } = useSectionAction();
	const [query, setQuery] = useState("");
	const [results, setResults] = useState<Resource[] | null>(null);
	const [reloadKey, setReloadKey] = useState(0);

	async function search(event: FormEvent) {
		event.preventDefault();
		const q = query.trim();
		if (!q) return;
		try {
			const api = await getApiClient();
			const found = memberId
				? await api.listMyResources({ q, limit: 8, status: "published" })
				: await api.listResources({ q, limit: 8 });
			setResults(found.data);
		} catch {
			setResults([]);
		}
	}

	return (
		<>
			<h3>{m.community_link_title()}</h3>
			<form className="community-toolbar" onSubmit={search}>
				<div className="community-field">
					<label htmlFor="community-link-search">
						{m.community_link_search_label()}
					</label>
					<input
						id="community-link-search"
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
			</form>
			{results ? (
				<div aria-live="polite">
					{results.length === 0 ? (
						<p>{m.community_link_no_results()}</p>
					) : (
						<ul className="community-list">
							{results.map((resource) => (
								<li key={resource.id} className="community-list-item">
									<div>
										<strong>{resource.title}</strong>
										<p>{resourceTypeLabel(resource.resourceType)}</p>
									</div>
									<button
										type="button"
										className="community-btn"
										disabled={busy}
										aria-label={m.community_link_named({
											title: resource.title,
										})}
										onClick={() =>
											void run(
												async () => {
													await communityApi.linkResource(slug, resource.id);
													setReloadKey((key) => key + 1);
												},
												m.community_linked({ title: resource.title }),
											)
										}
									>
										{m.community_link()}
									</button>
								</li>
							))}
						</ul>
					)}
				</div>
			) : null}
			<SectionFeedback feedback={feedback} feedbackRef={feedbackRef} />
			<h3>{m.community_linked_title()}</h3>
			<CommunityContent
				slug={slug}
				idPrefix="community-manage-content"
				reloadKey={reloadKey}
				renderAction={(resource) =>
					memberId && resource.addedBy !== memberId ? null : (
						<button
							type="button"
							className="community-btn community-btn--danger"
							disabled={busy}
							aria-label={m.community_unlink_named({ title: resource.title })}
							onClick={() =>
								void run(
									async () => {
										await communityApi.unlinkResource(slug, resource.id);
										setReloadKey((key) => key + 1);
									},
									m.community_unlinked({ title: resource.title }),
								)
							}
						>
							{m.community_unlink()}
						</button>
					)
				}
			/>
		</>
	);
}
