import { useEffect, useState } from "react";
import type { SessionUser } from "../../lib/api-client.ts";
import {
	CommunityApiError,
	type CommunityStatus,
	type CommunityVisibility,
} from "../../lib/community-api.ts";
import { getApiClient } from "../../lib/get-api-client.ts";
import { getCurrentLocale } from "../../lib/paths.ts";
import "../../lib/paraglide-client.ts";
import * as m from "../../paraglide/messages.js";
import "./Communities.css";

/** Modalidad con icono y texto: nunca solo el color (WCAG 1.4.1). */
export function VisibilityBadge({
	visibility,
}: {
	visibility: CommunityVisibility;
}) {
	const isPrivate = visibility === "private";
	return (
		<span
			className={`community-badge community-badge--${isPrivate ? "private" : "public"}`}
		>
			<span className="material-symbols-outlined" aria-hidden="true">
				{isPrivate ? "lock" : "public"}
			</span>
			{isPrivate
				? m.community_visibility_private()
				: m.community_visibility_public()}
		</span>
	);
}

export function communityStatusLabel(status: CommunityStatus | string) {
	switch (status) {
		case "pending":
			return m.community_status_pending();
		case "rejected":
			return m.community_status_rejected();
		case "draft":
			return m.community_status_draft();
		default:
			return m.community_status_published();
	}
}

export function StatusBadge({ status }: { status: CommunityStatus | string }) {
	return (
		<span className={`community-badge community-badge--status-${status}`}>
			{communityStatusLabel(status)}
		</span>
	);
}

export function communityRoleLabel(role: string | null | undefined) {
	return role === "admin"
		? m.community_role_admin()
		: m.community_role_member();
}

/** Portada: la imagen si la hay; si no, un fondo del tema sin texto. */
export function CommunityCover({
	url,
	className = "",
}: {
	url: string | null | undefined;
	className?: string;
}) {
	return (
		<div
			className={`community-cover ${className}`.trim()}
			style={url ? { backgroundImage: `url("${url}")` } : undefined}
			aria-hidden="true"
		/>
	);
}

/** Mensaje para la persona: el de la API (p. ej. un 409) o uno genérico. */
export function apiErrorMessage(error: unknown): string {
	if (error instanceof CommunityApiError) {
		const reasons = error.details
			.map((detail) => detail.message)
			.filter((reason): reason is string => !!reason);
		if (reasons.length) return reasons.join(" ");
		if (error.status === 401) return m.community_error_signed_out();
		if (error.status === 403) return m.community_error_forbidden();
		return error.message;
	}
	return m.community_error_generic();
}

export function formatCommunityDate(value: string | null | undefined) {
	if (!value) return "";
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return "";
	return date.toLocaleDateString(getCurrentLocale(), {
		day: "numeric",
		month: "long",
		year: "numeric",
	});
}

/** Sesión actual; `loaded` distingue «sin sesión» de «aún cargando». */
export function useSessionUser() {
	const [state, setState] = useState<{
		loaded: boolean;
		user: SessionUser | null;
	}>({ loaded: false, user: null });
	useEffect(() => {
		let active = true;
		void getApiClient()
			.then((api) => api.getSession())
			.then((session) => {
				if (active) setState({ loaded: true, user: session?.user ?? null });
			})
			.catch(() => {
				if (active) setState({ loaded: true, user: null });
			});
		return () => {
			active = false;
		};
	}, []);
	return state;
}
