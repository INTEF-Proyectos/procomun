import { expect, test } from "@playwright/test";
import { loginAs } from "../../utils/auth";

const BADGE_KEYS = [
	"badge_novedad_days",
	"badge_destacado_min_ratings",
	"badge_destacado_min_avg",
	"badge_destacado_min_favorites",
];

test("guardar un umbral de badges no reenvía el resto de ajustes de la plataforma (#750)", async ({
	page,
}) => {
	await loginAs(page, "admin");

	// Estado del servidor simulado: los cuatro umbrales y un aviso de portada.
	// El PUT de la API real hace upsert solo de las claves recibidas, así que
	// reenviar una clave con un valor viejo revierte el cambio de otra pestaña.
	const serverSettings: Record<string, string> = {
		badge_novedad_days: "30",
		badge_destacado_min_ratings: "3",
		badge_destacado_min_avg: "4.0",
		badge_destacado_min_favorites: "3",
		announcement_enabled: "true",
		announcement_title: "Aviso antiguo",
		announcement_message: "Mensaje antiguo",
		announcement_variant: "info",
	};
	const putBodies: Record<string, string>[] = [];

	await page.route("**/api/admin/settings", async (route) => {
		if (route.request().method() === "PUT") {
			const body = route.request().postDataJSON() as Record<string, string>;
			putBodies.push(body);
			Object.assign(serverSettings, body);
			return route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify(serverSettings),
			});
		}
		return route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify(serverSettings),
		});
	});

	await page.goto("/admin");

	const novedad = page.getByLabel("Novedad: dias desde creacion");
	await expect(novedad).toHaveValue("30");

	// Otra pestaña cambia el aviso mientras el formulario de badges está abierto.
	serverSettings.announcement_title = "Aviso nuevo";

	await novedad.fill("45");
	await page.getByRole("button", { name: "Guardar cambios" }).click();
	await expect(page.getByText("Configuracion guardada")).toBeVisible();

	expect(putBodies).toHaveLength(1);
	const [put] = putBodies;
	if (!put) throw new Error("no se envió ningún PUT");
	// Solo se envían las cuatro claves de badges...
	expect(Object.keys(put).sort()).toEqual([...BADGE_KEYS].sort());
	// ...así que el aviso conserva el valor que dejó la otra pestaña.
	expect(serverSettings.announcement_title).toBe("Aviso nuevo");
	expect(serverSettings.badge_novedad_days).toBe("45");
});
