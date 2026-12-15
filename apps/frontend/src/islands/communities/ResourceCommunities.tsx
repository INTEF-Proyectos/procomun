import { useEffect, useState } from "react";
import {
	type CommunitySummary,
	communityApi,
} from "../../lib/community-api.ts";
import { url } from "../../lib/paths.ts";
import "./Communities.css";
import "../../lib/paraglide-client.ts";
import * as m from "../../paraglide/messages.js";

/**
 * «Está en las comunidades…» de la ficha del recurso (#493 F2, Q-1). Solo
 * las públicas y publicadas; sin ninguna no ocupa sitio.
 */
export function ResourceCommunitiesList({
	communities,
}: {
	communities: Pick<CommunitySummary, "id" | "slug" | "title">[];
}) {
	if (communities.length === 0) return null;
	return (
		<div className="meta-section">
			<h3 className="meta-section-title">{m.community_in_communities()}</h3>
			<ul
				className="meta-tags community-chip-list"
				/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- Safari requiere el rol en listas con display flex. */
				role="list"
			>
				{communities.map((community) => (
					<li key={community.id}>
						<a
							className="meta-tag"
							href={url(`comunidades/${encodeURIComponent(community.slug)}`)}
						>
							{community.title}
						</a>
					</li>
				))}
			</ul>
		</div>
	);
}

export function ResourceCommunities({
	resourceSlug,
}: {
	resourceSlug: string;
}) {
	const [communities, setCommunities] = useState<CommunitySummary[]>([]);
	useEffect(() => {
		let active = true;
		void communityApi
			.forResource(resourceSlug)
			.then((result) => active && setCommunities(result.data))
			.catch(() => active && setCommunities([]));
		return () => {
			active = false;
		};
	}, [resourceSlug]);
	return <ResourceCommunitiesList communities={communities} />;
}
