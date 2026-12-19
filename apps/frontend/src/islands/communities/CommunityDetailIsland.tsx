import {
	type FormEvent,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { useParams } from "react-router-dom";
import { communityActions } from "../../lib/communities.ts";
import {
	type CommunityDetail,
	type CommunityMember,
	communityApi,
} from "../../lib/community-api.ts";
import {
	classificationLineText,
	formatEducationalClassifications,
} from "../../lib/educational-classification.ts";
import { url } from "../../lib/paths.ts";
import { trackViewOnce } from "../../lib/view-tracking.ts";
import { ConfirmDialog } from "../shared/ConfirmDialog.tsx";
import { CommunityContent, ContentPanel } from "./CommunityContent.tsx";
import {
	apiErrorMessage,
	CommunityCover,
	communityRoleLabel,
	formatCommunityDate,
	StatusBadge,
	useSessionUser,
	VisibilityBadge,
} from "./CommunityShared.tsx";
import "../collections/PublicCollectionsIsland.css";
import "../../lib/paraglide-client.ts";
import * as m from "../../paraglide/messages.js";

type Feedback = { message: string; error: boolean };

/** Botones de pertenencia: salen del bloque `viewer` de la API. */
export function CommunityMembershipActions({
	detail,
	signedIn,
	currentUserId,
	onChanged,
}: {
	detail: CommunityDetail;
	signedIn: boolean;
	currentUserId: string | null;
	onChanged: () => Promise<void> | void;
}) {
	const actions = communityActions(detail, signedIn);
	const [joinOpen, setJoinOpen] = useState(false);
	const [message, setMessage] = useState("");
	const [busy, setBusy] = useState(false);
	const [confirmLeave, setConfirmLeave] = useState(false);
	const [feedback, setFeedback] = useState<Feedback>({
		message: "",
		error: false,
	});
	const feedbackRef = useRef<HTMLDivElement>(null);
	const messageRef = useRef<HTMLTextAreaElement>(null);

	useEffect(() => {
		if (joinOpen) messageRef.current?.focus();
	}, [joinOpen]);

	async function run(action: () => Promise<unknown>, success: string) {
		setBusy(true);
		try {
			await action();
			setFeedback({ message: success, error: false });
			setJoinOpen(false);
			setMessage("");
			await onChanged();
		} catch (error) {
			setFeedback({ message: apiErrorMessage(error), error: true });
		} finally {
			setBusy(false);
			// El botón pulsado desaparece: el foco va al aviso del resultado.
			feedbackRef.current?.focus();
		}
	}

	const loginHref = `${url("login")}?volver=${encodeURIComponent(
		`/comunidades/${detail.slug}`,
	)}`;

	return (
		<div className="community-actions-block">
			<div className="community-actions">
				{actions.signInToJoin ? (
					<a className="community-btn" href={loginHref}>
						{m.community_signin_to_join()}
					</a>
				) : null}
				{actions.requestJoin && !joinOpen ? (
					<button
						type="button"
						className="community-btn"
						onClick={() => setJoinOpen(true)}
						aria-expanded={false}
						aria-controls="community-join-form"
					>
						{m.community_request_join()}
					</button>
				) : null}
				{actions.withdrawRequest ? (
					<>
						<p className="community-field-help">{m.community_join_pending()}</p>
						<button
							type="button"
							className="community-btn community-btn--secondary"
							disabled={busy}
							onClick={() =>
								void run(
									() => communityApi.withdrawMembership(detail.slug),
									m.community_join_withdrawn(),
								)
							}
						>
							{m.community_withdraw_request()}
						</button>
					</>
				) : null}
				{actions.manage ? (
					<a
						className="community-btn"
						href={url(`comunidades/${detail.slug}/gestionar`)}
					>
						<span className="material-symbols-outlined" aria-hidden="true">
							settings
						</span>
						{m.community_manage()}
					</a>
				) : null}
				{actions.editRequest ? (
					<a
						className="community-btn"
						href={url(
							`comunidades/nueva?editar=${encodeURIComponent(detail.slug)}`,
						)}
					>
						{m.community_edit_request()}
					</a>
				) : null}
				{actions.leave && currentUserId ? (
					<button
						type="button"
						className="community-btn community-btn--danger"
						disabled={busy}
						onClick={() => setConfirmLeave(true)}
					>
						{m.community_leave()}
					</button>
				) : null}
			</div>

			{actions.requestJoin && joinOpen ? (
				<form
					id="community-join-form"
					className="community-form"
					onSubmit={(event: FormEvent) => {
						event.preventDefault();
						void run(
							() => communityApi.requestMembership(detail.slug, message),
							m.community_join_requested(),
						);
					}}
				>
					<div className="community-field">
						<label htmlFor="community-join-message">
							{m.community_join_message_label()}
						</label>
						<textarea
							id="community-join-message"
							ref={messageRef}
							rows={3}
							maxLength={1000}
							value={message}
							aria-describedby="community-join-message-help"
							onChange={(event) => setMessage(event.currentTarget.value)}
						/>
						<p
							id="community-join-message-help"
							className="community-field-help"
						>
							{m.community_join_message_help()}
						</p>
					</div>
					<div className="community-actions">
						<button type="submit" className="community-btn" disabled={busy}>
							{m.community_request_join_send()}
						</button>
						<button
							type="button"
							className="community-btn community-btn--secondary"
							onClick={() => setJoinOpen(false)}
						>
							{m.community_cancel()}
						</button>
					</div>
				</form>
			) : null}

			<div
				ref={feedbackRef}
				tabIndex={-1}
				role={feedback.error ? "alert" : "status"}
				aria-live={feedback.error ? "assertive" : "polite"}
				className={
					feedback.message
						? `community-notice${feedback.error ? " community-notice--error" : ""}`
						: undefined
				}
			>
				{feedback.message}
			</div>

			<ConfirmDialog
				open={confirmLeave}
				title={m.community_leave()}
				message={m.community_leave_confirm({ title: detail.title })}
				confirmLabel={m.community_leave()}
				cancelLabel={m.community_cancel()}
				busyLabel={m.community_working()}
				busy={busy}
				onCancel={() => setConfirmLeave(false)}
				onConfirm={() => {
					setConfirmLeave(false);
					if (!currentUserId) return;
					void run(
						() => communityApi.removeMember(detail.slug, currentUserId),
						m.community_left(),
					);
				}}
			/>
		</div>
	);
}

/**
 * Invitar por correo (Q-4): administradores de la comunidad y `admin`; en una
 * pública publicada, también sus miembros.
 */
export function CommunityInviteForm({
	slug,
	onInvited,
}: {
	slug: string;
	onInvited?: () => void;
}) {
	const [email, setEmail] = useState("");
	const [busy, setBusy] = useState(false);
	const [feedback, setFeedback] = useState<Feedback>({
		message: "",
		error: false,
	});
	const inputRef = useRef<HTMLInputElement>(null);

	async function submit(event: FormEvent) {
		event.preventDefault();
		const value = email.trim();
		if (!value || !inputRef.current?.checkValidity()) {
			setFeedback({ message: m.community_invite_invalid(), error: true });
			inputRef.current?.focus();
			return;
		}
		setBusy(true);
		try {
			await communityApi.invite(slug, value);
			setEmail("");
			// La respuesta es la misma exista o no la cuenta (F3).
			setFeedback({ message: m.community_invite_sent(), error: false });
			onInvited?.();
		} catch (error) {
			setFeedback({ message: apiErrorMessage(error), error: true });
		} finally {
			setBusy(false);
			inputRef.current?.focus();
		}
	}

	return (
		<form className="community-form" onSubmit={submit} noValidate>
			<div className="community-field">
				<label htmlFor={`community-invite-${slug}`}>
					{m.community_invite_label()}
				</label>
				<input
					ref={inputRef}
					id={`community-invite-${slug}`}
					type="email"
					autoComplete="off"
					required
					value={email}
					aria-invalid={feedback.error || undefined}
					aria-describedby={`community-invite-${slug}-help community-invite-${slug}-feedback`}
					onChange={(event) => setEmail(event.currentTarget.value)}
				/>
				<p
					id={`community-invite-${slug}-help`}
					className="community-field-help"
				>
					{m.community_invite_help()}
				</p>
			</div>
			<div>
				<button type="submit" className="community-btn" disabled={busy}>
					{m.community_invite_send()}
				</button>
			</div>
			<p
				id={`community-invite-${slug}-feedback`}
				role={feedback.error ? "alert" : "status"}
				className={
					feedback.error ? "community-field-error" : "community-field-help"
				}
			>
				{feedback.message}
			</p>
		</form>
	);
}

/** Lista nominal: solo para miembros y `admin` (Q-3). */
function CommunityMembersList({ slug }: { slug: string }) {
	const [members, setMembers] = useState<CommunityMember[] | null>(null);
	const [total, setTotal] = useState(0);
	const [failed, setFailed] = useState(false);

	useEffect(() => {
		let active = true;
		void communityApi
			.members(slug, { limit: 100 })
			.then((result) => {
				if (!active) return;
				setMembers(result.data);
				setTotal(result.total);
			})
			.catch(() => active && setFailed(true));
		return () => {
			active = false;
		};
	}, [slug]);

	if (failed) return <p role="alert">{m.community_members_error()}</p>;
	if (!members) return <p aria-live="polite">{m.community_loading()}</p>;
	return (
		<>
			<ul className="community-list">
				{members.map((member) => (
					<li key={member.id} className="community-list-item">
						<span>{member.name ?? m.community_unnamed()}</span>
						<span className="community-badge">
							{communityRoleLabel(member.role)}
						</span>
					</li>
				))}
			</ul>
			{total > members.length ? (
				<p className="community-field-help">
					{m.community_members_more({ count: String(total - members.length) })}
				</p>
			) : null}
		</>
	);
}

/** Ficha sin estado de carga: se prueba con distintos `viewer`. */
export function CommunityDetailView({
	detail,
	signedIn,
	currentUserId,
	onChanged,
}: {
	detail: CommunityDetail;
	signedIn: boolean;
	currentUserId: string | null;
	onChanged: () => Promise<void> | void;
}) {
	const date = formatCommunityDate(detail.publishedAt ?? detail.createdAt);
	const educational = formatEducationalClassifications(
		detail.educationalAreas ?? [],
	)
		.map(classificationLineText)
		.join("; ");
	const admins = detail.admins.filter((admin) => admin.name);
	const visits =
		detail.viewCount === 1
			? m.detail_views_one()
			: m.detail_views_other({ count: String(detail.viewCount ?? 0) });

	return (
		<section className="collections-shell">
			<div className="collection-detail-toolbar">
				<a href={url("comunidades")} className="collections-back-link">
					{m.community_back_to_list()}
				</a>
			</div>

			<header className="community-hero">
				<CommunityCover url={detail.coverImageUrl} />
				<div>
					<div className="community-actions">
						<VisibilityBadge visibility={detail.visibility} />
						{detail.status !== "published" ? (
							<StatusBadge status={detail.status} />
						) : null}
					</div>
					<h1>{detail.title}</h1>
					<p className="community-hero-description">{detail.description}</p>
					<ul
						className="community-meta-list"
						/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- Safari requiere el rol en listas con display flex. */
						role="list"
						aria-label={m.community_meta_label()}
					>
						{date ? (
							<li>
								<span className="material-symbols-outlined" aria-hidden="true">
									event
								</span>
								{m.community_created_on({ date })}
							</li>
						) : null}
						{detail.createdByName ? (
							<li>
								<span className="material-symbols-outlined" aria-hidden="true">
									person
								</span>
								{m.community_created_by({ name: detail.createdByName })}
							</li>
						) : null}
						<li>
							<span className="material-symbols-outlined" aria-hidden="true">
								group
							</span>
							{detail.memberCount === 1
								? m.community_members_one()
								: m.community_members_other({
										count: String(detail.memberCount),
									})}
						</li>
						<li>
							<span className="material-symbols-outlined" aria-hidden="true">
								library_books
							</span>
							{detail.resourceCount === 1
								? m.community_resources_one()
								: m.community_resources_other({
										count: String(detail.resourceCount),
									})}
						</li>
						{detail.status === "published" ? (
							<li>
								<span className="material-symbols-outlined" aria-hidden="true">
									visibility
								</span>
								{visits}
							</li>
						) : null}
					</ul>
					<CommunityMembershipActions
						detail={detail}
						signedIn={signedIn}
						currentUserId={currentUserId}
						onChanged={onChanged}
					/>
				</div>
			</header>

			{detail.status === "pending" ? (
				<div className="community-notice" role="status">
					<p>{m.community_request_pending_notice()}</p>
				</div>
			) : null}
			{detail.status === "rejected" ? (
				<div className="community-notice community-notice--error">
					<p>
						<strong>{m.community_request_rejected_notice()}</strong>{" "}
						{detail.rejectionReason
							? m.community_rejection_reason({
									reason: detail.rejectionReason,
								})
							: null}
					</p>
				</div>
			) : null}
			{detail.status === "draft" ? (
				<div className="community-notice">
					<p>{m.community_draft_notice()}</p>
				</div>
			) : null}

			<section
				className="community-section"
				aria-labelledby="community-about-title"
			>
				<h2 id="community-about-title">{m.community_about()}</h2>
				<dl className="community-metadata">
					{admins.length > 0 ? (
						<div>
							<dt>{m.community_admins_label()}</dt>
							<dd>
								<ul className="community-chip-list">
									{admins.map((admin) => (
										<li key={admin.id}>
											<a
												href={url(
													`comunidades?admin=${encodeURIComponent(admin.id)}`,
												)}
												aria-label={m.community_admin_filter_link({
													name: admin.name ?? "",
												})}
											>
												{admin.name}
											</a>
										</li>
									))}
								</ul>
							</dd>
						</div>
					) : null}
					{detail.tags.length > 0 ? (
						<div>
							<dt>{m.collection_detail_keywords()}</dt>
							<dd>
								<ul className="community-chip-list">
									{detail.tags.map((tag) => (
										<li key={tag.id}>
											<a
												className="meta-tag"
												href={url(
													`comunidades?tag=${encodeURIComponent(tag.slug)}`,
												)}
											>
												{tag.label}
											</a>
										</li>
									))}
								</ul>
							</dd>
						</div>
					) : null}
					{detail.knowledgeAreas.length > 0 ? (
						<div>
							<dt>{m.knowledge_areas_label()}</dt>
							<dd>
								{detail.knowledgeAreas.map((area) => area.label).join(", ")}
							</dd>
						</div>
					) : null}
					{educational ? (
						<div>
							<dt>{m.collection_detail_educational()}</dt>
							<dd>{educational}</dd>
						</div>
					) : null}
				</dl>
			</section>

			{detail.viewer.canInvite ? (
				<section
					className="community-section"
					aria-labelledby="community-invite-title"
				>
					<h2 id="community-invite-title">{m.community_invite_title()}</h2>
					<CommunityInviteForm slug={detail.slug} />
				</section>
			) : null}

			<section
				className="community-section"
				aria-labelledby="community-content-title"
			>
				<h2 id="community-content-title">{m.community_content_title()}</h2>
				{detail.viewer.canViewContent ? (
					detail.viewer.role === "member" &&
					currentUserId &&
					detail.status === "published" ? (
						<ContentPanel slug={detail.slug} memberId={currentUserId} />
					) : (
						<CommunityContent slug={detail.slug} />
					)
				) : (
					<div className="community-notice">
						<span className="material-symbols-outlined" aria-hidden="true">
							lock
						</span>
						<p>
							{m.community_private_content()}{" "}
							{signedIn
								? m.community_private_content_join()
								: m.community_private_content_signin()}
						</p>
					</div>
				)}
			</section>

			{detail.viewer.canViewMembers ? (
				<section
					className="community-section"
					aria-labelledby="community-members-title"
				>
					<h2 id="community-members-title">{m.community_members_title()}</h2>
					<CommunityMembersList slug={detail.slug} />
				</section>
			) : null}
		</section>
	);
}

export function CommunityDetailIsland() {
	const { slug = "" } = useParams<{ slug: string }>();
	const session = useSessionUser();
	const [detail, setDetail] = useState<CommunityDetail | null | undefined>(
		undefined,
	);
	const [failed, setFailed] = useState(false);

	const load = useCallback(async () => {
		try {
			setDetail(await communityApi.get(slug));
		} catch {
			setFailed(true);
			setDetail(null);
		}
	}, [slug]);

	// Se recarga al cambiar la sesión: el bloque `viewer` depende de ella.
	useEffect(() => {
		if (!session.loaded) return;
		void load();
	}, [load, session.loaded]);

	const visibleSlug = detail?.status === "published" ? detail.slug : null;
	useEffect(() => {
		if (!visibleSlug) return;
		let active = true;
		void trackViewOnce(`community:${visibleSlug}`, (_, sessionId) =>
			communityApi.trackView(visibleSlug, sessionId),
		).then((viewCount) => {
			if (!active || viewCount === null) return;
			setDetail((current) =>
				current?.slug === visibleSlug ? { ...current, viewCount } : current,
			);
		});
		return () => {
			active = false;
		};
	}, [visibleSlug]);

	useEffect(() => {
		if (detail?.title) document.title = `${detail.title} · Procomún`;
	}, [detail?.title]);

	if (detail === undefined) {
		return (
			<section className="collections-shell">
				<p aria-live="polite">{m.community_loading()}</p>
			</section>
		);
	}
	if (detail === null) {
		return (
			<section className="collections-shell">
				<div className="community-notice community-notice--error" role="alert">
					<p>
						{failed ? m.community_load_error() : m.community_not_found()}{" "}
						<a href={url("comunidades")}>{m.community_back_to_list()}</a>
					</p>
				</div>
			</section>
		);
	}
	return (
		<CommunityDetailView
			detail={detail}
			signedIn={!!session.user}
			currentUserId={session.user?.id ?? null}
			onChanged={load}
		/>
	);
}
