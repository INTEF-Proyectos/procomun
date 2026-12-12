import { useCallback, useEffect, useRef, useState } from "react";
import {
	type AccountInvitation,
	communityApi,
	type MyCommunities,
} from "../../lib/community-api.ts";
import { url } from "../../lib/paths.ts";
import {
	apiErrorMessage,
	communityRoleLabel,
	formatCommunityDate,
	StatusBadge,
	VisibilityBadge,
} from "./CommunityShared.tsx";
import "../../lib/paraglide-client.ts";
import * as m from "../../paraglide/messages.js";

type Feedback = { message: string; error: boolean };

/** «Mis comunidades» del perfil, con datos ya cargados (se prueba así). */
export function MyCommunitiesView({
	data,
	invitations,
	busy,
	onRespond,
	onWithdraw,
}: {
	data: MyCommunities;
	invitations: AccountInvitation[];
	busy: boolean;
	onRespond: (
		invitation: AccountInvitation,
		action: "accept" | "decline",
	) => void;
	onWithdraw: (slug: string, title: string) => void;
}) {
	return (
		<>
			<div className="community-actions">
				<a className="community-btn" href={url("comunidades/nueva")}>
					<span className="material-symbols-outlined" aria-hidden="true">
						add
					</span>
					{m.community_request_new()}
				</a>
				<a
					className="community-btn community-btn--secondary"
					href={url("comunidades")}
				>
					{m.community_explore()}
				</a>
			</div>

			<section aria-labelledby="my-communities-invitations">
				<h3 id="my-communities-invitations">{m.community_my_invitations()}</h3>
				{invitations.length === 0 ? (
					<p>{m.community_my_invitations_empty()}</p>
				) : (
					<ul className="community-list">
						{invitations.map((invitation) => (
							<li key={invitation.id} className="community-list-item">
								<div>
									<a href={url(`comunidades/${invitation.community.slug}`)}>
										<strong>{invitation.community.title}</strong>
									</a>{" "}
									<VisibilityBadge
										visibility={invitation.community.visibility}
									/>
									<p>
										{invitation.invitedByName
											? `${m.community_invited_by({ name: invitation.invitedByName })} · `
											: ""}
										{m.community_invitation_expires({
											date: formatCommunityDate(invitation.expiresAt),
										})}
									</p>
								</div>
								<div className="community-list-actions">
									<button
										type="button"
										className="community-btn"
										disabled={busy}
										aria-label={m.community_accept_invitation_named({
											title: invitation.community.title,
										})}
										onClick={() => onRespond(invitation, "accept")}
									>
										{m.community_accept()}
									</button>
									<button
										type="button"
										className="community-btn community-btn--secondary"
										disabled={busy}
										aria-label={m.community_decline_invitation_named({
											title: invitation.community.title,
										})}
										onClick={() => onRespond(invitation, "decline")}
									>
										{m.community_decline()}
									</button>
								</div>
							</li>
						))}
					</ul>
				)}
			</section>

			<section aria-labelledby="my-communities-memberships">
				<h3 id="my-communities-memberships">{m.community_my_memberships()}</h3>
				{data.memberships.length === 0 ? (
					<p>{m.community_my_memberships_empty()}</p>
				) : (
					<ul className="community-list">
						{data.memberships.map((community) => (
							<li key={community.id} className="community-list-item">
								<div>
									<a href={url(`comunidades/${community.slug}`)}>
										<strong>{community.title}</strong>
									</a>
									<p>
										<span className="community-badge">
											{communityRoleLabel(community.role)}
										</span>{" "}
										<VisibilityBadge visibility={community.visibility} />{" "}
										{community.status !== "published" ? (
											<StatusBadge status={community.status} />
										) : null}
									</p>
								</div>
								{community.role === "admin" ? (
									<a
										className="community-btn community-btn--secondary"
										href={url(`comunidades/${community.slug}/gestionar`)}
										aria-label={m.community_manage_named({
											title: community.title,
										})}
									>
										{m.community_manage()}
									</a>
								) : null}
							</li>
						))}
					</ul>
				)}
			</section>

			<section aria-labelledby="my-communities-requests">
				<h3 id="my-communities-requests">{m.community_my_requests()}</h3>
				{data.requests.length === 0 ? (
					<p>{m.community_my_requests_empty()}</p>
				) : (
					<ul className="community-list">
						{data.requests.map((request) => (
							<li key={request.id} className="community-list-item">
								<div>
									<strong>{request.title}</strong>{" "}
									<StatusBadge status={request.status} />
									<p>
										{m.community_requested_on({
											date: formatCommunityDate(request.createdAt),
										})}
									</p>
									{request.status === "rejected" && request.rejectionReason ? (
										<p>
											{m.community_rejection_reason({
												reason: request.rejectionReason,
											})}
										</p>
									) : null}
								</div>
								<a
									className="community-btn community-btn--secondary"
									href={url(
										`comunidades/nueva?editar=${encodeURIComponent(request.slug)}`,
									)}
									aria-label={m.community_edit_request_named({
										title: request.title,
									})}
								>
									{request.status === "rejected"
										? m.community_fix_and_resubmit()
										: m.community_edit_request()}
								</a>
							</li>
						))}
					</ul>
				)}
			</section>

			<section aria-labelledby="my-communities-join-requests">
				<h3 id="my-communities-join-requests">
					{m.community_my_join_requests()}
				</h3>
				{data.joinRequests.length === 0 ? (
					<p>{m.community_my_join_requests_empty()}</p>
				) : (
					<ul className="community-list">
						{data.joinRequests.map((request) => (
							<li key={request.communityId} className="community-list-item">
								<div>
									<a href={url(`comunidades/${request.slug}`)}>
										<strong>{request.title}</strong>
									</a>
									<p>
										{m.community_requested_on({
											date: formatCommunityDate(request.createdAt),
										})}
									</p>
								</div>
								<button
									type="button"
									className="community-btn community-btn--secondary"
									disabled={busy}
									aria-label={m.community_withdraw_named({
										title: request.title,
									})}
									onClick={() => onWithdraw(request.slug, request.title)}
								>
									{m.community_withdraw_request()}
								</button>
							</li>
						))}
					</ul>
				)}
			</section>
		</>
	);
}

export function MyCommunitiesTab() {
	const [data, setData] = useState<MyCommunities | null>(null);
	const [invitations, setInvitations] = useState<AccountInvitation[]>([]);
	const [failed, setFailed] = useState(false);
	const [busy, setBusy] = useState(false);
	const [feedback, setFeedback] = useState<Feedback>({
		message: "",
		error: false,
	});
	const feedbackRef = useRef<HTMLDivElement>(null);

	const load = useCallback(async () => {
		try {
			const [mine, pending] = await Promise.all([
				communityApi.mine(),
				communityApi.myInvitations(),
			]);
			setData(mine);
			setInvitations(pending.data);
			setFailed(false);
		} catch {
			setFailed(true);
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	async function run(action: () => Promise<unknown>, success: string) {
		setBusy(true);
		try {
			await action();
			setFeedback({ message: success, error: false });
			await load();
		} catch (error) {
			setFeedback({ message: apiErrorMessage(error), error: true });
		} finally {
			setBusy(false);
			feedbackRef.current?.focus();
		}
	}

	return (
		<div className="dashboard-tab-content">
			<h2>{m.community_my_communities()}</h2>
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
			{failed ? (
				<p role="alert">{m.community_my_error()}</p>
			) : !data ? (
				<p aria-live="polite">{m.community_loading()}</p>
			) : (
				<MyCommunitiesView
					data={data}
					invitations={invitations}
					busy={busy}
					onRespond={(invitation, action) =>
						void run(
							() => communityApi.respondInvitation(invitation.id, action),
							action === "accept"
								? m.community_invitation_accepted({
										title: invitation.community.title,
									})
								: m.community_invitation_declined({
										title: invitation.community.title,
									}),
						)
					}
					onWithdraw={(slug, title) =>
						void run(
							() => communityApi.withdrawMembership(slug),
							m.community_join_withdrawn_named({ title }),
						)
					}
				/>
			)}
		</div>
	);
}
