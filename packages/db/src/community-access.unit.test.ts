import { describe, expect, test } from "bun:test";
import {
	COMMUNITY_JOIN_MESSAGE_MAX_LENGTH,
	type CommunityAccessTarget,
	type CommunityMembershipRole,
	canDecideJoinRequest,
	canInviteToCommunity,
	canLinkCommunityResource,
	canManageCommunity,
	canReviewCommunityRequest,
	canRevokeCommunityInvitation,
	canUnlinkCommunityResource,
	canViewCommunity,
	canViewCommunityContent,
	canViewCommunityInvitations,
	canViewCommunityMembers,
	communityStatusChangeError,
	normalizeInvitationEmail,
	validateCommunityInput,
	validateJoinRequestMessage,
} from "./community-access.ts";

const admin = { id: "admin", role: "admin" };
const curator = { id: "curator", role: "curator" };
const creator = { id: "creator", role: "reader" };
const other = { id: "other", role: "editor" };

const STATUSES = ["pending", "rejected", "draft", "published"] as const;
const VISIBILITIES = ["public", "private"] as const;

function community(
	status: CommunityAccessTarget["status"],
	visibility: CommunityAccessTarget["visibility"] = "public",
): CommunityAccessTarget {
	return { status, visibility, createdBy: creator.id };
}

describe("canViewCommunity (#493)", () => {
	test("una publicada la ve cualquiera, también sin sesión y en privada", () => {
		for (const visibility of VISIBILITIES) {
			const target = community("published", visibility);
			expect(canViewCommunity(null, target, null)).toBe(true);
			expect(canViewCommunity(other, target, null)).toBe(true);
		}
	});

	test("pendiente y rechazada: solo quien la solicitó y el admin", () => {
		for (const status of ["pending", "rejected"] as const) {
			const target = community(status);
			expect(canViewCommunity(null, target, null)).toBe(false);
			expect(canViewCommunity(other, target, null)).toBe(false);
			expect(canViewCommunity(curator, target, null)).toBe(false);
			expect(canViewCommunity(creator, target, null)).toBe(true);
			expect(canViewCommunity(admin, target, null)).toBe(true);
		}
	});

	test("borrador: sus administradores y el admin, no sus miembros ni el creador sin rol", () => {
		const target = community("draft");
		expect(canViewCommunity(null, target, null)).toBe(false);
		expect(canViewCommunity(creator, target, null)).toBe(false);
		expect(canViewCommunity(other, target, "member")).toBe(false);
		expect(canViewCommunity(other, target, "admin")).toBe(true);
		expect(canViewCommunity(admin, target, null)).toBe(true);
	});
});

describe("canViewCommunityContent (#493)", () => {
	test("pública publicada: cualquiera ve los recursos", () => {
		const target = community("published", "public");
		expect(canViewCommunityContent(null, target, null)).toBe(true);
		expect(canViewCommunityContent(other, target, null)).toBe(true);
	});

	test("privada publicada: solo miembros, sus administradores y el admin", () => {
		const target = community("published", "private");
		expect(canViewCommunityContent(null, target, null)).toBe(false);
		expect(canViewCommunityContent(other, target, null)).toBe(false);
		expect(canViewCommunityContent(curator, target, null)).toBe(false);
		expect(canViewCommunityContent(other, target, "member")).toBe(true);
		expect(canViewCommunityContent(other, target, "admin")).toBe(true);
		expect(canViewCommunityContent(admin, target, null)).toBe(true);
	});

	test("lo que no se puede ver tampoco tiene contenido visible", () => {
		for (const status of ["pending", "rejected", "draft"] as const) {
			expect(canViewCommunityContent(other, community(status), null)).toBe(
				false,
			);
		}
	});
});

describe("canViewCommunityMembers (#493, Q-3)", () => {
	test("la lista nominal solo la ven los miembros y el admin, también en las públicas", () => {
		for (const visibility of VISIBILITIES) {
			const target = community("published", visibility);
			expect(canViewCommunityMembers(null, target, null)).toBe(false);
			expect(canViewCommunityMembers(other, target, null)).toBe(false);
			expect(canViewCommunityMembers(other, target, "member")).toBe(true);
			expect(canViewCommunityMembers(other, target, "admin")).toBe(true);
			expect(canViewCommunityMembers(admin, target, null)).toBe(true);
		}
	});
});

describe("canManageCommunity (#493)", () => {
	test("los roles globales salvo admin no dan permisos sobre comunidades", () => {
		for (const status of STATUSES) {
			expect(canManageCommunity(curator, community(status), null)).toBe(false);
			expect(canManageCommunity(other, community(status), "member")).toBe(
				false,
			);
			expect(canManageCommunity(admin, community(status), null)).toBe(true);
		}
	});

	test("el administrador de la comunidad gestiona borradores y publicadas", () => {
		expect(canManageCommunity(other, community("draft"), "admin")).toBe(true);
		expect(canManageCommunity(other, community("published"), "admin")).toBe(
			true,
		);
		expect(canManageCommunity(other, community("pending"), "admin")).toBe(
			false,
		);
		expect(canManageCommunity(null, community("published"), "admin")).toBe(
			false,
		);
	});
});

test("solo el admin revisa solicitudes de creación", () => {
	expect(canReviewCommunityRequest(admin)).toBe(true);
	expect(canReviewCommunityRequest(curator)).toBe(false);
	expect(canReviewCommunityRequest(null)).toBe(false);
});

describe("enlazar y quitar recursos (#493, Q-2)", () => {
	const target = community("published", "private");
	const own = { createdBy: other.id, editorialStatus: "published" };
	const foreign = { createdBy: "x", editorialStatus: "published" };

	test("un miembro enlaza solo sus recursos publicados", () => {
		const role: CommunityMembershipRole = "member";
		expect(canLinkCommunityResource(other, target, role, own)).toBe(true);
		expect(canLinkCommunityResource(other, target, role, foreign)).toBe(false);
		expect(
			canLinkCommunityResource(other, target, role, {
				...own,
				editorialStatus: "draft",
			}),
		).toBe(false);
	});

	test("administradores de la comunidad y admin enlazan cualquier publicado", () => {
		expect(canLinkCommunityResource(other, target, "admin", foreign)).toBe(
			true,
		);
		expect(canLinkCommunityResource(admin, target, null, foreign)).toBe(true);
		expect(
			canLinkCommunityResource(admin, target, null, {
				...foreign,
				editorialStatus: "review",
			}),
		).toBe(false);
	});

	test("quien no es miembro no enlaza ni en borrador se enlaza como miembro", () => {
		expect(canLinkCommunityResource(other, target, null, own)).toBe(false);
		expect(
			canLinkCommunityResource(other, community("draft"), "member", own),
		).toBe(false);
	});

	test("un miembro quita solo lo que enlazó; los administradores, cualquiera", () => {
		expect(
			canUnlinkCommunityResource(other, target, "member", {
				addedBy: other.id,
			}),
		).toBe(true);
		expect(
			canUnlinkCommunityResource(other, target, "member", { addedBy: "x" }),
		).toBe(false);
		expect(
			canUnlinkCommunityResource(other, target, "admin", { addedBy: "x" }),
		).toBe(true);
		expect(
			canUnlinkCommunityResource(admin, target, null, { addedBy: null }),
		).toBe(true);
	});
});

describe("communityStatusChangeError (#493)", () => {
	test("publicar un borrador exige al menos un administrador activo", () => {
		expect(communityStatusChangeError("draft", "published", 0)).toMatch(
			/administrador/,
		);
		expect(communityStatusChangeError("draft", "published", 1)).toBeNull();
	});

	test("despublicar se permite y lo demás pasa por aprobar o rechazar", () => {
		expect(communityStatusChangeError("published", "draft", 1)).toBeNull();
		expect(communityStatusChangeError("pending", "published", 1)).not.toBe(
			null,
		);
		expect(communityStatusChangeError("rejected", "draft", 1)).not.toBe(null);
		expect(communityStatusChangeError("draft", "pending", 1)).not.toBe(null);
		expect(communityStatusChangeError("draft", "draft", 1)).not.toBe(null);
	});
});

describe("validateCommunityInput (#493)", () => {
	const valid = {
		title: "Docentes de Física",
		description: "Recursos de física para secundaria.",
		visibility: "private",
	};

	test("al crear exige título, descripción y una modalidad válida", () => {
		expect(validateCommunityInput(valid, "create")).toEqual({
			valid: true,
			errors: [],
		});
		const result = validateCommunityInput(
			{ title: " ", visibility: "secreta" },
			"create",
		);
		expect(result.valid).toBe(false);
		expect(result.errors.map((error) => error.field).sort()).toEqual([
			"description",
			"title",
			"visibility",
		]);
	});

	test("al editar solo comprueba lo que llega", () => {
		expect(validateCommunityInput({ title: "Nuevo" }, "update").valid).toBe(
			true,
		);
		expect(validateCommunityInput({ title: "" }, "update").valid).toBe(false);
	});

	test("el alias de URL es opcional y solo admite minúsculas, cifras y guiones", () => {
		expect(
			validateCommunityInput({ ...valid, slug: "fisica-eso" }, "create").valid,
		).toBe(true);
		expect(
			validateCommunityInput({ ...valid, slug: "Física ESO" }, "create").errors,
		).toEqual([{ field: "slug", message: expect.any(String) }]);
	});

	test("reserva los alias que tapan una ruta fija (#493)", () => {
		for (const mode of ["create", "update"] as const) {
			expect(
				validateCommunityInput({ ...valid, slug: "mine" }, mode).errors,
			).toEqual([
				{
					field: "slug",
					message: expect.stringContaining("reservado"),
				},
			]);
		}
		expect(
			validateCommunityInput({ ...valid, slug: "docentes-fisica" }, "create")
				.valid,
		).toBe(true);
	});

	test("rechaza títulos demasiado largos y portadas que no son URL", () => {
		expect(
			validateCommunityInput({ ...valid, title: "a".repeat(301) }, "create")
				.valid,
		).toBe(false);
		expect(
			validateCommunityInput(
				{ ...valid, coverImageUrl: "javascript:alert(1)" },
				"create",
			).valid,
		).toBe(false);
		expect(
			validateCommunityInput(
				{ ...valid, coverImageUrl: "/api/uploads/abc/portada.png" },
				"create",
			).valid,
		).toBe(true);
	});
});

describe("solicitudes de ingreso e invitaciones (#493, F3)", () => {
	const member = { id: "member", role: "reader" };
	const communityAdmin = { id: "cadmin", role: "reader" };
	const inviter = { id: "inviter", role: "reader" };

	test("canDecideJoinRequest: administradores de la comunidad y admin, nadie más", () => {
		const target = community("published", "private");
		expect(canDecideJoinRequest(null, target, null)).toBe(false);
		expect(canDecideJoinRequest(other, target, null)).toBe(false);
		expect(canDecideJoinRequest(curator, target, null)).toBe(false);
		expect(canDecideJoinRequest(member, target, "member")).toBe(false);
		expect(canDecideJoinRequest(communityAdmin, target, "admin")).toBe(true);
		expect(canDecideJoinRequest(admin, target, null)).toBe(true);
		// Una solicitud de creación no tiene solicitudes de ingreso.
		expect(canDecideJoinRequest(admin, community("pending"), null)).toBe(false);
	});

	test("canInviteToCommunity: en una privada solo administradores; en una pública también los miembros (Q-4, 2026-12-14)", () => {
		const privatePublished = community("published", "private");
		expect(canInviteToCommunity(null, privatePublished, null)).toBe(false);
		expect(canInviteToCommunity(other, privatePublished, null)).toBe(false);
		expect(canInviteToCommunity(curator, privatePublished, null)).toBe(false);
		expect(canInviteToCommunity(member, privatePublished, "member")).toBe(
			false,
		);
		expect(
			canInviteToCommunity(communityAdmin, privatePublished, "admin"),
		).toBe(true);
		expect(canInviteToCommunity(admin, privatePublished, null)).toBe(true);

		const publicPublished = community("published", "public");
		expect(canInviteToCommunity(member, publicPublished, "member")).toBe(true);
		expect(canInviteToCommunity(communityAdmin, publicPublished, "admin")).toBe(
			true,
		);
		expect(canInviteToCommunity(admin, publicPublished, null)).toBe(true);
		expect(canInviteToCommunity(other, publicPublished, null)).toBe(false);
		expect(canInviteToCommunity(member, publicPublished, null)).toBe(false);

		for (const visibility of VISIBILITIES) {
			const draft = community("draft", visibility);
			expect(canInviteToCommunity(member, draft, "member")).toBe(false);
			expect(canInviteToCommunity(communityAdmin, draft, "admin")).toBe(true);
			expect(canInviteToCommunity(admin, draft, null)).toBe(true);
		}
		for (const status of ["pending", "rejected"] as const) {
			expect(canInviteToCommunity(admin, community(status), null)).toBe(false);
			expect(canInviteToCommunity(creator, community(status), null)).toBe(
				false,
			);
		}
	});

	test("canViewCommunityInvitations: solo quien gestiona ve las pendientes con el correo", () => {
		const target = community("published");
		expect(canViewCommunityInvitations(null, target, null)).toBe(false);
		expect(canViewCommunityInvitations(member, target, "member")).toBe(false);
		expect(canViewCommunityInvitations(curator, target, null)).toBe(false);
		expect(canViewCommunityInvitations(communityAdmin, target, "admin")).toBe(
			true,
		);
		expect(canViewCommunityInvitations(admin, target, null)).toBe(true);
	});

	test("canRevokeCommunityInvitation: quien invitó o quien gestiona", () => {
		const target = community("published");
		const invitation = { invitedBy: inviter.id };
		expect(canRevokeCommunityInvitation(null, target, null, invitation)).toBe(
			false,
		);
		expect(
			canRevokeCommunityInvitation(inviter, target, "member", invitation),
		).toBe(true);
		expect(
			canRevokeCommunityInvitation(member, target, "member", invitation),
		).toBe(false);
		expect(
			canRevokeCommunityInvitation(curator, target, null, invitation),
		).toBe(false);
		expect(
			canRevokeCommunityInvitation(communityAdmin, target, "admin", invitation),
		).toBe(true);
		expect(canRevokeCommunityInvitation(admin, target, null, invitation)).toBe(
			true,
		);
	});

	test("normalizeInvitationEmail recorta, pasa a minúsculas y rechaza lo que no es un correo", () => {
		expect(normalizeInvitationEmail("  Ana.Perez@Ejemplo.ES ")).toBe(
			"ana.perez@ejemplo.es",
		);
		expect(normalizeInvitationEmail("sin-arroba")).toBeNull();
		expect(normalizeInvitationEmail("dos@@ejemplo.es")).toBeNull();
		expect(normalizeInvitationEmail("con espacio@ejemplo.es")).toBeNull();
		expect(
			normalizeInvitationEmail(`${"a".repeat(250)}@ejemplo.es`),
		).toBeNull();
		expect(normalizeInvitationEmail(42)).toBeNull();
	});

	test("validateJoinRequestMessage: opcional y corto", () => {
		expect(validateJoinRequestMessage(undefined)).toEqual({
			ok: true,
			message: null,
		});
		expect(validateJoinRequestMessage("  ")).toEqual({
			ok: true,
			message: null,
		});
		expect(validateJoinRequestMessage(" Hola ")).toEqual({
			ok: true,
			message: "Hola",
		});
		expect(
			validateJoinRequestMessage(
				"a".repeat(COMMUNITY_JOIN_MESSAGE_MAX_LENGTH + 1),
			).ok,
		).toBe(false);
		expect(validateJoinRequestMessage(12).ok).toBe(false);
	});

	test("los alias que usan las rutas (mine, invitations) no se aceptan", () => {
		for (const slug of ["mine", "invitations", "nueva", "invitacion"]) {
			expect(
				validateCommunityInput(
					{ title: "T", description: "D", visibility: "public", slug },
					"create",
				).errors,
			).toEqual([{ field: "slug", message: expect.any(String) }]);
		}
	});
});
