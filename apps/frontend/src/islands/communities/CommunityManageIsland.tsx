import { type ReactNode, useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import {
	type CommunityDetail,
	type CommunityInvitation,
	type CommunityJoinRequest,
	type CommunityMember,
	type CommunityRole,
	communityApi,
} from "../../lib/community-api.ts";
import { url } from "../../lib/paths.ts";
import { ConfirmDialog } from "../shared/ConfirmDialog.tsx";
import { ContentPanel } from "./CommunityContent.tsx";
import { CommunityInviteForm } from "./CommunityDetailIsland.tsx";
import { CommunityForm, initialFromDetail } from "./CommunityForm.tsx";
import {
	communityRoleLabel,
	formatCommunityDate,
	SectionFeedback,
	StatusBadge,
	useSectionAction,
	useSessionUser,
	VisibilityBadge,
} from "./CommunityShared.tsx";
import "../collections/PublicCollectionsIsland.css";
import "../../lib/paraglide-client.ts";
import * as m from "../../paraglide/messages.js";

function ManageSection({
	id,
	title,
	children,
}: {
	id: string;
	title: string;
	children: ReactNode;
}) {
	return (
		<section className="community-section" aria-labelledby={id}>
			<h2 id={id}>{title}</h2>
			{children}
		</section>
	);
}

/** Publicar un borrador o despublicar (Q-7). */
export function PublicationControl({
	detail,
	onChanged,
}: {
	detail: CommunityDetail;
	onChanged: () => Promise<void>;
}) {
	const { feedback, busy, feedbackRef, run } = useSectionAction();
	const [confirm, setConfirm] = useState(false);
	const published = detail.status === "published";
	return (
		<>
			<p>
				{published
					? m.community_manage_published_help()
					: m.community_manage_draft_help()}
			</p>
			<button
				type="button"
				className={`community-btn${published ? " community-btn--danger" : ""}`}
				disabled={busy}
				onClick={() =>
					published
						? setConfirm(true)
						: void run(async () => {
								await communityApi.setStatus(detail.slug, "published");
								await onChanged();
							}, m.community_manage_published_ok())
				}
			>
				{published ? m.community_unpublish() : m.community_publish()}
			</button>
			<SectionFeedback feedback={feedback} feedbackRef={feedbackRef} />
			<ConfirmDialog
				open={confirm}
				title={m.community_unpublish()}
				message={m.community_unpublish_confirm()}
				confirmLabel={m.community_unpublish()}
				cancelLabel={m.community_cancel()}
				busyLabel={m.community_working()}
				onCancel={() => setConfirm(false)}
				onConfirm={() => {
					setConfirm(false);
					void run(async () => {
						await communityApi.setStatus(detail.slug, "draft");
						await onChanged();
					}, m.community_manage_unpublished_ok());
				}}
			/>
		</>
	);
}

/** Bandeja de solicitudes de ingreso (F3): aceptar o rechazar. */
export function JoinRequestsPanel({
	slug,
	requests,
	onChanged,
}: {
	slug: string;
	requests: CommunityJoinRequest[] | null;
	onChanged: () => Promise<void>;
}) {
	const { feedback, busy, feedbackRef, run } = useSectionAction();
	return (
		<>
			{requests === null ? (
				<p aria-live="polite">{m.community_loading()}</p>
			) : requests.length === 0 ? (
				<p>{m.community_join_requests_empty()}</p>
			) : (
				<ul className="community-list">
					{requests.map((request) => {
						const name = request.name ?? m.community_unnamed();
						return (
							<li key={request.id} className="community-list-item">
								<div>
									<strong>{name}</strong>
									<p>{formatCommunityDate(request.createdAt)}</p>
									{request.message ? (
										<p>
											{m.community_join_request_message()}: {request.message}
										</p>
									) : null}
								</div>
								<div className="community-list-actions">
									<button
										type="button"
										className="community-btn"
										disabled={busy}
										aria-label={m.community_accept_named({ name })}
										onClick={() =>
											void run(async () => {
												await communityApi.decideJoinRequest(
													slug,
													request.id,
													"accept",
												);
												await onChanged();
											}, m.community_join_accepted({ name }))
										}
									>
										{m.community_accept()}
									</button>
									<button
										type="button"
										className="community-btn community-btn--danger"
										disabled={busy}
										aria-label={m.community_reject_named({ name })}
										onClick={() =>
											void run(async () => {
												await communityApi.decideJoinRequest(
													slug,
													request.id,
													"reject",
												);
												await onChanged();
											}, m.community_join_rejected({ name }))
										}
									>
										{m.community_reject()}
									</button>
								</div>
							</li>
						);
					})}
				</ul>
			)}
			<SectionFeedback feedback={feedback} feedbackRef={feedbackRef} />
		</>
	);
}

/** Invitaciones pendientes con su correo: solo para quien gestiona. */
export function InvitationsPanel({
	slug,
	invitations,
	onChanged,
}: {
	slug: string;
	invitations: CommunityInvitation[] | null;
	onChanged: () => Promise<void>;
}) {
	const { feedback, busy, feedbackRef, run } = useSectionAction();
	return (
		<>
			<h3>{m.community_invitations_pending()}</h3>
			{invitations === null ? (
				<p aria-live="polite">{m.community_loading()}</p>
			) : invitations.length === 0 ? (
				<p>{m.community_invitations_empty()}</p>
			) : (
				<ul className="community-list">
					{invitations.map((invitation) => (
						<li key={invitation.id} className="community-list-item">
							<div>
								<strong>{invitation.email}</strong>
								<p>
									{m.community_invitation_expires({
										date: formatCommunityDate(invitation.expiresAt),
									})}
									{invitation.invitedByName
										? ` · ${m.community_invited_by({ name: invitation.invitedByName })}`
										: ""}
								</p>
							</div>
							<button
								type="button"
								className="community-btn community-btn--danger"
								disabled={busy}
								aria-label={m.community_revoke_named({
									email: invitation.email,
								})}
								onClick={() =>
									void run(async () => {
										await communityApi.revokeInvitation(slug, invitation.id);
										await onChanged();
									}, m.community_invitation_revoked())
								}
							>
								{m.community_revoke()}
							</button>
						</li>
					))}
				</ul>
			)}
			<SectionFeedback feedback={feedback} feedbackRef={feedbackRef} />
		</>
	);
}

/** Miembros: nombrar o retirar administradores y expulsar (RF-017). */
export function MembersPanel({
	slug,
	members,
	currentUserId,
	onChanged,
}: {
	slug: string;
	members: CommunityMember[] | null;
	currentUserId: string | null;
	onChanged: () => Promise<void>;
}) {
	const { feedback, busy, feedbackRef, run } = useSectionAction();
	const [expel, setExpel] = useState<CommunityMember | null>(null);

	function changeRole(member: CommunityMember, role: CommunityRole) {
		const name = member.name ?? m.community_unnamed();
		void run(
			async () => {
				await communityApi.setMemberRole(slug, member.id, role);
				await onChanged();
			},
			role === "admin"
				? m.community_promoted({ name })
				: m.community_demoted({ name }),
		);
	}

	return (
		<>
			{members === null ? (
				<p aria-live="polite">{m.community_loading()}</p>
			) : (
				<ul className="community-list">
					{members.map((member) => {
						const name = member.name ?? m.community_unnamed();
						const isSelf = member.id === currentUserId;
						return (
							<li key={member.id} className="community-list-item">
								<div>
									<strong>{name}</strong>
									{isSelf ? ` (${m.community_you()})` : ""}
									<p>
										<span className="community-badge">
											{communityRoleLabel(member.role)}
										</span>
									</p>
								</div>
								<div className="community-list-actions">
									{member.role === "admin" ? (
										<button
											type="button"
											className="community-btn community-btn--secondary"
											disabled={busy}
											aria-label={m.community_demote_named({ name })}
											onClick={() => changeRole(member, "member")}
										>
											{m.community_demote()}
										</button>
									) : (
										<button
											type="button"
											className="community-btn community-btn--secondary"
											disabled={busy}
											aria-label={m.community_promote_named({ name })}
											onClick={() => changeRole(member, "admin")}
										>
											{m.community_promote()}
										</button>
									)}
									{isSelf ? null : (
										<button
											type="button"
											className="community-btn community-btn--danger"
											disabled={busy}
											aria-label={m.community_expel_named({ name })}
											onClick={() => setExpel(member)}
										>
											{m.community_expel()}
										</button>
									)}
								</div>
							</li>
						);
					})}
				</ul>
			)}
			<SectionFeedback feedback={feedback} feedbackRef={feedbackRef} />
			<ConfirmDialog
				open={!!expel}
				title={m.community_expel()}
				message={m.community_expel_confirm({
					name: expel?.name ?? m.community_unnamed(),
				})}
				confirmLabel={m.community_expel()}
				cancelLabel={m.community_cancel()}
				busyLabel={m.community_working()}
				onCancel={() => setExpel(null)}
				onConfirm={() => {
					const target = expel;
					setExpel(null);
					if (!target) return;
					void run(
						async () => {
							await communityApi.removeMember(slug, target.id);
							await onChanged();
						},
						m.community_expelled({
							name: target.name ?? m.community_unnamed(),
						}),
					);
				}}
			/>
		</>
	);
}

export function CommunityManageIsland() {
	const { slug = "" } = useParams<{ slug: string }>();
	const session = useSessionUser();
	const [detail, setDetail] = useState<CommunityDetail | null | undefined>(
		undefined,
	);
	const [requests, setRequests] = useState<CommunityJoinRequest[] | null>(null);
	const [invitations, setInvitations] = useState<CommunityInvitation[] | null>(
		null,
	);
	const [offset, setOffset] = useState(0);
	const [members, setMembers] = useState<Awaited<
		ReturnType<typeof communityApi.members>
	> | null>(null);

	const loadDetail = useCallback(async () => {
		setDetail(await communityApi.get(slug).catch(() => null));
	}, [slug]);

	const loadLists = useCallback(async () => {
		const [nextRequests, nextInvitations] = await Promise.all([
			communityApi.joinRequests(slug).catch(() => ({ data: [] })),
			communityApi.invitations(slug).catch(() => ({ data: [] })),
		]);
		setRequests(nextRequests.data);
		setInvitations(nextInvitations.data);
	}, [slug]);

	const [membersFailed, setMembersFailed] = useState(false);
	const reloadAll = useCallback(async () => {
		await Promise.all([loadDetail(), loadLists()]);
	}, [loadDetail, loadLists]);

	useEffect(() => {
		if (!session.loaded) return;
		void loadDetail();
	}, [session.loaded, loadDetail]);

	const canManage =
		!!detail?.viewer.canManage &&
		(detail.status === "published" || detail.status === "draft");
	useEffect(() => {
		if (canManage) void loadLists();
	}, [canManage, loadLists]);

	const managed = canManage ? detail : null;
	useEffect(() => {
		if (!managed) return;
		setMembersFailed(false);
		let active = true;
		setMembers(null);
		communityApi
			.members(managed.slug, { limit: 100, offset })
			.then((page) => {
				if (!active) return;
				if (!page.data.length && offset > 0)
					setOffset(Math.max(0, offset - page.limit));
				else setMembers(page);
			})
			.catch(() => {
				if (active) setMembersFailed(true);
			});
		return () => {
			active = false;
		};
	}, [managed, offset]);
	if (!session.loaded || detail === undefined) {
		return (
			<section className="collections-shell">
				<p aria-live="polite">{m.community_loading()}</p>
			</section>
		);
	}
	if (!detail || !canManage) {
		return (
			<section className="collections-shell">
				<div className="community-notice community-notice--error" role="alert">
					<p>
						{session.user
							? m.community_manage_forbidden()
							: m.community_signin_required()}{" "}
						<a
							href={url(detail ? `comunidades/${detail.slug}` : "comunidades")}
						>
							{m.community_back()}
						</a>
					</p>
				</div>
			</section>
		);
	}

	return (
		<CommunityManageView
			detail={detail}
			currentUserId={session.user?.id ?? null}
			requests={requests}
			invitations={invitations}
			members={members?.data ?? null}
			membersFailed={membersFailed}
			memberPage={members ? { ...members, onOffset: setOffset } : undefined}
			onDetailChanged={reloadAll}
			onListsChanged={reloadAll}
		/>
	);
}

/** Panel de gestión sin carga: se prueba con datos fijos. */
export function CommunityManageView({
	detail,
	currentUserId,
	requests,
	invitations,
	membersFailed,
	memberPage,
	members,
	onDetailChanged,
	onListsChanged,
}: {
	detail: CommunityDetail;
	currentUserId: string | null;
	requests: CommunityJoinRequest[] | null;
	invitations: CommunityInvitation[] | null;
	membersFailed?: boolean;
	memberPage?: {
		limit: number;
		offset: number;
		total: number;
		onOffset: (offset: number) => void;
	};
	members: CommunityMember[] | null;
	onDetailChanged: () => Promise<void>;
	onListsChanged: () => Promise<void>;
}) {
	return (
		<section className="collections-shell">
			<div className="collection-detail-toolbar">
				<a
					href={url(`comunidades/${detail.slug}`)}
					className="collections-back-link"
				>
					{m.community_back_to_page()}
				</a>
			</div>
			<header className="collections-hero">
				<p className="collections-eyebrow">{m.community_manage()}</p>
				<h1>{detail.title}</h1>
				<div className="community-actions">
					<VisibilityBadge visibility={detail.visibility} />
					<StatusBadge status={detail.status} />
				</div>
			</header>

			<nav
				aria-label={m.community_manage_sections()}
				className="community-section"
			>
				<ul className="community-chip-list">
					<li>
						<a href="#community-manage-publication">
							{m.community_manage_publication()}
						</a>
					</li>
					<li>
						<a href="#community-manage-metadata">
							{m.community_manage_metadata()}
						</a>
					</li>
					<li>
						<a href="#community-manage-requests">
							{m.community_join_requests_title()}
							{requests?.length ? ` (${requests.length})` : ""}
						</a>
					</li>
					<li>
						<a href="#community-manage-invitations">
							{m.community_invite_title()}
						</a>
					</li>
					<li>
						<a href="#community-manage-members">
							{m.community_members_title()}
						</a>
					</li>
					<li>
						<a href="#community-manage-content">
							{m.community_content_title()}
						</a>
					</li>
				</ul>
			</nav>

			<ManageSection
				id="community-manage-publication"
				title={m.community_manage_publication()}
			>
				<PublicationControl detail={detail} onChanged={onDetailChanged} />
			</ManageSection>

			<ManageSection
				id="community-manage-metadata"
				title={m.community_manage_metadata()}
			>
				<CommunityForm
					key={detail.id}
					idPrefix="community-manage"
					initial={initialFromDetail(detail)}
					slugEditable={false}
					submitLabel={m.community_save()}
					onSubmit={async (payload) => {
						await communityApi.update(detail.slug, payload);
						await onDetailChanged();
						return m.community_saved();
					}}
				/>
			</ManageSection>

			<ManageSection
				id="community-manage-requests"
				title={m.community_join_requests_title()}
			>
				<JoinRequestsPanel
					slug={detail.slug}
					requests={requests}
					onChanged={onListsChanged}
				/>
			</ManageSection>

			<ManageSection
				id="community-manage-invitations"
				title={m.community_invite_title()}
			>
				<CommunityInviteForm
					slug={detail.slug}
					onInvited={() => void onListsChanged()}
				/>
				<InvitationsPanel
					slug={detail.slug}
					invitations={invitations}
					onChanged={onListsChanged}
				/>
			</ManageSection>

			<ManageSection
				id="community-manage-members"
				title={m.community_members_title()}
			>
				{membersFailed ? (
					<p role="alert">{m.community_members_error()}</p>
				) : (
					<MembersPanel
						slug={detail.slug}
						members={members}
						currentUserId={currentUserId}
						onChanged={onListsChanged}
					/>
				)}
				{memberPage && memberPage.total > memberPage.limit ? (
					<nav
						className="collections-pagination community-pagination"
						aria-label={m.community_members_title()}
					>
						<button
							type="button"
							disabled={!memberPage.offset}
							onClick={() =>
								memberPage.onOffset(
									Math.max(0, memberPage.offset - memberPage.limit),
								)
							}
						>
							{m.community_previous()}
						</button>
						<span>
							{m.community_page_of({
								page: String(
									1 + Math.floor(memberPage.offset / memberPage.limit),
								),
								total: String(Math.ceil(memberPage.total / memberPage.limit)),
							})}
						</span>
						<button
							type="button"
							disabled={
								memberPage.offset + memberPage.limit >= memberPage.total
							}
							onClick={() =>
								memberPage.onOffset(memberPage.offset + memberPage.limit)
							}
						>
							{m.community_next()}
						</button>
					</nav>
				) : null}
			</ManageSection>
			<ManageSection
				id="community-manage-content"
				title={m.community_content_title()}
			>
				<ContentPanel slug={detail.slug} />
			</ManageSection>
		</section>
	);
}
