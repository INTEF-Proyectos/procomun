import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { readCommunityListState } from "../../lib/communities.ts";
import type {
	AccountInvitation,
	CommunitySummary,
	MyCommunities,
} from "../../lib/community-api.ts";
import {
	CommunitiesListView,
	communitiesCountLabel,
} from "./CommunitiesListIsland.tsx";
import { typeFilterOptions } from "./CommunityContent.tsx";
import { CommunityForm, initialFromDetail } from "./CommunityForm.tsx";
import { InvitationView } from "./CommunityInvitationIsland.tsx";
import { CommunityManageView } from "./CommunityManageIsland.tsx";
import { CommunityRequestEditor } from "./CommunityRequestIsland.tsx";
import { MyCommunitiesView } from "./MyCommunitiesTab.tsx";
import { ResourceCommunitiesList } from "./ResourceCommunities.tsx";
import { communityDetail } from "./test-fixtures.ts";

const noop = () => {};
const asyncNoop = async () => {};

function summary(overrides: Partial<CommunitySummary> = {}): CommunitySummary {
	const { viewer: _viewer, ...detail } = communityDetail();
	return { ...detail, ...overrides };
}

function renderList(
	search: string,
	communities: CommunitySummary[],
	total = communities.length,
) {
	return renderToStaticMarkup(
		<CommunitiesListView
			state={readCommunityListState(search)}
			query=""
			onQueryChange={noop}
			onSearch={noop}
			onChange={noop}
			onClear={noop}
			loading={false}
			error=""
			communities={communities}
			total={total}
			signedIn
			adminName="Ana Admin"
			tagLabel={null}
			onTagLabel={noop}
		/>,
	);
}

describe("listado de comunidades", () => {
	test("cada tarjeta enlaza a su ficha y dice la modalidad con texto", () => {
		const html = renderList("", [
			summary(),
			summary({
				id: "c2",
				slug: "privada",
				title: "Privada",
				visibility: "private",
			}),
		]);
		expect(html).toContain('href="/comunidades/docentes-fp"');
		expect(html).toContain('href="/comunidades/privada"');
		expect(html).toMatch(/aria-hidden="true">public<\/span>Pública/);
		expect(html).toMatch(/aria-hidden="true">lock<\/span>Privada/);
		expect(html).toContain("Administración: Ana Admin");
		expect(html).toContain("2 comunidades publicadas");
		expect(html).toContain('href="/comunidades/nueva"');
	});

	test("la paginación solo aparece con más de una página", () => {
		expect(renderList("", [summary()], 1)).toMatch(
			/<nav class="collections-pagination community-pagination"[^>]*hidden=""/,
		);
		const html = renderList("?page=2", [summary()], 20);
		expect(html).toContain("Página 2 de 3");
		expect(html).not.toMatch(
			/<nav class="collections-pagination community-pagination"[^>]*hidden/,
		);
	});

	test("los filtros activos se cuentan y el de administración se puede quitar", () => {
		const html = renderList("?visibility=private&admin=u-admin", []);
		expect(html).toContain("2 filtros activos");
		expect(html).toContain("Comunidades que administra Ana Admin.");
		expect(html).toContain("Quitar este filtro");
		expect(html).toContain("Limpiar filtros");
		expect(html).toContain("No hay comunidades publicadas");
	});

	test("el contador concuerda en número", () => {
		expect(String(communitiesCountLabel(1))).toBe("1 comunidad publicada");
		expect(String(communitiesCountLabel(0))).toBe("0 comunidades publicadas");
	});
});

test("el filtro por tipo del contenido lleva el recuento de cada tipo", () => {
	expect(
		typeFilterOptions([
			{ resourceType: "articulo", count: 2 },
			{ resourceType: "video", count: 1 },
		]).map((option) => option.label),
	).toEqual(["Todos los tipos (3)", "Artículo (2)", "Vídeo (1)"]);
});

describe("formulario de comunidad", () => {
	test("cada campo tiene su etiqueta y la modalidad va en un grupo", () => {
		const html = renderToStaticMarkup(
			<CommunityForm
				idPrefix="t"
				initial={initialFromDetail(null)}
				slugEditable
				submitLabel="Enviar solicitud"
				onSubmit={async () => ""}
			/>,
		);
		for (const id of ["t-title", "t-description", "t-cover", "t-slug"]) {
			expect(html).toContain(`for="${id}"`);
			expect(html).toContain(`id="${id}"`);
		}
		expect(html).toContain("<legend>Modalidad *</legend>");
		expect(html).toContain('id="t-keywords"');
		expect(html).toContain("Los campos con * son obligatorios.");
	});

	test("el alias no se edita una vez aprobada", () => {
		const html = renderToStaticMarkup(
			<CommunityForm
				idPrefix="t"
				initial={initialFromDetail(communityDetail())}
				slugEditable={false}
				submitLabel="Guardar"
				onSubmit={async () => ""}
			/>,
		);
		expect(html).not.toContain('id="t-slug"');
		expect(html).toContain('value="Docentes de FP"');
	});

	test("corregir una rechazada enseña el motivo y ofrece reenviar", () => {
		const html = renderToStaticMarkup(
			<CommunityRequestEditor
				detail={communityDetail(
					{ status: "rejected", rejectionReason: "Tema demasiado amplio" },
					{ canEditRequest: true },
				)}
				onSaved={noop}
			/>,
		);
		expect(html).toContain("Motivo: Tema demasiado amplio");
		expect(html).toContain("Guardar y reenviar");
	});
});

describe("gestión de la comunidad", () => {
	const html = renderToStaticMarkup(
		<CommunityManageView
			detail={communityDetail({}, { role: "admin", canManage: true })}
			currentUserId="u-admin"
			requests={[
				{
					id: "r1",
					userId: "u2",
					name: "Bea",
					image: null,
					message: "Doy clase de FP",
					createdAt: "2026-11-03T00:00:00.000Z",
				},
			]}
			invitations={[
				{
					id: "i1",
					email: "invitada@ejemplo.es",
					invitedBy: "u-admin",
					invitedByName: "Ana Admin",
					expiresAt: "2026-11-17T00:00:00.000Z",
					createdAt: "2026-11-03T00:00:00.000Z",
				},
			]}
			memberPage={{ offset: 100, total: 102, limit: 100, onOffset: () => {} }}
			members={[
				{
					id: "u-admin",
					name: "Ana Admin",
					image: null,
					role: "admin",
					joinedAt: "2026-11-02T00:00:00.000Z",
				},
				{
					id: "u3",
					name: "Carlos",
					image: null,
					role: "member",
					joinedAt: "2026-11-02T00:00:00.000Z",
				},
			]}
			onDetailChanged={asyncNoop}
			onListsChanged={asyncNoop}
		/>,
	);

	test("permite gestionar la segunda página", () => {
		expect(html).toContain("Página 2 de 2");
		expect(html).toContain("Expulsar");
	});
	test("tiene los apartados de la gestión", () => {
		for (const title of [
			"Publicación",
			"Datos de la comunidad",
			"Solicitudes de ingreso",
			"Invitar",
			"Miembros",
			"Contenido",
		]) {
			expect(html).toContain(`>${title}</h2>`);
		}
		expect(html).toContain("Despublicar");
	});

	test("las solicitudes se aceptan o rechazan con nombre accesible", () => {
		expect(html).toContain("Doy clase de FP");
		expect(html).toContain('aria-label="Aceptar la solicitud de Bea"');
		expect(html).toContain('aria-label="Rechazar «Bea»"');
	});

	test("las invitaciones pendientes se revocan", () => {
		expect(html).toContain("invitada@ejemplo.es");
		expect(html).toContain(
			'aria-label="Revocar la invitación a invitada@ejemplo.es"',
		);
	});

	test("miembros: nombrar, retirar y expulsar, pero no expulsarse a sí mismo", () => {
		expect(html).toContain('aria-label="Pasar a Ana Admin a miembro"');
		expect(html).toContain('aria-label="Nombrar a Carlos administrador"');
		expect(html).toContain('aria-label="Expulsar a Carlos"');
		expect(html).not.toContain('aria-label="Expulsar a Ana Admin"');
	});

	test("un borrador se publica", () => {
		const draft = renderToStaticMarkup(
			<CommunityManageView
				detail={communityDetail(
					{ status: "draft" },
					{ role: "admin", canManage: true },
				)}
				currentUserId="u-admin"
				requests={[]}
				invitations={[]}
				members={[]}
				onDetailChanged={asyncNoop}
				onListsChanged={asyncNoop}
			/>,
		);
		expect(draft).toContain(">Publicar</button>");
		expect(draft).toContain("No hay solicitudes de ingreso pendientes.");
	});
});

describe("«Mis comunidades»", () => {
	const data: MyCommunities = {
		memberships: [{ ...summary(), role: "admin" }],
		requests: [
			{
				id: "q1",
				slug: "rechazada",
				title: "Rechazada",
				status: "rejected",
				rejectionReason: "Duplicada",
				createdAt: "2026-11-01T00:00:00.000Z",
			},
		],
		joinRequests: [
			{
				communityId: "c9",
				slug: "otra",
				title: "Otra",
				createdAt: "2026-11-01T00:00:00.000Z",
			},
		],
	};
	const invitations: AccountInvitation[] = [
		{
			id: "i1",
			expiresAt: "2026-11-15T00:00:00.000Z",
			createdAt: "2026-11-01T00:00:00.000Z",
			invitedByName: "Ana Admin",
			community: {
				id: "c5",
				slug: "invita",
				title: "Invita",
				visibility: "private",
			},
		},
	];
	const html = renderToStaticMarkup(
		<MyCommunitiesView
			data={data}
			invitations={invitations}
			busy={false}
			onRespond={noop}
			onWithdraw={noop}
		/>,
	);

	test("pertenencias con su rol y gestión para quien administra", () => {
		expect(html).toContain("Docentes de FP");
		expect(html).toContain('href="/comunidades/docentes-fp/gestionar"');
	});

	test("solicitudes de creación con estado y motivo, para corregirlas", () => {
		expect(html).toContain("Rechazada</span>");
		expect(html).toContain("Motivo: Duplicada");
		expect(html).toContain('href="/comunidades/nueva?editar=rechazada"');
		expect(html).toContain("Corregir y reenviar");
	});

	test("invitaciones por responder y solicitudes de ingreso por retirar", () => {
		expect(html).toContain('aria-label="Aceptar la invitación a «Invita»"');
		expect(html).toContain('aria-label="Rechazar la invitación a «Invita»"');
		expect(html).toContain("Te invita Ana Admin");
		expect(html).toContain(
			'aria-label="Retirar la solicitud de ingreso en «Otra»"',
		);
	});
});

describe("enlace de invitación", () => {
	function renderPhase(phase: Parameters<typeof InvitationView>[0]["phase"]) {
		return renderToStaticMarkup(
			<InvitationView phase={phase} busy={false} error="" onRespond={noop} />,
		);
	}

	test("sin sesión pide iniciarla y volver al enlace", () => {
		const html = renderPhase({ kind: "signed-out" });
		expect(html).toContain("Inicia sesión con la cuenta del correo invitado");
		expect(html).toContain('href="/login?volver=%2Fcomunidades%2Finvitacion"');
	});

	test("un enlace no válido da un mensaje genérico", () => {
		for (const kind of ["invalid", "no-token"] as const) {
			const html = renderPhase({ kind });
			expect(html).toContain("Esta invitación no es válida");
			expect(html).toContain('role="alert"');
		}
	});

	test("una invitación válida se acepta o se rechaza", () => {
		const html = renderPhase({
			kind: "ready",
			invitation: {
				id: "i1",
				expiresAt: "2026-11-15T00:00:00.000Z",
				createdAt: "2026-11-01T00:00:00.000Z",
				invitedByName: "Ana Admin",
				community: {
					id: "c1",
					slug: "docentes-fp",
					title: "Docentes de FP",
					visibility: "public",
				},
			},
		});
		expect(html).toContain("Docentes de FP");
		expect(html).toContain("Ana Admin te invita a unirte como miembro.");
		expect(html).toContain("Aceptar la invitación");
		expect(html).toContain(">Rechazar</button>");
	});
});

test("«Está en las comunidades…» solo aparece si hay alguna", () => {
	expect(
		renderToStaticMarkup(<ResourceCommunitiesList communities={[]} />),
	).toBe("");
	const html = renderToStaticMarkup(
		<ResourceCommunitiesList
			communities={[{ id: "c1", slug: "docentes-fp", title: "Docentes de FP" }]}
		/>,
	);
	expect(html).toContain("Está en las comunidades");
	expect(html).toContain('href="/comunidades/docentes-fp"');
});
