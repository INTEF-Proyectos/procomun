import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AdminTable } from "./AdminTable.tsx";

type Row = { id: string; title: string };

const rows: Row[] = [
	{ id: "a", title: "Primero" },
	{ id: "b", title: "Segundo" },
];

const columns = [
	{ key: "title", label: "Título", render: (row: Row) => row.title },
];

describe("AdminTable — selección múltiple (#718)", () => {
	test("sin selectable no pinta casillas", () => {
		const html = renderToStaticMarkup(
			<AdminTable columns={columns} data={rows} getKey={(row) => row.id} />,
		);

		expect(html).not.toContain('type="checkbox"');
	});

	test("con selectable pinta cabecera y una casilla por fila", () => {
		const html = renderToStaticMarkup(
			<AdminTable
				columns={columns}
				data={rows}
				getKey={(row) => row.id}
				selectable
				selectedKeys={new Set(["b"])}
				onToggleRow={() => undefined}
				onToggleAll={() => undefined}
				rowSelectionLabel={(row) => `Seleccionar ${row.title}`}
			/>,
		);

		expect(html).toContain(
			'aria-label="Seleccionar todos los recursos de la página"',
		);
		expect(html).toContain('aria-label="Seleccionar Primero"');
		expect(html).toContain('aria-label="Seleccionar Segundo"');
		// Solo la fila marcada sale checked.
		expect(html.match(/checked=""/g)).toHaveLength(1);
	});

	test("las filas sin permiso salen deshabilitadas", () => {
		const html = renderToStaticMarkup(
			<AdminTable
				columns={columns}
				data={rows}
				getKey={(row) => row.id}
				selectable
				isRowSelectable={(row) => row.id === "a"}
				rowSelectionLabel={(row) => `Seleccionar ${row.title}`}
			/>,
		);

		expect(html).toMatch(
			/aria-label="Seleccionar Primero"[^>]*\/>|disabled[^>]*aria-label="Seleccionar Segundo"/,
		);
		expect(html).toContain('aria-label="Seleccionar Segundo"');
		expect(html.match(/disabled=""/g)).toHaveLength(1);
	});
});
