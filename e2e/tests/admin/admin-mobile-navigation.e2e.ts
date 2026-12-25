import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { loginAs } from "../../utils/auth";

// #817: at 768px or less the panel sidebar was hidden with nothing in its place.
type AxePage = ConstructorParameters<typeof AxeBuilder>[0]["page"];

const CURATOR_SECTIONS = [
	["dashboard", "Panel de gestion"],
	["resources", "Recursos"],
	["collections", "Colecciones"],
	["categories", "Categorias"],
	["knowledge-areas", "Áreas de conocimiento"],
	["keywords", "Palabras clave"],
	["tags", "Etiquetas"],
	["reports", "Denuncias"],
] as const;
const ADMIN_SECTIONS = [
	["analytics", "Informes"],
	["users", "Usuarios"],
	["communities", "Comunidades"],
	["api-tokens", "Claves de API"],
	["announcements", "Avisos"],
] as const;

const toggleOf = (page: Page) =>
	page.getByRole("button", { name: /^Menú de administración/ });
const menuOf = (page: Page) =>
	page.getByRole("complementary", { name: "Menu de administracion" });

async function openPanel(page: Page, width: number, section = "dashboard") {
	await page.setViewportSize({ width, height: 740 });
	// Leaving a page that is still checking the session sends WebKit to /login.
	await page.waitForLoadState("networkidle");
	await page.goto(`/admin?section=${section}`);
	await expect(page.locator("main.admin-content")).toBeVisible();
}

/** The element is inside the viewport and the site header does not cover it. */
async function expectUncovered(page: Page, selector: string) {
	await expect
		.poll(() =>
			page.locator(selector).evaluate((element) => {
				const box = element.getBoundingClientRect();
				const top = document.elementFromPoint(
					box.left + box.width / 2,
					box.top + 2,
				);
				return (
					box.left >= 0 &&
					box.right <= window.innerWidth &&
					element.contains(top)
				);
			}),
		)
		.toBe(true);
}

/** Neither the element nor its content sticks out sideways. */
const fitsWidth = (page: Page, selector: string) =>
	page.locator(selector).evaluate((element) => {
		const box = element.getBoundingClientRect();
		return (
			box.left >= 0 &&
			box.right <= document.documentElement.clientWidth &&
			element.scrollWidth <= element.clientWidth
		);
	});

for (const role of ["curator", "admin"] as const) {
	test.describe(`Panel móvil - ${role}`, () => {
		test.use({ hasTouch: true });

		for (const width of [320, 390]) {
			test(`llega con el dedo a todas sus secciones a ${width} px`, async ({
				page,
			}) => {
				test.slow();
				await loginAs(page, role);
				const toggle = toggleOf(page);
				const menu = menuOf(page);

				const known = [...CURATOR_SECTIONS, ...ADMIN_SECTIONS];
				const allowed = role === "admin" ? known : CURATOR_SECTIONS;
				for (const [id, label] of allowed) {
					// Start from a section that fits the screen: with a wide one (the
					// filters of Usuarios) tap() miscalculates the point in Chrome.
					await openPanel(
						page,
						width,
						id === "dashboard" ? "knowledge-areas" : "dashboard",
					);
					await expect(menu).toBeHidden();
					// Polled: until the icon font loads, its ligatures are wide text.
					await expect.poll(() => fitsWidth(page, "html")).toBe(true);
					await toggle.tap();
					await expect(toggle).toHaveAttribute("aria-expanded", "true");
					const item = menu.getByRole("button", { name: label, exact: true });
					expect((await item.boundingBox())?.height).toBeGreaterThanOrEqual(44);
					expect(await fitsWidth(page, ".admin-sidebar")).toBe(true);
					await item.tap();

					await expect(menu).toBeHidden();
					await expect(page).toHaveURL(new RegExp(`section=${id}$`));
					await expect(toggle).toHaveAttribute("aria-expanded", "false");
					await expect(toggle).toContainText(label);
					await expect(toggle).toBeFocused();
					await expectUncovered(page, ".admin-nav-toggle");
				}

				if (role === "curator") {
					await toggle.tap();
					for (const [, label] of ADMIN_SECTIONS) {
						await expect(
							menu.getByRole("button", { name: label, exact: true }),
						).toHaveCount(0);
					}
				}
			});
		}

		test("se maneja con el teclado y Escape vuelve al botón", async ({
			page,
			browserName,
		}) => {
			// Safari on macOS only reaches buttons with Option+Tab.
			const tab =
				browserName === "webkit" && process.platform === "darwin"
					? "Alt+Tab"
					: "Tab";
			await loginAs(page, role);
			await openPanel(page, 320, "resources");
			const toggle = toggleOf(page);
			const menu = menuOf(page);

			await toggle.focus();
			await page.keyboard.press("Enter");
			await expect(menu).toBeVisible();
			await expect(
				menu.getByRole("button", { name: "Recursos", exact: true }),
			).toHaveAttribute("aria-current", "page");
			await page.keyboard.press(tab);
			await expect(
				menu.getByRole("button", { name: "Panel de gestion" }),
			).toBeFocused();
			await page.keyboard.press("Escape");
			await expect(menu).toBeHidden();
			await expect(toggle).toBeFocused();

			await page.keyboard.press("Enter");
			const target = menu.getByRole("button", { name: "Denuncias" });
			for (let i = 0; i < 8; i++) {
				await page.keyboard.press(tab);
				await expectUncovered(page, ".admin-nav-item:focus");
			}
			await expect(target).toBeFocused();
			await page.keyboard.press("Enter");
			await expect(menu).toBeHidden();
			await expect(page).toHaveURL(/section=reports$/);
			await expect(toggle).toBeFocused();
		});
	});
}

test("Escape cierra el menú abierto con el ratón", async ({ page }) => {
	await loginAs(page, "admin");
	await openPanel(page, 390);
	await toggleOf(page).click();
	await expect(menuOf(page)).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(menuOf(page)).toBeHidden();
	await expect(toggleOf(page)).toBeFocused();
});

test("los botones de página de las tablas caben a 320 px", async ({ page }) => {
	await loginAs(page, "admin");
	await openPanel(page, 320, "resources");
	const next = page.getByRole("button", { name: "Pagina siguiente" });
	await expect(next).toBeVisible();
	const box = await next.boundingBox();
	expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(320 - 32);
});

test("el menú cumple WCAG A/AA cerrado y abierto", async ({ page }) => {
	await loginAs(page, "admin");
	await openPanel(page, 390);
	const analyze = () =>
		new AxeBuilder({ page: page as unknown as AxePage })
			.include(".admin-shell")
			.withTags(["wcag2a", "wcag2aa"])
			.analyze();

	await expect(toggleOf(page)).toBeVisible();
	expect((await analyze()).violations).toEqual([]);
	await toggleOf(page).click();
	await expect(menuOf(page)).toBeVisible();
	expect((await analyze()).violations).toEqual([]);
});

test("a 768 px hay botón y a partir de 769 px, menú lateral fijo", async ({
	page,
}) => {
	await loginAs(page, "admin");
	await openPanel(page, 768);
	await toggleOf(page).click();
	await expect(menuOf(page)).toBeVisible();
	await expectUncovered(page, ".admin-nav-toggle");

	for (const width of [769, 1280]) {
		await openPanel(page, width);
		await expect(toggleOf(page)).toBeHidden();
		expect(await menuOf(page).boundingBox()).toEqual({
			x: 0,
			y: 64,
			width: 256,
			height: 740 - 64,
		});
		const users = menuOf(page).getByRole("button", { name: "Usuarios" });
		await users.focus();
		await page.keyboard.press("Enter");
		await expect(users).toHaveAttribute("aria-current", "page");
		await expect(users).toBeFocused();
	}
});
