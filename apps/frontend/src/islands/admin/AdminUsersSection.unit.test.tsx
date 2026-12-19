import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type {
	UserActivityRecord,
	UserRecord,
	UserResourceRecord,
} from "../../lib/api-client.ts";
import {
	createLatestRequestGuard,
	lastPageFor,
	UserDetailContent,
	type UserDetailData,
	userStatusQuery,
} from "./AdminUsersSection.tsx";

const user: UserRecord = {
	id: "u-1",
	email: "ana@example.test",
	name: "Ana Pérez",
	bio: null,
	role: "author",
	isActive: false,
	lastLoginAt: "2026-06-01T08:30:00.000Z",
	createdAt: "2026-01-01T00:00:00.000Z",
};

const activity: UserActivityRecord = {
	id: "a-1",
	type: "auth_login",
	description: "Inicio de sesión",
	resourceId: null,
	resourceTitle: null,
	resourceSlug: null,
	createdAt: "2026-06-01T08:30:00.000Z",
};

const resource: UserResourceRecord = {
	id: "r-1",
	slug: "mi-recurso",
	title: "Mi recurso",
	resourceType: "documento",
	editorialStatus: "draft",
	createdAt: "2026-02-01T00:00:00.000Z",
	updatedAt: "2026-02-02T00:00:00.000Z",
};

const data: UserDetailData = {
	activity: [activity],
	activityTotal: 1,
	resources: [resource],
	resourcesTotal: 1,
};

describe("ficha de usuario del panel (#719)", () => {
	test("el filtro de estado se traduce al parámetro de la API", () => {
		expect(userStatusQuery("")).toBeUndefined();
		expect(userStatusQuery("active")).toBe("active");
		expect(userStatusQuery("blocked")).toBe("blocked");
	});

	test("solo la última petición del listado puede pintar su respuesta", () => {
		const guard = createLatestRequestGuard();
		const first = guard.begin();
		expect(guard.isLatest(first)).toBe(true);

		// Mientras la primera sigue en vuelo, un filtro nuevo lanza la segunda.
		const second = guard.begin();
		expect(guard.isLatest(first)).toBe(false);
		expect(guard.isLatest(second)).toBe(true);
	});

	test("la ficha muestra el último acceso autenticado", () => {
		const html = renderToStaticMarkup(
			<UserDetailContent user={user} data={data} />,
		);
		expect(html).toContain("Último acceso autenticado");
		expect(html).toContain("2026");
		expect(html).not.toContain("Sin accesos registrados");
	});

	test("sin accesos registrados lo dice en vez de inventar una fecha", () => {
		const html = renderToStaticMarkup(
			<UserDetailContent user={{ ...user, lastLoginAt: null }} data={data} />,
		);
		expect(html).toContain("Sin accesos registrados");
	});

	test("la ficha lista los recursos asociados y enlaza a su edición", () => {
		const html = renderToStaticMarkup(
			<UserDetailContent user={user} data={data} />,
		);
		expect(html).toContain("Recursos asociados (1)");
		expect(html).toContain("Mi recurso");
		expect(html).toContain('href="/editar?id=r-1"');
	});

	test("la ficha lista la actividad disponible de la cuenta", () => {
		const html = renderToStaticMarkup(
			<UserDetailContent user={user} data={data} />,
		);
		expect(html).toContain("Actividad disponible (1)");
		expect(html).toContain("Inicio de sesión");
	});

	test("el estado bloqueado se distingue en la cabecera", () => {
		const html = renderToStaticMarkup(
			<UserDetailContent user={user} data={data} />,
		);
		expect(html).toContain("Bloqueado");
	});

	test("la última página válida se recalcula cuando baja el total", () => {
		expect(lastPageFor(0)).toBe(1);
		expect(lastPageFor(10)).toBe(1);
		expect(lastPageFor(11)).toBe(2);
		expect(lastPageFor(21)).toBe(3);
	});

	test("un error de actividad ofrece reintento y conserva los recursos", () => {
		const html = renderToStaticMarkup(
			<UserDetailContent
				user={user}
				data={data}
				activityError="No se pudo cargar la actividad: Error interno"
				onRetryActivity={() => {}}
			/>,
		);
		expect(html).toContain('role="alert"');
		expect(html).toContain("No se pudo cargar la actividad");
		expect(html).toContain("Reintentar");
		expect(html).toContain("Mi recurso");
	});

	test("un error de recursos ofrece reintento y conserva la actividad", () => {
		const html = renderToStaticMarkup(
			<UserDetailContent
				user={user}
				data={data}
				resourcesError="No se pudieron cargar los recursos: HTTP 500"
				onRetryResources={() => {}}
			/>,
		);
		expect(html).toContain("No se pudieron cargar los recursos");
		expect(html).toContain("Reintentar");
		expect(html).toContain("Inicio de sesión");
	});
});
