import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { type CommunityDetail, communityApi } from "../../lib/community-api.ts";
import { url } from "../../lib/paths.ts";
import { CommunityForm, initialFromDetail } from "./CommunityForm.tsx";
import { StatusBadge, useSessionUser } from "./CommunityShared.tsx";
import "../collections/PublicCollectionsIsland.css";
import "../../lib/paraglide-client.ts";
import * as m from "../../paraglide/messages.js";

function SignInNotice({ returnPath }: { returnPath: string }) {
	return (
		<div className="community-notice">
			<p>
				{m.community_signin_required()}{" "}
				<a href={`${url("login")}?volver=${encodeURIComponent(returnPath)}`}>
					{m.nav_login()}
				</a>
			</p>
		</div>
	);
}

/** Confirmación tras enviar: la solicitud queda pendiente de revisión. */
export function CommunityRequestSent({ slug }: { slug: string }) {
	const headingRef = useRef<HTMLHeadingElement>(null);
	useEffect(() => headingRef.current?.focus(), []);
	return (
		<section className="community-section" aria-labelledby="community-sent">
			<h2 id="community-sent" ref={headingRef} tabIndex={-1}>
				{m.community_request_sent_title()}
			</h2>
			<p>{m.community_request_sent_body()}</p>
			<div className="community-actions">
				<a className="community-btn" href={url("perfil?tab=communities")}>
					{m.community_my_communities()}
				</a>
				<a
					className="community-btn community-btn--secondary"
					href={url(`comunidades/${slug}`)}
				>
					{m.community_view_request()}
				</a>
			</div>
		</section>
	);
}

/** Corregir una solicitud pendiente o rechazada (Q-6). */
export function CommunityRequestEditor({
	detail,
	onSaved,
}: {
	detail: CommunityDetail;
	onSaved: (slug: string) => void;
}) {
	const rejected = detail.status === "rejected";
	// El alias que confirma el servidor manda sobre la ficha: tras un PATCH
	// correcto su recarga puede seguir pendiente y `detail.slug` todavía sería
	// el anterior, así que el siguiente guardado acabaría en un 404 (#734).
	const slugRef = useRef(detail.slug);
	return (
		<>
			<div className="community-actions">
				<StatusBadge status={detail.status} />
			</div>
			{rejected ? (
				<div className="community-notice community-notice--error">
					<p>
						<strong>{m.community_request_rejected_notice()}</strong>{" "}
						{detail.rejectionReason
							? m.community_rejection_reason({ reason: detail.rejectionReason })
							: null}
					</p>
				</div>
			) : (
				<div className="community-notice">
					<p>{m.community_request_pending_notice()}</p>
				</div>
			)}
			<CommunityForm
				idPrefix="community-edit-request"
				initial={initialFromDetail(detail)}
				slugEditable
				submitLabel={
					rejected ? m.community_resubmit() : m.community_save_request()
				}
				onSubmit={async (payload) => {
					const updated = await communityApi.update(slugRef.current, payload);
					slugRef.current = updated.slug;
					if (rejected) {
						try {
							await communityApi.resubmit(updated.slug);
						} catch (error) {
							// El alias ya está guardado: el formulario y la URL pasan a
							// él aunque falle el reenvío, para poder reintentarlo.
							onSaved(updated.slug);
							throw error;
						}
					}
					onSaved(updated.slug);
					return rejected
						? m.community_request_resubmitted()
						: m.community_request_saved();
				}}
			/>
		</>
	);
}

export function CommunityRequestIsland() {
	const location = useLocation();
	const editSlug = new URLSearchParams(location.search).get("editar");
	const session = useSessionUser();
	const [sentSlug, setSentSlug] = useState<string | null>(null);
	const [detail, setDetail] = useState<CommunityDetail | null | undefined>(
		editSlug ? undefined : null,
	);

	useEffect(() => {
		if (!editSlug || !session.user) return;
		let active = true;
		void communityApi
			.get(editSlug)
			.then((loaded) => active && setDetail(loaded))
			.catch(() => active && setDetail(null));
		return () => {
			active = false;
		};
	}, [editSlug, session.user]);

	const returnPath = `/comunidades/nueva${location.search}`;
	let body: React.ReactNode;
	if (!session.loaded) {
		body = <p aria-live="polite">{m.community_loading()}</p>;
	} else if (!session.user) {
		body = <SignInNotice returnPath={returnPath} />;
	} else if (sentSlug) {
		body = <CommunityRequestSent slug={sentSlug} />;
	} else if (editSlug) {
		if (detail === undefined) {
			body = <p aria-live="polite">{m.community_loading()}</p>;
		} else if (!detail?.viewer.canEditRequest) {
			body = (
				<div className="community-notice community-notice--error" role="alert">
					<p>{m.community_request_not_editable()}</p>
				</div>
			);
		} else {
			body = (
				<CommunityRequestEditor
					key={detail.id}
					detail={detail}
					onSaved={(slug) => {
						if (slug !== detail.slug) {
							window.history.replaceState(
								null,
								"",
								url(`comunidades/nueva?editar=${encodeURIComponent(slug)}`),
							);
						}
						// El alias o el estado pueden haber cambiado: el siguiente
						// guardado usa la ficha nueva.
						void communityApi
							.get(slug)
							.then((loaded) => loaded && setDetail(loaded))
							.catch(() => {});
					}}
				/>
			);
		}
	} else {
		body = (
			<CommunityForm
				idPrefix="community-request"
				initial={initialFromDetail(null)}
				slugEditable
				submitLabel={m.community_send_request()}
				onSubmit={async (payload) => {
					const created = await communityApi.create(payload);
					setSentSlug(created.slug);
					return m.community_request_sent_title();
				}}
			/>
		);
	}

	return (
		<section className="collections-shell">
			<header className="collections-hero">
				<p className="collections-eyebrow">{m.community_list_eyebrow()}</p>
				<h1>
					{editSlug ? m.community_edit_request() : m.community_request_new()}
				</h1>
				<p>{m.community_request_intro()}</p>
			</header>
			<div className="community-section">{body}</div>
		</section>
	);
}
