import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReviewCommunity } from "../../lib/community-api.ts";
import { ROLE_LEVELS } from "../../lib/shared-utils.ts";
import {
	AdminCommunitiesSection,
	type CommunityQueue,
	communityColumns,
	RejectForm,
} from "./AdminCommunitiesSection.tsx";
import { AdminTable } from "./AdminTable.tsx";
import { SECTION_MIN_ROLE } from "./admin-sections.ts";

const noop = () => {};
const actions = {
	busy: false,
	onApprove: noop,
	onStartReject: noop,
	onStartAssign: noop,
	onDelete: noop,
};

const community: ReviewCommunity = {
	id: "c1",
	slug: "docentes-fp",
	title: "Docentes de FP",
	description: "Compartimos recursos.",
	coverImageUrl: null,
	visibility: "private",
	status: "pending",
	createdAt: "2026-11-01T00:00:00.000Z",
	publishedAt: null,
	memberCount: 0,
	resourceCount: 0,
	admins: [],
	createdBy: "u1",
	createdByName: "Bea Solicitante",
	rejectionReason: null,
};

function renderQueue(queue: CommunityQueue, row = community) {
	return renderToStaticMarkup(
		<AdminTable
			columns={communityColumns(queue, actions)}
			data={[row]}
			getKey={(item) => item.id}
		/>,
	);
}

describe("panel de comunidades (#493 F2)", () => {
	test("solo el admin de la plataforma entra en la sección", () => {
		expect(SECTION_MIN_ROLE.communities).toBe(ROLE_LEVELS.admin);
	});

	test("la cola de solicitudes permite aprobar, rechazar y borrar", () => {
		const html = renderQueue("pending");
		expect(html).toContain("Bea Solicitante");
		expect(html).toContain('href="/comunidades/docentes-fp"');
		expect(html).toContain('aria-label="Aprobar «Docentes de FP»"');
		expect(html).toContain('aria-label="Rechazar «Docentes de FP»"');
		expect(html).toContain('aria-label="Borrar «Docentes de FP»"');
		// La modalidad se lee como texto.
		expect(html).toContain("Privada");
		expect(html).not.toContain("Asignar administrador");
	});

	test("la lista «Sin administrador» permite asignar y borrar", () => {
		const html = renderQueue("without-admin", {
			...community,
			status: "draft",
		});
		expect(html).toContain(
			'aria-label="Asignar administrador a «Docentes de FP»"',
		);
		expect(html).toContain("Borrador");
		expect(html).not.toContain("Aprobar");
	});

	test("rechazar exige un motivo, con etiqueta propia", () => {
		const html = renderToStaticMarkup(
			<RejectForm
				community={community}
				busy={false}
				onCancel={noop}
				onReject={noop}
			/>,
		);
		expect(html).toContain('for="community-reject-c1"');
		expect(html).toContain("Motivo del rechazo de «Docentes de FP» *");
		expect(html).toMatch(/<textarea[^>]*required=""/);
	});

	test("arranca en la cola de solicitudes", () => {
		const html = renderToStaticMarkup(<AdminCommunitiesSection />);
		expect(html).toContain('<h1 id="admin-communities-title">Comunidades</h1>');
		expect(html).toMatch(/aria-pressed="true"[^>]*>Solicitudes de comunidad/);
	});
});

describe("listado completo de comunidades (#775)", () => {
	const published: ReviewCommunity = {
		...community,
		status: "published",
		visibility: "public",
		memberCount: 4,
		admins: [
			{ id: "u1", name: "Bea Solicitante" },
			{ id: "u2", name: "Carlos Admin" },
		],
	};

	test("cada fila muestra tipo, estado, miembros, administradores y fecha", () => {
		const html = renderQueue("all", published);
		expect(html).toContain("Pública");
		expect(html).toContain("Publicada");
		expect(html).toContain(">4<");
		expect(html).toContain("Bea Solicitante, Carlos Admin");
		expect(html).toContain("2026");
	});

	test("enlaza a la gestión de la comunidad, como «Editar» en recursos y colecciones", () => {
		const html = renderQueue("all", published);
		expect(html).toContain('href="/comunidades/docentes-fp/gestionar"');
		expect(html).toContain('aria-label="Gestionar «Docentes de FP»"');
		expect(html).toContain(
			'aria-label="Asignar administrador a «Docentes de FP»"',
		);
		expect(html).toContain('aria-label="Borrar «Docentes de FP»"');
		expect(html).not.toContain("Aprobar");
	});

	test("una solicitud pendiente se aprueba o rechaza, no se gestiona", () => {
		const html = renderQueue("all");
		expect(html).toContain("Sin administrador");
		expect(html).toContain('aria-label="Aprobar «Docentes de FP»"');
		expect(html).toContain('aria-label="Rechazar «Docentes de FP»"');
		expect(html).toContain('aria-label="Borrar «Docentes de FP»"');
		expect(html).not.toContain("/gestionar");
		expect(html).not.toContain("Asignar administrador");
	});

	test("una rechazada solo se borra", () => {
		const html = renderQueue("all", { ...community, status: "rejected" });
		expect(html).toContain('aria-label="Borrar «Docentes de FP»"');
		expect(html).not.toContain("/gestionar");
		expect(html).not.toContain("Aprobar");
		expect(html).not.toContain("Asignar administrador");
	});

	test("tiene búsqueda y filtros de modalidad y estado con etiqueta", () => {
		const html = renderToStaticMarkup(
			<AdminCommunitiesSection initialQueue="all" />,
		);
		expect(html).toMatch(/aria-pressed="true"[^>]*>Todas las comunidades/);
		expect(html).toContain('for="admin-communities-search"');
		expect(html).toContain('for="admin-communities-visibility"');
		expect(html).toContain('for="admin-communities-status"');
		expect(html).toContain('<option value="private">Privada</option>');
		expect(html).toContain('<option value="rejected">Rechazada</option>');
	});
});
