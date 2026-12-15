import { type FormEvent, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
	activeCommunityFilters,
	COMMUNITIES_PAGE_SIZE,
	type CommunityListState,
	communityListQuery,
	communityListSearch,
	readCommunityListState,
	totalPages,
} from "../../lib/communities.ts";
import {
	type CommunitySummary,
	communityApi,
} from "../../lib/community-api.ts";
import { url } from "../../lib/paths.ts";
import { KeywordCatalogField } from "../resources/KeywordCatalogField.tsx";
import {
	CommunityCover,
	useSessionUser,
	VisibilityBadge,
} from "./CommunityShared.tsx";
import "../collections/PublicCollectionsIsland.css";
import "../../lib/paraglide-client.ts";
import * as m from "../../paraglide/messages.js";

function truncate(text: string, max: number) {
	return text.length <= max ? text : `${text.slice(0, max)}…`;
}

export function communitiesCountLabel(total: number) {
	return total === 1
		? m.community_count_one()
		: m.community_count_other({ count: String(total) });
}

/** Tarjeta del listado: el título se estira a toda ella (sin enlaces anidados). */
export function CommunityCard({ community }: { community: CommunitySummary }) {
	const admins = community.admins
		.map((admin) => admin.name)
		.filter((name): name is string => !!name);
	return (
		<article className="community-card">
			<CommunityCover url={community.coverImageUrl} />
			<div className="community-card-body">
				<VisibilityBadge visibility={community.visibility} />
				<h3>
					<a
						className="community-card-stretched"
						href={url(`comunidades/${community.slug}`)}
					>
						{community.title}
					</a>
				</h3>
				<p>{truncate(community.description ?? "", 180)}</p>
				<ul
					className="community-card-meta"
					/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- Safari requiere el rol en listas con display flex. */
					role="list"
				>
					<li>
						<span className="material-symbols-outlined" aria-hidden="true">
							group
						</span>
						{community.memberCount === 1
							? m.community_members_one()
							: m.community_members_other({
									count: String(community.memberCount),
								})}
					</li>
					<li>
						<span className="material-symbols-outlined" aria-hidden="true">
							library_books
						</span>
						{community.resourceCount === 1
							? m.community_resources_one()
							: m.community_resources_other({
									count: String(community.resourceCount),
								})}
					</li>
					{admins.length > 0 ? (
						<li>
							{m.community_admins_label()}: {admins.join(", ")}
						</li>
					) : null}
				</ul>
			</div>
		</article>
	);
}

export function CommunitiesListView({
	state,
	query,
	onQueryChange,
	onSearch,
	onChange,
	onClear,
	loading,
	error,
	communities,
	total,
	signedIn,
	adminName,
	tagLabel,
	onTagLabel,
	searchRef,
}: {
	state: CommunityListState;
	query: string;
	onQueryChange: (value: string) => void;
	onSearch: () => void;
	onChange: (next: Partial<CommunityListState>, push?: boolean) => void;
	onClear: () => void;
	loading: boolean;
	error: string;
	communities: CommunitySummary[];
	total: number;
	signedIn: boolean;
	adminName: string | null;
	tagLabel: string | null;
	onTagLabel: (label: string | null) => void;
	searchRef?: React.Ref<HTMLInputElement>;
}) {
	const pages = totalPages(total, COMMUNITIES_PAGE_SIZE);
	const activeFilters = activeCommunityFilters(state);
	return (
		<section className="collections-shell">
			<header className="collections-hero">
				<p className="collections-eyebrow">{m.community_list_eyebrow()}</p>
				<h1>{m.community_list_title()}</h1>
				<p>{m.community_list_intro()}</p>
				<search>
					<form
						className="collections-search"
						onSubmit={(event: FormEvent) => {
							event.preventDefault();
							onSearch();
						}}
					>
						<input
							ref={searchRef}
							type="search"
							placeholder={m.community_search_placeholder()}
							aria-label={m.community_search_label()}
							value={query}
							onChange={(event) => onQueryChange(event.currentTarget.value)}
						/>
						<button type="submit">{m.hero_search_btn()}</button>
					</form>
				</search>
				<div className="community-actions">
					<a
						className="community-btn community-btn--secondary"
						href={url(signedIn ? "comunidades/nueva" : "login")}
					>
						<span className="material-symbols-outlined" aria-hidden="true">
							add
						</span>
						{m.community_request_new()}
					</a>
				</div>
			</header>

			<details className="collections-filters" open={activeFilters > 0}>
				<summary>
					<span>{m.catalog_advanced_filters()}</span>
					{activeFilters > 0 ? (
						<span className="collections-filters-count">
							{activeFilters === 1
								? m.collections_filters_active_one()
								: m.collections_filters_active_other({
										count: String(activeFilters),
									})}
						</span>
					) : null}
				</summary>
				<div className="community-filters-row">
					<div className="community-field">
						<label htmlFor="community-filter-visibility">
							{m.community_visibility_label()}
						</label>
						<select
							id="community-filter-visibility"
							value={state.visibility}
							onChange={(event) =>
								onChange({
									visibility: event.currentTarget
										.value as CommunityListState["visibility"],
								})
							}
						>
							<option value="">{m.community_visibility_all()}</option>
							<option value="public">{m.community_visibility_public()}</option>
							<option value="private">
								{m.community_visibility_private()}
							</option>
						</select>
					</div>
					<div className="community-field">
						<label htmlFor="community-filter-from">
							{m.community_filter_from()}
						</label>
						<input
							id="community-filter-from"
							type="date"
							value={state.from}
							max={state.to || undefined}
							onChange={(event) =>
								onChange({ from: event.currentTarget.value })
							}
						/>
					</div>
					<div className="community-field">
						<label htmlFor="community-filter-to">
							{m.community_filter_to()}
						</label>
						<input
							id="community-filter-to"
							type="date"
							value={state.to}
							min={state.from || undefined}
							onChange={(event) => onChange({ to: event.currentTarget.value })}
						/>
					</div>
					<div className="filter-group">
						<KeywordCatalogField
							id="community-filter-tag"
							filter
							includeTags={false}
							selected={
								state.tag
									? [
											{
												id: state.tag,
												slug: state.tag,
												label: tagLabel ?? state.tag,
											},
										]
									: []
							}
							onChange={(next) => {
								const tag = next.at(-1);
								onTagLabel(tag?.label ?? null);
								onChange({ tag: tag?.slug ?? "" });
							}}
						/>
					</div>
				</div>
				{state.admin ? (
					<p className="community-field-help">
						{m.community_filter_admin({
							name: adminName ?? m.community_filter_admin_unknown(),
						})}{" "}
						<button
							type="button"
							className="community-btn community-btn--secondary"
							onClick={() => onChange({ admin: "" })}
						>
							{m.community_filter_admin_remove()}
						</button>
					</p>
				) : null}
			</details>
			{activeFilters > 0 || state.query ? (
				<button
					type="button"
					className="clear-btn collections-filters-clear"
					onClick={onClear}
				>
					{m.catalog_clear_filters()}
				</button>
			) : null}

			<section
				className="collection-list-section"
				aria-labelledby="communities-results-title"
			>
				<div className="collections-section-head">
					<div>
						<p className="collections-eyebrow">{m.community_results()}</p>
						<h2 id="communities-results-title" aria-live="polite">
							{loading ? m.community_loading() : communitiesCountLabel(total)}
						</h2>
					</div>
				</div>
				{error ? (
					<p
						className="collections-feedback collections-feedback-error"
						role="alert"
					>
						{error}
					</p>
				) : null}
				<div className="collection-card-grid">
					{communities.map((community) => (
						<CommunityCard key={community.id} community={community} />
					))}
				</div>
				{!loading && !communities.length && !error ? (
					<p className="collections-feedback">{m.community_list_empty()}</p>
				) : null}
				<nav
					className="collections-pagination community-pagination"
					aria-label={m.community_pagination()}
					hidden={total <= COMMUNITIES_PAGE_SIZE}
				>
					<button
						type="button"
						disabled={loading || state.page <= 1}
						onClick={() => onChange({ page: state.page - 1 }, true)}
					>
						{m.community_previous()}
					</button>
					<span>
						{m.community_page_of({
							page: String(state.page),
							total: String(pages),
						})}
					</span>
					<button
						type="button"
						disabled={loading || state.page >= pages}
						onClick={() => onChange({ page: state.page + 1 }, true)}
					>
						{m.community_next()}
					</button>
				</nav>
			</section>
		</section>
	);
}

export function CommunitiesListIsland() {
	const location = useLocation();
	const navigate = useNavigate();
	const state = readCommunityListState(location.search);
	const search = communityListSearch(state);
	const [query, setQuery] = useState(state.query);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [communities, setCommunities] = useState<CommunitySummary[]>([]);
	const [total, setTotal] = useState(0);
	const [tagLabel, setTagLabel] = useState<string | null>(null);
	const searchRef = useRef<HTMLInputElement>(null);
	const session = useSessionUser();

	// El texto del buscador sigue a la URL (atrás, enlaces de etiqueta…).
	useEffect(() => {
		setQuery(readCommunityListState(search).query);
	}, [search]);

	useEffect(() => {
		let active = true;
		const current = readCommunityListState(search);
		setLoading(true);
		setError("");
		void communityApi
			.list(communityListQuery(current))
			.then((result) => {
				if (!active) return;
				setCommunities(result.data);
				setTotal(result.total);
			})
			.catch(() => {
				if (!active) return;
				setCommunities([]);
				setTotal(0);
				setError(m.community_list_error());
			})
			.finally(() => {
				if (active) setLoading(false);
			});
		return () => {
			active = false;
		};
	}, [search]);

	function go(next: CommunityListState, push = false) {
		navigate(
			{ pathname: location.pathname, search: communityListSearch(next) },
			{ replace: !push },
		);
	}

	const adminName =
		communities
			.flatMap((community) => community.admins)
			.find((admin) => admin.id === state.admin)?.name ?? null;

	return (
		<CommunitiesListView
			state={state}
			query={query}
			onQueryChange={setQuery}
			onSearch={() => go({ ...state, query: query.trim(), page: 1 }, true)}
			onChange={(next, push) =>
				go(
					{
						...state,
						query: query.trim(),
						...next,
						page: next.page ?? 1,
					},
					push,
				)
			}
			onClear={() => {
				setQuery("");
				go(readCommunityListState(""));
				searchRef.current?.focus();
			}}
			loading={loading}
			error={error}
			communities={communities}
			total={total}
			signedIn={!!session.user}
			adminName={adminName}
			tagLabel={tagLabel}
			onTagLabel={setTagLabel}
			searchRef={searchRef}
		/>
	);
}
