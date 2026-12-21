import {
	type FormEvent,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import type { UserRecord } from "../../lib/api-client.ts";
import { communityApi, type ReviewCommunity } from "../../lib/community-api.ts";
import { getApiClient } from "../../lib/get-api-client.ts";
import { url } from "../../lib/paths.ts";
import {
	apiErrorMessage,
	communityStatusLabel,
	formatCommunityDate,
	StatusBadge,
	VisibilityBadge,
} from "../communities/CommunityShared.tsx";
import { ConfirmDialog } from "../shared/ConfirmDialog.tsx";
import { AdminTable, type Column } from "./AdminTable.tsx";
import "../../lib/paraglide-client.ts";
import * as m from "../../paraglide/messages.js";

const PAGE_SIZE = 20;
export type CommunityQueue = "pending" | "without-admin" | "all";

/** Filtros del listado completo (#775). */
type ListFilters = { q: string; visibility: string; status: string };
const EMPTY_FILTERS: ListFilters = { q: "", visibility: "", status: "" };
const STATUSES = ["pending", "rejected", "draft", "published"] as const;

type Feedback = { message: string; error: boolean };

/** Rechazar exige un motivo (RF-013): sin él no se envía. */
export function RejectForm({
	community,
	busy,
	onCancel,
	onReject,
}: {
	community: ReviewCommunity;
	busy: boolean;
	onCancel: () => void;
	onReject: (reason: string) => void;
}) {
	const [reason, setReason] = useState("");
	const [invalid, setInvalid] = useState(false);
	const ref = useRef<HTMLTextAreaElement>(null);
	useEffect(() => ref.current?.focus(), []);
	const id = `community-reject-${community.id}`;
	return (
		<form
			className="community-form"
			noValidate
			onSubmit={(event: FormEvent) => {
				event.preventDefault();
				if (!reason.trim()) {
					setInvalid(true);
					ref.current?.focus();
					return;
				}
				onReject(reason.trim());
			}}
		>
			<div className="community-field">
				<label htmlFor={id}>
					{m.admin_community_reject_reason({ title: community.title })} *
				</label>
				<textarea
					ref={ref}
					id={id}
					rows={3}
					required
					maxLength={2000}
					value={reason}
					aria-invalid={invalid || undefined}
					aria-describedby={invalid ? `${id}-error` : undefined}
					onChange={(event) => {
						setReason(event.currentTarget.value);
						if (event.currentTarget.value.trim()) setInvalid(false);
					}}
				/>
				{invalid ? (
					<p id={`${id}-error`} className="community-field-error">
						{m.admin_community_reject_reason_required()}
					</p>
				) : null}
			</div>
			<div className="community-actions">
				<button
					type="submit"
					className="community-btn community-btn--danger"
					disabled={busy}
				>
					{m.community_reject()}
				</button>
				<button
					type="button"
					className="community-btn community-btn--secondary"
					onClick={onCancel}
				>
					{m.community_cancel()}
				</button>
			</div>
		</form>
	);
}

/** Buscador de cuentas del panel (`/api/admin/users?q=`) para asignar administrador. */
function AssignAdminForm({
	community,
	busy,
	onCancel,
	onAssign,
}: {
	community: ReviewCommunity;
	busy: boolean;
	onCancel: () => void;
	onAssign: (user: UserRecord) => void;
}) {
	const [query, setQuery] = useState("");
	const [users, setUsers] = useState<UserRecord[] | null>(null);
	const ref = useRef<HTMLInputElement>(null);
	useEffect(() => ref.current?.focus(), []);
	const id = `community-assign-${community.id}`;

	async function search(event: FormEvent) {
		event.preventDefault();
		if (!query.trim()) return;
		try {
			const api = await getApiClient();
			const result = await api.listUsers({ q: query.trim(), limit: 8 });
			setUsers(result.data.filter((user) => user.isActive));
		} catch {
			setUsers([]);
		}
	}

	return (
		<div className="community-form">
			<form className="community-toolbar" onSubmit={search}>
				<div className="community-field">
					<label htmlFor={id}>
						{m.admin_community_assign_search({ title: community.title })}
					</label>
					<input
						ref={ref}
						id={id}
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
				<button
					type="button"
					className="community-btn community-btn--secondary"
					onClick={onCancel}
				>
					{m.community_cancel()}
				</button>
			</form>
			{users ? (
				<div aria-live="polite">
					{users.length === 0 ? (
						<p>{m.admin_community_assign_none()}</p>
					) : (
						<ul className="community-list">
							{users.map((user) => (
								<li key={user.id} className="community-list-item">
									<div>
										<strong>{user.name ?? m.community_unnamed()}</strong>
										<p>{user.email}</p>
									</div>
									<button
										type="button"
										className="community-btn"
										disabled={busy}
										onClick={() => onAssign(user)}
									>
										{m.admin_community_assign_this({
											name: user.name ?? user.email,
										})}
									</button>
								</li>
							))}
						</ul>
					)}
				</div>
			) : null}
		</div>
	);
}

/** Columnas de cada cola; se exportan para probarlas sin cargar datos. */
export function communityColumns(
	queue: CommunityQueue,
	actions: {
		busy: boolean;
		onApprove: (community: ReviewCommunity) => void;
		onStartReject: (community: ReviewCommunity) => void;
		onStartAssign: (community: ReviewCommunity) => void;
		onDelete: (community: ReviewCommunity) => void;
	},
): Column<ReviewCommunity>[] {
	const title: Column<ReviewCommunity> = {
		key: "title",
		label: m.admin_community_col_title(),
		render: (community) => (
			<div>
				<a href={url(`comunidades/${community.slug}`)}>
					<strong>{community.title}</strong>
				</a>
				<p className="community-field-help">
					{community.description.length > 140
						? `${community.description.slice(0, 140)}…`
						: community.description}
				</p>
			</div>
		),
	};
	const visibility: Column<ReviewCommunity> = {
		key: "visibility",
		label: m.community_visibility_label(),
		render: (community) => (
			<VisibilityBadge visibility={community.visibility} />
		),
	};
	const approveButton = (community: ReviewCommunity) => (
		<button
			type="button"
			className="community-btn"
			disabled={actions.busy}
			aria-label={m.admin_community_approve_named({
				title: community.title,
			})}
			onClick={() => actions.onApprove(community)}
		>
			{m.admin_community_approve()}
		</button>
	);
	const rejectButton = (community: ReviewCommunity) => (
		<button
			type="button"
			className="community-btn community-btn--secondary"
			disabled={actions.busy}
			aria-label={m.community_reject_named({ name: community.title })}
			onClick={() => actions.onStartReject(community)}
		>
			{m.community_reject()}
		</button>
	);
	const assignButton = (community: ReviewCommunity) => (
		<button
			type="button"
			className="community-btn"
			disabled={actions.busy}
			aria-label={m.admin_community_assign_named({
				title: community.title,
			})}
			onClick={() => actions.onStartAssign(community)}
		>
			{m.admin_community_assign()}
		</button>
	);
	const deleteButton = (community: ReviewCommunity) => (
		<button
			type="button"
			className="community-btn community-btn--danger"
			disabled={actions.busy}
			aria-label={m.admin_community_delete_named({ title: community.title })}
			onClick={() => actions.onDelete(community)}
		>
			{m.admin_community_delete()}
		</button>
	);
	if (queue === "pending") {
		return [
			title,
			{
				key: "requester",
				label: m.admin_community_col_requester(),
				render: (community) => community.createdByName ?? m.community_unnamed(),
			},
			visibility,
			{
				key: "date",
				label: m.admin_community_col_date(),
				render: (community) => formatCommunityDate(community.createdAt),
			},
			{
				key: "actions",
				label: m.admin_community_col_actions(),
				render: (community) => (
					<div className="community-list-actions">
						{approveButton(community)}
						{rejectButton(community)}
						{deleteButton(community)}
					</div>
				),
			},
		];
	}
	const status: Column<ReviewCommunity> = {
		key: "status",
		label: m.admin_community_col_status(),
		render: (community) => <StatusBadge status={community.status} />,
	};
	const members: Column<ReviewCommunity> = {
		key: "members",
		label: m.community_members_title(),
		render: (community) => String(community.memberCount),
	};
	if (queue === "all") {
		return [
			title,
			visibility,
			status,
			members,
			{
				key: "admins",
				label: m.admin_community_col_admins(),
				render: (community) =>
					community.admins.length
						? community.admins
								.map((admin) => admin.name ?? m.community_unnamed())
								.join(", ")
						: m.admin_community_queue_without_admin(),
			},
			{
				key: "date",
				label: m.admin_community_col_date(),
				render: (community) => formatCommunityDate(community.createdAt),
			},
			{
				key: "actions",
				label: m.admin_community_col_actions(),
				render: (community) => {
					// La página de gestión solo admite borradores y publicadas
					// (canManageCommunity); las solicitudes se deciden aquí.
					const manageable =
						community.status === "draft" || community.status === "published";
					return (
						<div className="community-list-actions">
							{manageable ? (
								<a
									className="community-btn"
									href={url(`comunidades/${community.slug}/gestionar`)}
									aria-label={m.community_manage_named({
										title: community.title,
									})}
								>
									{m.community_manage()}
								</a>
							) : null}
							{community.status === "pending" ? (
								<>
									{approveButton(community)}
									{rejectButton(community)}
								</>
							) : null}
							{manageable ? assignButton(community) : null}
							{deleteButton(community)}
						</div>
					);
				},
			},
		];
	}
	return [
		title,
		status,
		visibility,
		members,
		{
			key: "actions",
			label: m.admin_community_col_actions(),
			render: (community) => (
				<div className="community-list-actions">
					{assignButton(community)}
					{deleteButton(community)}
				</div>
			),
		},
	];
}

/**
 * Panel del `admin` (#493, F2): cola «Solicitudes de comunidad», lista
 * «Sin administrador» y listado completo con búsqueda y filtros (#775).
 */
export function AdminCommunitiesSection({
	initialQueue = "pending",
}: {
	initialQueue?: CommunityQueue;
} = {}) {
	const [queue, setQueue] = useState<CommunityQueue>(initialQueue);
	const [rows, setRows] = useState<ReviewCommunity[]>([]);
	const [total, setTotal] = useState(0);
	const [page, setPage] = useState(1);
	const [draft, setDraft] = useState<ListFilters>(EMPTY_FILTERS);
	const [filters, setFilters] = useState<ListFilters>(EMPTY_FILTERS);
	const [loading, setLoading] = useState(true);
	const [busy, setBusy] = useState(false);
	const [rejecting, setRejecting] = useState<ReviewCommunity | null>(null);
	const [assigning, setAssigning] = useState<ReviewCommunity | null>(null);
	const [deleting, setDeleting] = useState<ReviewCommunity | null>(null);
	const [feedback, setFeedback] = useState<Feedback>({
		message: "",
		error: false,
	});
	const feedbackRef = useRef<HTMLDivElement>(null);

	const load = useCallback(
		async (
			nextQueue: CommunityQueue,
			nextPage: number,
			nextFilters: ListFilters,
		) => {
			setLoading(true);
			try {
				const all = nextQueue === "all";
				const result = await communityApi.admin.list({
					status: all
						? nextFilters.status || undefined
						: nextQueue === "pending"
							? "pending"
							: undefined,
					visibility: all ? nextFilters.visibility || undefined : undefined,
					q: all ? nextFilters.q.trim() || undefined : undefined,
					withoutAdmin: nextQueue === "without-admin",
					newestFirst: all,
					limit: PAGE_SIZE,
					offset: (nextPage - 1) * PAGE_SIZE,
				});
				setRows(result.data);
				setTotal(result.total);
				setPage(nextPage);
			} catch {
				setRows([]);
				setTotal(0);
				setFeedback({ message: m.admin_community_load_error(), error: true });
			} finally {
				setLoading(false);
			}
		},
		[],
	);

	useEffect(() => {
		void load(queue, 1, filters);
	}, [load, queue, filters]);

	function applyFilters(next: ListFilters) {
		setDraft(next);
		setFilters(next);
	}

	async function run(action: () => Promise<unknown>, success: string) {
		setBusy(true);
		try {
			await action();
			setFeedback({ message: success, error: false });
			setRejecting(null);
			setAssigning(null);
			await load(queue, page, filters);
		} catch (error) {
			setFeedback({ message: apiErrorMessage(error), error: true });
		} finally {
			setBusy(false);
			feedbackRef.current?.focus();
		}
	}

	const columns = communityColumns(queue, {
		busy,
		onApprove: (community) =>
			void run(
				() => communityApi.admin.approve(community.id),
				m.admin_community_approved({ title: community.title }),
			),
		onStartReject: (community) => {
			setAssigning(null);
			setRejecting(community);
		},
		onStartAssign: (community) => {
			setRejecting(null);
			setAssigning(community);
		},
		onDelete: setDeleting,
	});

	return (
		<section aria-labelledby="admin-communities-title">
			<div className="admin-section-header">
				<h1 id="admin-communities-title">{m.admin_community_title()}</h1>
				<p>{m.admin_community_intro()}</p>
			</div>
			<nav
				className="community-actions"
				aria-label={m.admin_community_queues()}
			>
				<button
					type="button"
					className={`community-btn${queue === "pending" ? "" : " community-btn--secondary"}`}
					aria-pressed={queue === "pending"}
					onClick={() => setQueue("pending")}
				>
					{m.admin_community_queue_pending()}
				</button>
				<button
					type="button"
					className={`community-btn${queue === "without-admin" ? "" : " community-btn--secondary"}`}
					aria-pressed={queue === "without-admin"}
					onClick={() => setQueue("without-admin")}
				>
					{m.admin_community_queue_without_admin()}
				</button>
				<button
					type="button"
					className={`community-btn${queue === "all" ? "" : " community-btn--secondary"}`}
					aria-pressed={queue === "all"}
					onClick={() => setQueue("all")}
				>
					{m.admin_community_queue_all()}
				</button>
			</nav>
			{queue === "all" ? (
				<form
					className="admin-filter-bar"
					role="search"
					onSubmit={(event) => {
						event.preventDefault();
						applyFilters(draft);
					}}
				>
					<div className="admin-filter-grid">
						<div className="admin-filter-field">
							<label
								className="admin-filter-label"
								htmlFor="admin-communities-search"
							>
								{m.admin_community_search()}
							</label>
							<input
								id="admin-communities-search"
								type="search"
								maxLength={200}
								value={draft.q}
								onChange={(event) =>
									setDraft({ ...draft, q: event.currentTarget.value })
								}
							/>
						</div>
						<div className="admin-filter-field">
							<label
								className="admin-filter-label"
								htmlFor="admin-communities-visibility"
							>
								{m.community_visibility_label()}
							</label>
							<select
								id="admin-communities-visibility"
								value={draft.visibility}
								onChange={(event) =>
									applyFilters({
										...draft,
										visibility: event.currentTarget.value,
									})
								}
							>
								<option value="">{m.community_visibility_all()}</option>
								<option value="public">
									{m.community_visibility_public()}
								</option>
								<option value="private">
									{m.community_visibility_private()}
								</option>
							</select>
						</div>
						<div className="admin-filter-field">
							<label
								className="admin-filter-label"
								htmlFor="admin-communities-status"
							>
								{m.admin_community_col_status()}
							</label>
							<select
								id="admin-communities-status"
								value={draft.status}
								onChange={(event) =>
									applyFilters({ ...draft, status: event.currentTarget.value })
								}
							>
								<option value="">{m.admin_community_status_all()}</option>
								{STATUSES.map((value) => (
									<option key={value} value={value}>
										{communityStatusLabel(value)}
									</option>
								))}
							</select>
						</div>
						<div className="admin-filter-actions">
							<button type="submit" className="admin-btn admin-btn--primary">
								{m.hero_search_btn()}
							</button>
							<button
								type="button"
								className="admin-btn"
								onClick={() => applyFilters(EMPTY_FILTERS)}
							>
								{m.common_clear()}
							</button>
						</div>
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
			{rejecting ? (
				<RejectForm
					key={rejecting.id}
					community={rejecting}
					busy={busy}
					onCancel={() => setRejecting(null)}
					onReject={(reason) =>
						void run(
							() => communityApi.admin.reject(rejecting.id, reason),
							m.admin_community_rejected({ title: rejecting.title }),
						)
					}
				/>
			) : null}
			{assigning ? (
				<AssignAdminForm
					key={assigning.id}
					community={assigning}
					busy={busy}
					onCancel={() => setAssigning(null)}
					onAssign={(user) =>
						void run(
							() => communityApi.admin.assignAdmin(assigning.id, user.id),
							m.admin_community_assigned({
								name: user.name ?? user.email,
								title: assigning.title,
							}),
						)
					}
				/>
			) : null}
			<AdminTable
				columns={columns}
				data={rows}
				getKey={(community) => community.id}
				loading={loading}
				total={total}
				page={page}
				pageSize={PAGE_SIZE}
				onPageChange={(next) => void load(queue, next, filters)}
				emptyMessage={
					queue === "pending"
						? m.admin_community_empty_pending()
						: queue === "all"
							? m.admin_community_empty_all()
							: m.admin_community_empty_without_admin()
				}
			/>
			<ConfirmDialog
				open={!!deleting}
				title={m.admin_community_delete()}
				message={m.admin_community_delete_confirm({
					title: deleting?.title ?? "",
				})}
				confirmLabel={m.admin_community_delete()}
				cancelLabel={m.community_cancel()}
				busy={busy}
				onCancel={() => setDeleting(null)}
				onConfirm={() => {
					const target = deleting;
					setDeleting(null);
					if (!target) return;
					void run(
						() => communityApi.admin.remove(target.id),
						m.admin_community_deleted({ title: target.title }),
					);
				}}
			/>
		</section>
	);
}
