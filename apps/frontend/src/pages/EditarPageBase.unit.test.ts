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

	test("recarga el recurso al pasar de nuevo a editar (isNew en las dependencias)", () => {
		// Al crear, la URL pierde `&new=1`; sin recargar no aparece la vista
		// previa del paquete recién generado.
		expect(src).toContain("}, [resourceId, isNew]);");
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
			/async function handleWorkflowBtn\(\s*newStatus: string,\s*options\?: EditorialTransitionOptions,\s*\) \{\s*if \(!resource \|\| !operationLock\.tryAcquire\(\)\) return;/,
		);
	});

	test("los botones se deshabilitan mientras dura", () => {
		expect(src).toMatch(
			/className="edit-save-btn"\s*disabled=\{busy \|\| editLock !== null\}/,
		);
		expect(src).toMatch(
			/onTransition=\{handleWorkflowBtn\}\s*disabled=\{busy\}/,
		);
	});
});

test("el guardado común genera una sola vez el .elpx del alta con el estilo elegido (#654, #657)", () => {
	const saveForm = src.slice(
		src.indexOf("async function saveForm("),
		src.indexOf("function readFormPayload("),
	);
	expect(saveForm).toMatch(
		/if \(isNew\) \{\s*setSaveBtnText\("Generando \.elpx\.\.\."\);\s*await api\.generateElpx\(resource\.id, elpxTheme\);/,
	);
	expect(src.match(/api\.generateElpx\(resource\.id\b/g)).toHaveLength(1);
});

describe("EditarPageBase — edición bloqueada en revisión (#496)", () => {
	test("usa la misma regla que el servidor y avisa de cómo desbloquearlo", () => {
		expect(src).toContain("resourceEditLockError(sessionUser, res)");
		expect(src).toMatch(/className="edit-msg edit-msg-info" role="status"/);
	});

	test("sin permiso de gestión no se muestran los archivos, que la API no entrega", () => {
		expect(src).toContain("canManageResource(sessionUser, res)");
		expect(src).toMatch(/showMultiUpload =\s*canManage &&/);
		expect(src).toMatch(/\{canManage && <ResourceVersionPanel \/>\}/);
	});

	test("deshabilita los campos y el guardado, pero no las acciones editoriales", () => {
		expect(src).toMatch(
			/<fieldset className="edit-main" disabled=\{editLock !== null\}>/,
		);
		expect(src).toMatch(
			/<fieldset\s*className="edit-sidebar-card"\s*disabled=\{editLock !== null\}\s*>/,
		);
		expect(src).toMatch(
			/onTransition=\{handleWorkflowBtn\}\s*disabled=\{busy\}/,
		);
		expect(src).toContain("isCreator={isCreator}");
	});
});
