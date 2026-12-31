import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TableScrollRegion } from "./TableScrollRegion.tsx";

// La parada de teclado al desbordar se comprueba en el navegador:
// e2e/tests/admin/admin-responsive-overflow.e2e.ts.
describe("TableScrollRegion", () => {
	test("una tabla que cabe no añade paradas de teclado ni regiones (#819)", () => {
		expect(
			renderToStaticMarkup(
				<TableScrollRegion>
					<table />
				</TableScrollRegion>,
			),
		).toBe('<div class="admin-table-overflow"><table></table></div>');
	});
});
