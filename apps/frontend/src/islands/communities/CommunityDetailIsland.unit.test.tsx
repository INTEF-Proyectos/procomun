import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { CommunityViewerInfo } from "../../lib/community-api.ts";
import { overwriteGetLocale } from "../../paraglide/runtime.js";
import { CommunityDetailView } from "./CommunityDetailIsland.tsx";
import { communityDetail } from "./test-fixtures.ts";

function render(
	overrides: Parameters<typeof communityDetail>[0] = {},
	viewer: Partial<CommunityViewerInfo> = {},
	signedIn = true,
) {
	return renderToStaticMarkup(
		<CommunityDetailView
			detail={communityDetail(overrides, viewer)}
			signedIn={signedIn}
			currentUserId={signedIn ? "u-viewer" : null}
			onChanged={() => {}}
		/>,
	);
}

describe("ficha de comunidad (#493 F2)", () => {
	test("muestra los metadatos de #493 y omite los vacíos", () => {
		const html = render();
		expect(html).toContain("<h1>Docentes de FP</h1>");
		expect(html).toContain("Compartimos recursos de formación profesional.");
		expect(html).toContain("Creada por Ana Admin");
		expect(html).toContain("7 visitas");
		expect(html).toContain("3 miembros");
		expect(html).toContain("1 recurso");
		expect(html).toContain(">FP</a>");
		expect(html).toContain("Matemáticas");
		// Sin contexto educativo no hay rótulo vacío.
		expect(html).not.toContain("Contexto educativo");
		// Los administradores enlazan al listado filtrado por ellos.
		expect(html).toContain('href="/comunidades?admin=u-admin"');
	});

	test("la modalidad se dice con texto e icono, no solo con color", () => {
		const html = render({ visibility: "private" }, { canViewContent: false });
		expect(html).toContain("community-badge--private");
		expect(html).toMatch(/aria-hidden="true">lock<\/span>Privada/);
	});

	test("sin sesión invita a iniciar sesión y vuelve a la ficha", () => {
		const html = render({}, {}, false);
		expect(html).toContain("Inicia sesión para solicitar el ingreso");
		expect(html).toContain('href="/login?volver=%2Fcomunidades%2Fdocentes-fp"');
		expect(html).not.toContain("Solicitar ingreso<");
		expect(html).not.toContain("Abandonar la comunidad");
	});

	test("con sesión y sin pertenencia, «Solicitar ingreso»", () => {
		const html = render();
		expect(html).toContain("Solicitar ingreso");
		expect(html).not.toContain("Retirar solicitud");
		expect(html).not.toContain("Gestionar");
		expect(html).not.toContain("Abandonar la comunidad");
	});

	test("con una solicitud pendiente, «Retirar solicitud» y no otra solicitud", () => {
		const html = render({}, { pendingJoinRequest: true });
		expect(html).toContain("Tu solicitud de ingreso está pendiente.");
		expect(html).toContain("Retirar solicitud");
		expect(html).not.toContain("Solicitar ingreso<");
	});

	test("privada para quien no es miembro: explicación en lugar del contenido", () => {
		const html = render(
			{ visibility: "private" },
			{ canViewContent: false, canViewMembers: false },
		);
		expect(html).toContain(
			"El contenido de esta comunidad privada solo lo ven sus miembros.",
		);
		expect(html).toContain("Solicita el ingreso para verlo.");
		expect(html).not.toContain("Buscar en el contenido");
		expect(html).not.toContain('<h2 id="community-members-title"');
	});

	test("privada sin sesión: pide iniciar sesión para verla", () => {
		const html = render(
			{ visibility: "private" },
			{ canViewContent: false },
			false,
		);
		expect(html).toContain("Inicia sesión y solicita el ingreso para verlo.");
	});

	test("con acceso al contenido, buscador interno y filtro por tipo", () => {
		const html = render();
		expect(html).toContain("Buscar en el contenido");
		expect(html).toContain("Tipo de recurso");
		expect(html).toContain("Todos los tipos (0)");
	});

	test("un miembro abandona, invita y ve la lista de miembros", () => {
		const html = render(
			{},
			{ role: "member", canInvite: true, canViewMembers: true },
		);
		expect(html).toContain("Abandonar la comunidad");
		expect(html).toContain("Correo de la persona invitada");
		expect(html).toContain('id="community-members-title"');
		expect(html).not.toContain("Gestionar");
	});

	test("quien no puede invitar no ve el formulario", () => {
		expect(render()).not.toContain("Correo de la persona invitada");
	});

	test("quien administra ve «Gestionar»", () => {
		const html = render({}, { role: "admin", canManage: true });
		expect(html).toContain('href="/comunidades/docentes-fp/gestionar"');
	});

	test("una solicitud rechazada muestra el motivo y se puede corregir", () => {
		const html = render(
			{ status: "rejected", rejectionReason: "Falta concretar el tema" },
			{ canEditRequest: true },
		);
		expect(html).toContain("La solicitud se ha rechazado.");
		expect(html).toContain("Motivo: Falta concretar el tema");
		expect(html).toContain('href="/comunidades/nueva?editar=docentes-fp"');
		// Lo no publicado no cuenta visitas ni ofrece el ingreso.
		expect(html).not.toContain("visitas");
		expect(html).not.toContain("Solicitar ingreso");
	});

	test("los textos siguen el idioma de la interfaz", () => {
		overwriteGetLocale(() => "en");
		try {
			const html = render({ visibility: "private" }, { canViewContent: false });
			expect(html).toContain("Request to join");
			expect(html).toContain("Private");
			expect(html).not.toContain("Solicitar ingreso");
		} finally {
			overwriteGetLocale(() => "es");
		}
	});
});
test("un miembro puede enlazar desde la ficha y un visitante no", () => {
	expect(render({}, { role: "member", canViewContent: true })).toContain(
		"community-link-search",
	);
	expect(render({}, { role: null, canViewContent: true })).not.toContain(
		"community-link-search",
	);
});
