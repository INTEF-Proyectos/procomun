import { expect, test } from "@playwright/test";
import { loginAs } from "../../utils/auth";

/**
 * Flujo principal de comunidades (#493 F2) contra la API real: una cuenta
 * solicita una comunidad privada, el admin la aprueba en el panel, aparece en
 * el listado, quien no es miembro ve la explicación en lugar del contenido y
 * solicita el ingreso, y quien la administra lo acepta.
 *
 * Cada ejecución crea su propia comunidad con un título único.
 */
test("solicitar, aprobar, listar y pedir el ingreso en una comunidad privada", async ({
	browser,
}) => {
	const title = `Comunidad e2e ${Date.now().toString(36)}`;

	// 1. La editora solicita la comunidad.
	const requester = await browser.newPage();
	await loginAs(requester, "editor");
	await requester.goto("/comunidades/nueva");
	await requester.getByLabel(/^Título/).fill(title);
	await requester
		.getByLabel(/^Descripción/)
		.fill("Comunidad creada por el e2e.");
	await requester.getByLabel("Privada").check();
	await requester.getByRole("button", { name: "Enviar solicitud" }).click();
	await expect(
		requester.getByRole("heading", { name: "Solicitud enviada" }),
	).toBeFocused();

	// 2. El admin la aprueba desde «Solicitudes de comunidad».
	const admin = await browser.newPage();
	await loginAs(admin, "admin");
	await admin.goto("/admin?section=communities");
	await admin.getByRole("button", { name: `Aprobar «${title}»` }).click();
	await expect(admin.getByRole("status")).toContainText("aprobada y publicada");

	// 3. Sale en el listado público con su modalidad en texto.
	const visitor = await browser.newPage();
	await visitor.goto("/comunidades");
	const search = visitor.getByLabel("Buscar comunidades");
	await search.fill(title);
	await search.press("Enter");
	const card = visitor.getByRole("article").filter({ hasText: title });
	await expect(card).toContainText("Privada");
	await card.getByRole("link", { name: title }).click();
	await expect(visitor.getByRole("heading", { level: 1 })).toHaveText(title);
	await expect(
		visitor.getByText("solo lo ven sus miembros", { exact: false }),
	).toBeVisible();

	// 4. Una lectora pide el ingreso con un mensaje.
	const reader = await browser.newPage();
	await loginAs(reader, "reader");
	await reader.goto(visitor.url());
	await reader.getByRole("button", { name: "Solicitar ingreso" }).click();
	await reader
		.getByLabel(/Mensaje para quien administra/)
		.fill("Doy clase en FP.");
	await reader.getByRole("button", { name: "Enviar solicitud" }).click();
	await expect(
		reader.getByText("Tu solicitud de ingreso está pendiente."),
	).toBeVisible();

	// 5. Quien la pidió ya la administra y acepta la solicitud.
	await requester.goto(`${new URL(visitor.url()).pathname}/gestionar`);
	await requester
		.getByRole("button", { name: /Aceptar la solicitud de/ })
		.click();
	await expect(requester.getByText("ya es miembro").first()).toBeVisible();

	// 6. La lectora ya ve el contenido.
	await reader.reload();
	await expect(reader.getByLabel("Buscar en el contenido")).toBeVisible();
	await expect(
		reader.getByRole("button", { name: "Abandonar la comunidad" }),
	).toBeVisible();
});
