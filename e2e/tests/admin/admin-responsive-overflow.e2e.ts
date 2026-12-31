import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { loginAs } from "../../utils/auth";

// #819: sections wider than the screen scrolled the whole page sideways, and
// the site header left the account menu outside the viewport on tablets.
type AxePage = ConstructorParameters<typeof AxeBuilder>[0]["page"];

// 1024 and up: #826.
const WIDTHS = [320, 390, 768, 769, 1024, 1280, 1440];
const CURATOR_SECTIONS = [
	"dashboard",
	"resources",
	"collections",
	"categories",
	"knowledge-areas",
	"keywords",
	"tags",
	"reports",
];
const ADMIN_SECTIONS = [
	...CURATOR_SECTIONS,
	"analytics",
	"users",
	"communities",
	"api-tokens",
	"announcements",
	"faq",
];

async function open(page: Page, path: string, width: number) {
	await page.setViewportSize({ width, height: 740 });
	// Leaving a page that is still checking the session sends WebKit to /login.
	await page.waitForLoadState("networkidle");
	await page.goto(path);
	await page.waitForLoadState("networkidle");
}

const openSection = async (page: Page, section: string, width: number) => {
	await open(page, `/admin?section=${section}`, width);
	await expect(page.locator("main.admin-content")).toBeVisible();
	await expect(page.getByText(/^Cargando/)).toHaveCount(0);
};

/** Polled: until the icon font loads, its ligatures are wide text. */
async function expectNoOverflow(page: Page, context: string) {
	await expect
		.poll(
			() =>
				page.evaluate(
					() =>
						document.documentElement.scrollWidth -
						document.documentElement.clientWidth,
				),
			{ message: `horizontal overflow in ${context}` },
		)
		.toBeLessThanOrEqual(1);
}

async function expectNoOverflowAtAnyWidth(page: Page, context: string) {
	for (const width of WIDTHS) {
		await page.setViewportSize({ width, height: 740 });
		await expectNoOverflow(page, `${context} at ${width}px`);
	}
}

/** Scrolls as a finger would, clear of the sticky site header. */
const scrollTo = (control: Locator) =>
	control.evaluate((element) =>
		element.scrollIntoView({ block: "center", inline: "center" }),
	);

/** The control is inside the viewport and nothing covers it. */
async function expectReachable(control: Locator, context: string) {
	await expect
		.poll(
			() =>
				control.evaluate((element) => {
					const box = element.getBoundingClientRect();
					const top = document.elementFromPoint(
						box.left + box.width / 2,
						box.top + box.height / 2,
					);
					return (
						box.left >= 0 &&
						box.right <= document.documentElement.clientWidth &&
						element.contains(top)
					);
				}),
			{ message: `${context} is reachable` },
		)
		.toBe(true);
}

function user(index: number) {
	return {
		id: `user-${index}`,
		name: `Nombre-larguísimo-sin-espacios-que-no-cabe-en-un-móvil-${index}`,
		email: `direccion.de.correo.larguisima.para.un.movil.${index}@example.com`,
		role: "author",
		isActive: 1,
		createdAt: "2026-01-01T00:00:00.000Z",
	};
}

async function mockUsers(page: Page, total: number) {
	await page.route(/\/api\/admin\/users\?/, (route) =>
		route.fulfill({
			json: {
				data: Array.from({ length: Math.min(total, 10) }, (_, i) => user(i)),
				total,
				limit: 10,
				offset: 0,
			},
		}),
	);
}

test.use({ hasTouch: true });

for (const [role, sections] of [
	["curator", CURATOR_SECTIONS],
	["admin", ADMIN_SECTIONS],
] as const) {
	test(`ninguna sección desplaza la página en horizontal - ${role}`, async ({
		page,
	}) => {
		test.slow();
		await loginAs(page, role);
		for (const section of sections) {
			await openSection(page, section, 1280);
			await expectNoOverflowAtAnyWidth(page, section);
			if (section !== "analytics") continue;
			for (const tab of ["Usuarios", "Recuentos", "Comunidades"]) {
				await page
					.getByRole("button", { name: tab, exact: true })
					.last()
					.click();
				await page.waitForLoadState("networkidle");
				await expectNoOverflowAtAnyWidth(page, `${section}/${tab}`);
			}
		}

		await openSection(page, "collections", 1280);
		const editor = await page
			.locator(".admin-table a.admin-action-btn--edit")
			.first()
			.getAttribute("href");
		await open(page, editor ?? "", 1280);
		await expect(page.locator(".collection-resource-table-wrap")).toBeVisible();
		await expectNoOverflowAtAnyWidth(page, "collection editor");
	});
}

test("listados vacíos y con textos largos caben en la pantalla", async ({
	page,
}) => {
	await loginAs(page, "admin");
	for (const total of [0, 1000]) {
		await page.unroute(/\/api\/admin\/users\?/);
		await mockUsers(page, total);
		await openSection(page, "users", 320);
		await expect(
			page.getByText(total ? user(0).email : /^No hay usuarios/),
		).toBeVisible();
		await expectNoOverflowAtAnyWidth(page, `users with ${total} rows`);
	}

	// The 100 page buttons and the last action of each row stay reachable.
	await page.setViewportSize({ width: 320, height: 740 });
	for (const control of [
		page.getByRole("button", { name: "Pagina siguiente" }),
		page.getByRole("button", { name: "Eliminar" }).first(),
	]) {
		await control.focus();
		await scrollTo(control);
		await expectReachable(control, "table control");
	}
	await expectNoOverflow(page, "users after scrolling the table");
});

for (const width of [320, 768, 769]) {
	test(`los filtros se usan con el dedo y con el teclado a ${width} px`, async ({
		page,
	}) => {
		await loginAs(page, "admin");
		await openSection(page, "users", width);
		const pills = page.locator(".admin-status-pill");
		await expect(pills).toHaveCount(9);
		for (const pill of await pills.all()) {
			const name = (await pill.textContent()) ?? "";
			await scrollTo(pill);
			await expectReachable(pill, name);
			const height = (await pill.boundingBox())?.height ?? 0;
			expect(Math.round(height)).toBeGreaterThanOrEqual(44);
			await pill.tap();
			await expect(pill).toHaveClass(/admin-status-pill-active/);
		}
		const author = page.getByRole("button", { name: "Autor", exact: true });
		await author.focus();
		await expect(author).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(author).toHaveClass(/admin-status-pill-active/);

		await openSection(page, "resources", width);
		const from = page.getByLabel("Creado desde");
		const type = page.getByLabel("Tipo de recurso");
		for (const field of [from, type]) {
			await scrollTo(field);
			await expectReachable(field, "filter field");
		}
		await from.fill("2026-01-31");
		await expect(from).toHaveValue("2026-01-31");
		await type.selectOption({ index: 1 });
		await expect(type).not.toHaveValue("");
	});
}

for (const width of [320, 768]) {
	test(`el menú de secciones no ensancha la página a ${width} px`, async ({
		page,
	}) => {
		await loginAs(page, "admin");
		for (const section of ["users", "collections"]) {
			await openSection(page, section, width);
			const toggle = page.getByRole("button", {
				name: /^Menú de administración/,
			});
			for (const expanded of ["true", "false"]) {
				await toggle.tap();
				await expect(toggle).toHaveAttribute("aria-expanded", expanded);
				await expectNoOverflow(page, `${section}, menu open: ${expanded}`);
			}
		}
	});
}

test("una tabla sin controles se desplaza con el teclado", async ({ page }) => {
	await loginAs(page, "admin");
	await openSection(page, "analytics", 320);
	const table = page.getByRole("region", { name: "Tabla desplazable" });
	await table.focus();
	await expect(table).toBeFocused();
	// Held like a real key: WebKit stops the scroll when the key is released.
	await page.keyboard.press("ArrowRight", { delay: 300 });
	await expect
		.poll(() => table.evaluate((el) => el.scrollLeft))
		.toBeGreaterThan(0);
	await page.setViewportSize({ width: 1600, height: 740 });
	await expect(table).toHaveCount(0);
});

for (const width of [320, 768]) {
	test(`las fichas de usuario caben a ${width} px`, async ({ page }) => {
		await loginAs(page, "admin");
		await openSection(page, "users", width);
		for (const name of ["Crear usuario", "Ver ficha"]) {
			await page.getByRole("button", { name }).first().click();
			const dialog = page.getByRole("dialog");
			await expect(dialog).toBeVisible();
			await page.waitForLoadState("networkidle");
			await expectNoOverflow(page, name);
			const box = await dialog.boundingBox();
			expect(box?.x).toBeGreaterThanOrEqual(0);
			expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
			await dialog.locator(".admin-dialog-close").click();
			await expect(dialog).toHaveCount(0);
			await expectNoOverflow(page, `${name} closed`);
		}
	});
}

/** Every visible control of the header fits, and the header covers no title. */
async function expectHeaderFits(page: Page, context: string) {
	const nav = page.getByRole("navigation", { name: "Navegación principal" });
	for (const control of await nav.locator("a, button, input").all()) {
		if (!(await control.isVisible())) continue;
		await expectReachable(control, `header control in ${context}`);
	}
	const bottom = await nav.evaluate((el) => el.getBoundingClientRect().bottom);
	const heading = await page.getByRole("heading").first().boundingBox();
	expect(heading?.y, context).toBeGreaterThanOrEqual(bottom);
}

test("la cabecera cabe sin sesión en tabletas y portátiles", async ({
	page,
}) => {
	for (const width of [768, 769, 1023, 1024, 1100]) {
		for (const path of ["/", "/explorar"]) {
			await open(page, path, width);
			const nav = page.getByRole("navigation", {
				name: "Navegación principal",
			});
			for (const name of ["Explorar", "Colecciones", "Ayuda", "Publicar"]) {
				await expect(nav.getByRole("link", { name })).toBeVisible();
			}
			await expectHeaderFits(page, `${path} at ${width}px`);
		}
	}
});

for (const role of ["curator", "admin"] as const) {
	test(`el menú de la cuenta se abre en tabletas y portátiles - ${role}`, async ({
		page,
	}) => {
		await loginAs(page, role);
		for (const [path, width] of [
			["/admin?section=dashboard", 768],
			["/admin?section=dashboard", 769],
			["/admin?section=dashboard", 1023],
			["/admin?section=dashboard", 1024],
			// With the search box in the header, the row is at its widest (#826).
			["/explorar", 1024],
			["/explorar", 1100],
			["/explorar", 1200],
		] as const) {
			await open(page, path, width);
			await expectHeaderFits(page, `${path} at ${width}px`);
			const avatar = page.locator(".pnav-avatar-btn");
			await avatar.tap();
			const items = page.locator(".pnav-dropdown").getByRole("menuitem");
			await expect(items).toHaveCount(6);
			for (const item of await items.all()) {
				await expectReachable(item, `menu item at ${width}px`);
			}
			await expectNoOverflow(page, `open account menu at ${width}px`);
			await page.keyboard.press("Escape");
			await expect(items).toHaveCount(0);
		}
	});
}

test("en una pantalla grande las tablas caben sin desplazarse (#826)", async ({
	page,
}) => {
	await loginAs(page, "admin");
	for (const section of ["users", "resources", "collections"]) {
		await openSection(page, section, 1920);
		await expect(page.locator(".admin-table tbody tr").first()).toBeVisible();
		await expect(
			page.getByRole("region", { name: "Tabla desplazable" }),
		).toHaveCount(0);
	}
});

test("los totales caben en su tarjeta (#826)", async ({ page }) => {
	await loginAs(page, "admin");
	await openSection(page, "resources", 1280);
	const cards = page.locator(".admin-stat-card");
	await expect(cards).toHaveCount(5);
	for (const width of [320, 768, 1024, 1280]) {
		await page.setViewportSize({ width, height: 740 });
		const overflowing = await cards.evaluateAll((els) =>
			els
				.filter((el) => el.scrollWidth > el.clientWidth)
				.map((el) => el.textContent),
		);
		expect(overflowing, `cards at ${width}px`).toEqual([]);
	}
});

test("las páginas públicas caben en el móvil (#826)", async ({ page }) => {
	for (const path of ["/", "/explorar", "/colecciones", "/comunidades"]) {
		await open(page, path, 320);
		for (const width of [320, 390]) {
			await page.setViewportSize({ width, height: 740 });
			await expectNoOverflow(page, `${path} at ${width}px`);
		}
	}
});

for (const [section, width] of [
	["users", 390],
	["analytics", 768],
] as const) {
	test(`${section} cumple WCAG A/AA a ${width} px`, async ({ page }) => {
		await loginAs(page, "admin");
		await openSection(page, section, width);
		const results = await new AxeBuilder({ page: page as unknown as AxePage })
			.withTags(["wcag2a", "wcag2aa"])
			.analyze();
		expect(results.violations).toEqual([]);
	});
}

test("el escritorio conserva la cabecera de una fila y el menú lateral", async ({
	page,
}) => {
	await loginAs(page, "admin");
	await openSection(page, "dashboard", 1280);
	await expectNoOverflow(page, "dashboard at 1280px");
	await expectHeaderFits(page, "dashboard at 1280px");
	const nav = page.getByRole("navigation", { name: "Navegación principal" });
	await expect(nav.getByRole("link", { name: "Administrar" })).toBeVisible();
	const tops = await nav
		.locator(".public-brand, .public-nav-link, .pnav-avatar-btn")
		.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().bottom));
	expect(Math.max(...tops)).toBeLessThanOrEqual(64);
	expect(await page.locator(".admin-sidebar").boundingBox()).toEqual({
		x: 0,
		y: 64,
		width: 256,
		height: 740 - 64,
	});
});
