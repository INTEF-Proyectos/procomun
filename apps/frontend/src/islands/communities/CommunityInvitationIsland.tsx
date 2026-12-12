import { useEffect, useRef, useState } from "react";
import { invitationTokenFromHash } from "../../lib/communities.ts";
import {
	type AccountInvitation,
	CommunityApiError,
	communityApi,
} from "../../lib/community-api.ts";
import { url } from "../../lib/paths.ts";
import {
	apiErrorMessage,
	formatCommunityDate,
	useSessionUser,
	VisibilityBadge,
} from "./CommunityShared.tsx";
import "../collections/PublicCollectionsIsland.css";
import "../../lib/paraglide-client.ts";
import * as m from "../../paraglide/messages.js";

/**
 * El token del enlace se guarda en la pestaña (sessionStorage) mientras se
 * inicia sesión y se quita de la URL: así no queda en el historial ni viaja
 * a ningún servidor en una URL (#551).
 */
const TOKEN_KEY = "procomun:community-invitation";

function readToken(): string | null {
	if (typeof window === "undefined") return null;
	const fromHash = invitationTokenFromHash(window.location.hash);
	try {
		if (fromHash) {
			window.sessionStorage.setItem(TOKEN_KEY, fromHash);
			window.history.replaceState(
				null,
				"",
				window.location.pathname + window.location.search,
			);
			return fromHash;
		}
		return window.sessionStorage.getItem(TOKEN_KEY);
	} catch {
		return fromHash;
	}
}

function forgetToken() {
	try {
		window.sessionStorage.removeItem(TOKEN_KEY);
	} catch {
		// Sin almacenamiento no hay nada que borrar.
	}
}

export type InvitationPhase =
	| { kind: "loading" }
	| { kind: "no-token" }
	| { kind: "signed-out" }
	| { kind: "invalid" }
	| { kind: "ready"; invitation: AccountInvitation }
	| { kind: "done"; accepted: boolean; slug: string; title: string };

export function InvitationView({
	phase,
	busy,
	error,
	onRespond,
}: {
	phase: InvitationPhase;
	busy: boolean;
	error: string;
	onRespond: (action: "accept" | "decline") => void;
}) {
	const headingRef = useRef<HTMLHeadingElement>(null);
	useEffect(() => {
		if (phase.kind === "done") headingRef.current?.focus();
	}, [phase.kind]);

	switch (phase.kind) {
		case "loading":
			return <p aria-live="polite">{m.community_loading()}</p>;
		case "no-token":
		case "invalid":
			return (
				<div className="community-notice community-notice--error" role="alert">
					<p>
						{m.community_invitation_invalid()}{" "}
						<a href={url("perfil?tab=communities")}>
							{m.community_my_communities()}
						</a>
					</p>
				</div>
			);
		case "signed-out":
			return (
				<div className="community-notice">
					<p>
						{m.community_invitation_signin()}{" "}
						<a
							href={`${url("login")}?volver=${encodeURIComponent(
								"/comunidades/invitacion",
							)}`}
						>
							{m.nav_login()}
						</a>
					</p>
				</div>
			);
		case "done":
			return (
				<div>
					<h2 ref={headingRef} tabIndex={-1}>
						{phase.accepted
							? m.community_invitation_accepted({ title: phase.title })
							: m.community_invitation_declined({ title: phase.title })}
					</h2>
					<a
						className="community-btn"
						href={url(
							phase.accepted ? `comunidades/${phase.slug}` : "comunidades",
						)}
					>
						{phase.accepted
							? m.community_go_to_community()
							: m.community_back_to_list()}
					</a>
				</div>
			);
		case "ready": {
			const { invitation } = phase;
			return (
				<div>
					<h2>{invitation.community.title}</h2>
					<p>
						<VisibilityBadge visibility={invitation.community.visibility} />
					</p>
					<p>
						{invitation.invitedByName
							? m.community_invitation_from({ name: invitation.invitedByName })
							: m.community_invitation_generic()}{" "}
						{m.community_invitation_expires({
							date: formatCommunityDate(invitation.expiresAt),
						})}
					</p>
					<div className="community-actions">
						<button
							type="button"
							className="community-btn"
							disabled={busy}
							onClick={() => onRespond("accept")}
						>
							{m.community_accept_invitation()}
						</button>
						<button
							type="button"
							className="community-btn community-btn--secondary"
							disabled={busy}
							onClick={() => onRespond("decline")}
						>
							{m.community_decline()}
						</button>
					</div>
					<p
						role="alert"
						className={error ? "community-field-error" : undefined}
					>
						{error}
					</p>
				</div>
			);
		}
	}
}

export function CommunityInvitationIsland() {
	const session = useSessionUser();
	const [token] = useState(readToken);
	const [phase, setPhase] = useState<InvitationPhase>({ kind: "loading" });
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");

	useEffect(() => {
		if (!session.loaded) return;
		if (!token) {
			setPhase({ kind: "no-token" });
			return;
		}
		if (!session.user) {
			setPhase({ kind: "signed-out" });
			return;
		}
		let active = true;
		void communityApi
			.invitationByToken(token)
			.then((invitation) => active && setPhase({ kind: "ready", invitation }))
			.catch(() => active && setPhase({ kind: "invalid" }));
		return () => {
			active = false;
		};
	}, [session.loaded, session.user, token]);

	async function respond(action: "accept" | "decline") {
		if (!token || phase.kind !== "ready") return;
		setBusy(true);
		setError("");
		try {
			const result = await communityApi.respondInvitationByToken(token, action);
			forgetToken();
			setPhase({
				kind: "done",
				accepted: action === "accept",
				slug: result.slug,
				title: phase.invitation.community.title,
			});
		} catch (caught) {
			if (caught instanceof CommunityApiError && caught.status === 404) {
				forgetToken();
				setPhase({ kind: "invalid" });
			} else {
				setError(apiErrorMessage(caught));
			}
		} finally {
			setBusy(false);
		}
	}

	return (
		<section className="collections-shell">
			<header className="collections-hero">
				<p className="collections-eyebrow">{m.community_list_eyebrow()}</p>
				<h1>{m.community_invitation_title()}</h1>
			</header>
			<div className="community-section">
				<InvitationView
					phase={phase}
					busy={busy}
					error={error}
					onRespond={(action) => void respond(action)}
				/>
			</div>
		</section>
	);
}
