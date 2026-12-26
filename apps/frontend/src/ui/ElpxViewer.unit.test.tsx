import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
	ElpxViewer,
	projectImportError,
	useIsolatedEditor,
} from "./ElpxViewer.tsx";

test("el visor monta el reproductor fuera del contenido y conserva la URL firmada", () => {
	const html = renderToStaticMarkup(
		<ElpxViewer
			title="Vista previa"
			className="visor"
			src="/api/v1/elpx/preview/abcd/firma/"
			loading="lazy"
		/>,
	);
	expect(html).toContain('src="/api/v1/elpx/visor.js"');
	expect(html).toContain('src="/api/v1/elpx/preview/abcd/firma/"');
	expect(html).toContain('sandbox="allow-scripts allow-forms allow-downloads"');
	expect(html).toContain('data-elpx=""');
	expect(html).toContain('referrerPolicy="no-referrer"');
	expect(html).toContain('allowFullScreen=""');
	expect(html).toContain('loading="lazy"');
	expect(html).not.toContain("allow-same-origin");
	expect(html).not.toContain("allow-popups");
});

test("antes de confirmar la disponibilidad solo se ofrece el visor", () => {
	function Actions({ hasProject }: { hasProject: boolean }) {
		return useIsolatedEditor(hasProject) ? "Editar" : "Ver";
	}

	expect(renderToStaticMarkup(<Actions hasProject />)).toBe("Ver");
	expect(renderToStaticMarkup(<Actions hasProject={false} />)).toBe("Ver");
});

test("un proyecto existente exige confirmación explícita de la importación", () => {
	const loaded = { type: "DOCUMENT_LOADED" };
	expect(projectImportError({ ...loaded, projectImported: true })).toBeNull();
	expect(projectImportError(loaded)).toContain("Actualiza");
	expect(projectImportError({ ...loaded, projectImported: "true" })).toContain(
		"Actualiza",
	);
	expect(projectImportError({ type: "DOCUMENT_LOAD_ERROR" })).toContain(
		"El archivo original se conserva",
	);
	expect(projectImportError({ type: "EXELEARNING_READY" })).toBeNull();
});
