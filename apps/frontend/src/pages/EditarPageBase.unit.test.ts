import { describe, expect, test } from "bun:test";

const src = await Bun.file(
	new URL("./EditarPageBase.tsx", import.meta.url).pathname,
).text();

describe("EditarPageBase — subidor de archivos (#647)", () => {
	test("no busca el panel en el DOM desde un setTimeout tras setState", () => {
		// En el build de producción el temporizador salta antes de que React
		// monte el panel: getElementById devuelve null y el subidor no arranca.
		expect(src).not.toContain('getElementById("edit-multiupload-panel")');
	});

	test("inicializa el subidor con un ref al panel desde un efecto", () => {
		expect(src).toContain("ref={uploadPanelRef}");
		expect(src).toMatch(
			/useEffect\(\(\) => \{\s*const panel = uploadPanelRef\.current;/,
		);
	});
});

describe("EditarPageBase — revisar y publicar (#644)", () => {
	test("guardan el formulario antes de cambiar el estado", () => {
		// El servidor valida lo guardado: sin guardar antes, pedía campos que ya
		// estaban rellenos en pantalla, como las áreas de conocimiento.
		expect(src).toMatch(
			/STATUSES_REQUIRING_COMPLETE_RESOURCE\.includes\(newStatus\) &&\s*!\(await saveForm\(newStatus\)\)/,
		);
	});
});

test("actualiza el sello al guardar una edición antes de devolver éxito (#420)", () => {
	expect(src).toMatch(
		/setProfessionalFamilyIds\(payload\.professionalFamilyIds\);\s*dropSealIfLost\(\);\s*\}\s*return true;/,
	);
});

describe("EditarPageBase — guardar sin pisar otra sesión (#657)", () => {
	test("en edición solo envía los campos cambiados desde la carga", () => {
		expect(src).toMatch(
			/changedResourceFields\(\s*loadedPayloadRef\.current,\s*payload,?\s*\)/,
		);
		expect(src).toMatch(/updateResource\(resource\.id,\s*changes\)/);
	});

	test("sin cambios no hace el PATCH", () => {
		expect(src).toMatch(
			/if \(Object\.keys\(changes\)\.length === 0\) return true;/,
		);
	});

	test("lo guardado pasa a ser la nueva referencia", () => {
		expect(src).toMatch(/loadedPayloadRef\.current = payload;/);
	});
});

describe("EditarPageBase — una operación a la vez (#657)", () => {
	test("guardar y cambiar de estado entran por el mismo bloqueo síncrono", () => {
		expect(src).toMatch(
			/async function handleFormSubmit\(e: React\.FormEvent\) \{\s*e\.preventDefault\(\);\s*if \(!resource \|\| !operationLock\.tryAcquire\(\)\) return;/,
		);
		expect(src).toMatch(
			/async function handleWorkflowBtn\(newStatus: string\) \{\s*if \(!resource \|\| !operationLock\.tryAcquire\(\)\) return;/,
		);
	});

	test("los botones se deshabilitan mientras dura", () => {
		expect(src).toMatch(/className="edit-save-btn"\s*disabled=\{busy\}/);
		expect(src).toMatch(
			/onTransition=\{handleWorkflowBtn\}\s*disabled=\{busy\}/,
		);
	});
});
