import {
	canManageResource,
	DEFAULT_LICENSE,
	MAX_OTHER_AUTHORS_LENGTH,
	resourceEditLockError,
	STATUSES_REQUIRING_COMPLETE_RESOURCE,
	validateCreateResource,
	validateResourceForStatus,
	validateUpdateResource,
} from "@procomun/db/validation";
import { withSealAfterEdit } from "@procomun/db/validation-seal";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { EducationalClassificationEditor } from "../islands/resources/EducationalClassificationFields.tsx";
import { KeywordCatalogField } from "../islands/resources/KeywordCatalogField.tsx";
import {
	KnowledgeAreaField,
	ProfessionalFamilyField,
} from "../islands/resources/KnowledgeClassificationFields.tsx";
import { getResourceTypeOptions } from "../islands/resources/resource-form-options.ts";
import type {
	CatalogKeyword,
	PublicKnowledgeAreaCatalog,
	Resource,
	SessionUser,
} from "../lib/api-client.ts";
import {
	assignmentsToSelections,
	type EducationalSelection,
	selectionsToAssignments,
} from "../lib/educational-classification.ts";
import { getApiClient } from "../lib/get-api-client.ts";
import { familiesToSave } from "../lib/knowledge-area-field.ts";
import {
	createOperationLock,
	type OperationLock,
} from "../lib/operation-lock.ts";
import { url } from "../lib/paths.ts";
import { keepsAccessAfterStatusChange } from "../lib/resource-access.ts";
import { changedResourceFields } from "../lib/resource-form-changes.ts";
import { hasMinRole } from "../lib/shared-utils.ts";
import { statusChangeFeedback } from "../lib/status-change-errors.ts";
import { ValidatedEditWarning } from "../ui/ValidatedBadge.tsx";
import {
	DeleteResourceAction,
	deleteResourceRedirectPath,
} from "./DeleteResourceAction.tsx";
import {
	EditorialActions,
	type EditorialTransitionOptions,
} from "./EditorialActions.tsx";
import { ResourceVersionPanel } from "./ResourceVersionPanel.tsx";
import { ReviewThread } from "./ReviewThread.tsx";
import "../styles/editar.css";
import { LicenseSelectOptions } from "../islands/resources/LicenseSelectOptions.tsx";
import { labelFor } from "../lib/labels.ts";

const STATUS_LABELS: Record<string, { label: string; cssClass: string }> = {
	draft: { label: "Borrador", cssClass: "edit-badge-draft" },
	review: { label: "En revisión", cssClass: "edit-badge-review" },
	changes_requested: {
		label: "Correcciones solicitadas",
		cssClass: "edit-badge-review",
	},
	rejected: { label: "Rechazado", cssClass: "edit-badge-archived" },
	published: { label: "Publicado", cssClass: "edit-badge-published" },
	archived: { label: "Archivado", cssClass: "edit-badge-archived" },
};

const ROLE_LEVELS: Record<string, number> = {
	reader: 0,
	author: 1,
	editor: 2,
	curator: 3,
	admin: 4,
};

type ElpxProject = {
	hash: string;
	elpxFileUrl: string | null;
	originalFilename: string;
	hasPreview: boolean | number;
	previewUrl: string | null;
	metadata: {
		title: string;
		description: string;
		author: string;
		license: string;
		language: string;
		theme?: string;
	} | null;
} | null;

/**
 * Regenera el .elpx del recurso (DEF-008) y devuelve el resultado, o `null` si
 * falla. Sin `theme`, el servidor conserva el estilo actual (#653).
 */
async function regenerateElpx(
	api: Awaited<ReturnType<typeof getApiClient>>,
	id: string,
	doneText: string,
	theme?: string,
) {
	const statusEl = document.getElementById("elpx-auto-status");
	if (!statusEl) return null;
	statusEl.textContent = "Generando paquete .elpx...";
	statusEl.className = "edit-upload-status edit-upload-loading";
	statusEl.style.display = "block";
	try {
		const result = await api.generateElpx(id, theme);
		statusEl.textContent = doneText;
		statusEl.className = "edit-upload-status edit-upload-success";
		setTimeout(() => {
			statusEl.style.display = "none";
		}, 5000);
		return result;
	} catch (err) {
		statusEl.textContent = `Error al generar .elpx: ${(err as Error).message || "Error desconocido"}`;
		statusEl.className = "edit-upload-status edit-upload-error";
		return null;
	}
}

function formatDate(d: string | number | Date | null | undefined) {
	if (!d) return "";
	return new Date(d).toLocaleDateString("es-ES", {
		year: "numeric",
		month: "long",
		day: "numeric",
	});
}

export default function EditarPage() {
	const [searchParams] = useSearchParams();
	const navigate = useNavigate();
	const resourceId = searchParams.get("id");
	const isNew = searchParams.get("new") === "1";

	const [state, setState] = useState<"loading" | "auth" | "notfound" | "ready">(
		"loading",
	);
	const [resource, setResource] = useState<Resource | null>(null);
	// #657: el formulario tal como se cargó o se guardó por última vez.
	const loadedPayloadRef = useRef<Record<string, unknown> | null>(null);
	const [elpx, setElpx] = useState<ElpxProject>(null);
	const [elpxThemes, setElpxThemes] = useState<
		{ name: string; title: string }[]
	>([]);
	const [elpxTheme, setElpxTheme] = useState("base");
	const [elpxBusy, setElpxBusy] = useState(false);
	const [userRole, setUserRole] = useState("reader");
	const [catalogKeywords, setCatalogKeywords] = useState<CatalogKeyword[]>([]);
	const [sessionUser, setSessionUser] = useState<SessionUser | null>(null);
	const [errorMsg, setErrorMsg] = useState("");
	const [successMsg, setSuccessMsg] = useState("");
	const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
	// #657: guardar y cambiar de estado no se solapan. El bloqueo es síncrono
	// (un doble clic llega antes del repintado) y `busy` deshabilita los botones.
	const [busy, setBusy] = useState(false);
	const operationLockRef = useRef<OperationLock | null>(null);
	operationLockRef.current ??= createOperationLock(setBusy);
	const operationLock = operationLockRef.current;
	const [saveBtnText, setSaveBtnText] = useState(
		isNew ? "Crear recurso" : "Guardar cambios",
	);
	const [applyMetaDone, setApplyMetaDone] = useState(false);
	const [educationalSelections, setEducationalSelections] = useState<
		EducationalSelection[]
	>([]);
	const [areaCatalog, setAreaCatalog] =
		useState<PublicKnowledgeAreaCatalog | null>(null);
	const [knowledgeAreaIds, setKnowledgeAreaIds] = useState<string[]>([]);
	const [professionalFamilyIds, setProfessionalFamilyIds] = useState<string[]>(
		[],
	);

	// eXeLearning editor state
	const [exeModalVisible, setExeModalVisible] = useState(false);
	const [exeStatus, setExeStatus] = useState("Cargando...");
	const [exeSaveBtnDisabled, setExeSaveBtnDisabled] = useState(true);
	const [exeSavingOverlayVisible, setExeSavingOverlayVisible] = useState(false);

	const uploadPanelRef = useRef<HTMLDivElement>(null);
	const exeReadyRef = useRef(false);
	const exeSavingRef = useRef(false);
	const exeHasChangesRef = useRef(false);
	const exeElpxHashRef = useRef<string | null>(null);
	const exeElpxFileUrlRef = useRef<string | null>(null);
	const exeElpxFilenameRef = useRef<string | null>(null);
	const exeResourceIdRef = useRef<string | null>(null);
	const reqCounterRef = useRef(0);
	const exeIframeRef = useRef<HTMLIFrameElement>(null);

	// Form field refs
	const titleRef = useRef<HTMLInputElement>(null);
	const descriptionRef = useRef<HTMLTextAreaElement>(null);
	const authorRef = useRef<HTMLInputElement>(null);
	const otherAuthorsRef = useRef<HTMLInputElement>(null);
	const languageRef = useRef<HTMLSelectElement>(null);
	const licenseRef = useRef<HTMLSelectElement>(null);
	const resourceTypeRef = useRef<HTMLSelectElement>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);
	const dropzoneRef = useRef<HTMLElement>(null);
	const uploadStatusRef = useRef<HTMLDivElement>(null);

	const nextReqId = useCallback((p: string) => {
		return `${p}-${Date.now()}-${++reqCounterRef.current}`;
	}, []);

	const postToExe = useCallback(
		(msg: Record<string, unknown>, transferables?: Transferable[]) => {
			exeIframeRef.current?.contentWindow?.postMessage(
				msg,
				"*",
				transferables ?? [],
			);
		},
		[],
	);

	const closeExeEditor = useCallback((force = false) => {
		if (
			exeHasChangesRef.current &&
			!force &&
			!confirm("Hay cambios sin guardar. ¿Cerrar?")
		)
			return;
		setExeModalVisible(false);
		document.body.style.overflow = "";
		// Reset iframe src to stop the editor
		if (exeIframeRef.current) {
			exeIframeRef.current.src = "about:blank";
		}
		exeHasChangesRef.current = false;
	}, []);

	// #420: tras guardar, la API ya ha quitado el sello si quien edita no lo
	// conserva; se refleja en la copia local para retirar el aviso.
	function dropSealIfLost() {
		setResource((current) =>
			current
				? withSealAfterEdit(
						current,
						userRole,
						sessionUser?.id === current.createdBy,
					)
				: current,
		);
	}
	// El uploader se crea una vez; el ref le da siempre el rol y la sesión
	// actuales sin volver a crearlo.
	const dropSealIfLostRef = useRef(dropSealIfLost);
	dropSealIfLostRef.current = dropSealIfLost;

	const handleExeSave = useCallback(
		async (payload: {
			bytes: ArrayBuffer;
			filename: string;
			mimeType: string;
		}) => {
			exeSavingRef.current = true;
			setExeSaveBtnDisabled(true);
			setExeStatus("Guardando...");
			setExeSavingOverlayVisible(true);
			try {
				const blob = new Blob([payload.bytes], {
					type: payload.mimeType || "application/zip",
				});
				const fd = new FormData();
				fd.append("file", blob, payload.filename || "project.elpx");
				const res = await fetch(
					url(`api/admin/elpx/save/${exeResourceIdRef.current}`),
					{
						method: "POST",
						credentials: "include",
						body: fd,
					},
				);
				if (!res.ok) throw new Error("Error al guardar");
				postToExe({
					type: "WP_SAVE_CONFIRMED",
					requestId: nextReqId("confirmed"),
				});
				exeHasChangesRef.current = false;
				setExeStatus("Guardado");
				setExeSavingOverlayVisible(false);
				setTimeout(() => {
					closeExeEditor(true);
					window.location.reload();
				}, 800);
			} catch (err) {
				setExeStatus(`Error: ${(err as Error).message}`);
				setExeSaveBtnDisabled(false);
				setExeSavingOverlayVisible(false);
			} finally {
				exeSavingRef.current = false;
			}
		},
		[postToExe, nextReqId, closeExeEditor],
	);

	const handleExeMessage = useCallback(
		(event: MessageEvent) => {
			if (
				!event.data?.type ||
				event.source !== exeIframeRef.current?.contentWindow
			)
				return;
			switch (event.data.type) {
				case "EXELEARNING_READY":
					exeReadyRef.current = true;
					setExeStatus("Editor listo");
					postToExe({
						type: "CONFIGURE",
						requestId: nextReqId("cfg"),
						data: {
							hideUI: { fileMenu: true, saveButton: true, userMenu: true },
						},
					});
					break;
				case "DOCUMENT_LOADED":
					setExeStatus("Documento cargado");
					setExeSaveBtnDisabled(false);
					break;
				case "DOCUMENT_CHANGED":
					exeHasChangesRef.current = true;
					setExeStatus("Cambios sin guardar");
					setExeSaveBtnDisabled(false);
					break;
				case "WP_SAVE_FILE":
					if (event.data.bytes)
						handleExeSave(
							event.data as {
								bytes: ArrayBuffer;
								filename: string;
								mimeType: string;
							},
						);
					break;
				case "WP_REQUEST_SAVE_ERROR":
					setExeStatus(`Error: ${event.data.error}`);
					setExeSaveBtnDisabled(false);
					exeSavingRef.current = false;
					setExeSavingOverlayVisible(false);
					break;
			}
		},
		[postToExe, nextReqId, handleExeSave],
	);

	useEffect(() => {
		window.addEventListener("message", handleExeMessage);
		return () => window.removeEventListener("message", handleExeMessage);
	}, [handleExeMessage]);

	useEffect(() => {
		function handleBeforeUnload(e: BeforeUnloadEvent) {
			if (exeHasChangesRef.current && exeModalVisible) e.preventDefault();
		}
		window.addEventListener("beforeunload", handleBeforeUnload);
		return () => window.removeEventListener("beforeunload", handleBeforeUnload);
	}, [exeModalVisible]);

	useEffect(() => {
		if (!resourceId) {
			setState("notfound");
			return;
		}
		// Capturado tras la guarda: dentro de `init` (un closure) el narrowing
		// del `if` de arriba ya no aplica.
		const id = resourceId;

		async function init() {
			try {
				const api = await getApiClient();
				const [session, resourceData] = await Promise.all([
					api.getSession().catch(() => null),
					api.getResourceById(id).catch(() => null),
				]);

				if (!session?.user) {
					setState("auth");
					return;
				}
				if (!resourceData) {
					setState("notfound");
					return;
				}

				const role = session.user.role ?? "reader";
				const level = ROLE_LEVELS[role] ?? 0;
				if (level < 1) {
					setState("auth");
					return;
				}

				const elpxData = await api.getElpxProject(id).catch(() => null);
				if (elpxData?.hasPreview && elpxData.previewUrl) {
					resourceData.elpxPreview = {
						hash: elpxData.hash,
						previewUrl: elpxData.previewUrl,
					};
				}

				setResource(resourceData);
				setCatalogKeywords(resourceData.catalogKeywords ?? []);
				setEducationalSelections(
					assignmentsToSelections(resourceData.educationalAreas),
				);
				// #448: también las desactivadas que ya tiene (se marcan).
				setKnowledgeAreaIds(
					(resourceData.knowledgeAreas ?? []).map((area) => area.id),
				);
				setProfessionalFamilyIds(
					(resourceData.professionalFamilies ?? []).map((family) => family.id),
				);
				api
					.getKnowledgeAreaCatalog()
					.then(setAreaCatalog)
					.catch(() => {});
				setElpx(elpxData);
				setElpxTheme(elpxData?.metadata?.theme || "base");
				api
					.getElpxThemes()
					.then(setElpxThemes)
					.catch(() => {});
				setUserRole(role);
				setSessionUser(session.user);
				setSaveBtnText(isNew ? "Crear recurso" : "Guardar cambios");
				setState("ready");
			} catch {
				setState("notfound");
			}
		}

		init();
		// Al crear el recurso la URL pierde `&new=1` y hay que recargarlo para
		// ver la vista previa generada.
	}, [resourceId, isNew]);

	// Regenera el paquete y pinta su vista previa desde el estado: así el iframe
	// se monta aunque el recurso aún no tuviera .elpx. Mientras dura, el selector
	// de estilo queda bloqueado para que no se crucen dos regeneraciones (#653).
	const regenerate = useCallback(
		async (id: string, doneText: string, theme?: string) => {
			setElpxBusy(true);
			const generated = await regenerateElpx(
				await getApiClient(),
				id,
				doneText,
				theme,
			);
			if (generated) {
				setResource(
					(prev) =>
						prev && {
							...prev,
							elpxPreview: generated.previewUrl
								? { hash: generated.elpxHash, previewUrl: generated.previewUrl }
								: null,
						},
				);
				// #420: el .elpx nuevo quita el sello, también al cambiar el estilo.
				dropSealIfLostRef.current();
			}
			setElpxBusy(false);
			return generated !== null;
		},
		[],
	);

	// El subidor se monta en un efecto, cuando React ya ha pintado el panel.
	// Con un setTimeout(0) tras setState("ready"), en producción el panel aún
	// no existía y el selector de archivos no hacía nada (#647).
	useEffect(() => {
		const panel = uploadPanelRef.current;
		if (state !== "ready" || !resourceId || !panel) return;
		const id = resourceId;

		let cancelled = false;
		let uploader: Awaited<
			ReturnType<
				typeof import("../lib/resource-uploader.ts").initResourceUploader
			>
		> = null;
		void (async () => {
			const api = await getApiClient();
			const { initResourceUploader } =
				await import("../lib/resource-uploader.ts");
			if (cancelled) return;
			uploader = await initResourceUploader({
				resourceId: id,
				root: panel,
				api,
				onUploadComplete: isNew
					? undefined
					: async (count) => {
							await regenerate(
								id,
								count > 0
									? `${count} archivo${count !== 1 ? "s" : ""} subido${count !== 1 ? "s" : ""}. Paquete .elpx actualizado.`
									: "Paquete .elpx actualizado.",
							);
						},
			});
			if (cancelled) uploader?.destroy();
		})();

		return () => {
			cancelled = true;
			uploader?.destroy();
		};
	}, [state, resourceId, isNew, regenerate]);

	// #657: referencia para guardar solo lo editado. Se lee del formulario ya
	// pintado, con la misma normalización que al guardar. También cuando un
	// alta pasa a edición sin recargar.
	useEffect(() => {
		if (state !== "ready" || isNew || !resource) return;
		loadedPayloadRef.current = readFormPayload(resource);
		// eslint-disable-next-line react-hooks/exhaustive-deps -- solo al cargar, no en cada edición.
	}, [state, isNew]);

	/**
	 * Valida y guarda lo que hay en el formulario; devuelve si se guardó. Con
	 * `forStatus` comprueba antes lo que exige ese estado, sin guardar nada si
	 * falta algo (#644).
	 */
	async function saveForm(forStatus?: string): Promise<boolean> {
		// El formulario solo se renderiza con state === "ready", que implica
		// resource != null, pero TypeScript no puede correlacionar ambos estados.
		if (!resource) return false;
		setErrorMsg("");
		setSuccessMsg("");
		setFieldErrors({});

		const payload = readFormPayload(resource);
		const validation = isNew
			? validateCreateResource(payload)
			: validateUpdateResource(payload);
		const statusErrors = forStatus
			? validateResourceForStatus(
					{ ...payload, knowledgeAreas: knowledgeAreaIds },
					forStatus,
				).errors
			: [];
		if (!validation.valid || statusErrors.length > 0) {
			const feedback = statusChangeFeedback({
				details: [...validation.errors, ...statusErrors],
			});
			setFieldErrors(feedback.fieldErrors);
			setErrorMsg(
				statusErrors.length > 0
					? feedback.message
					: "Revisa los campos marcados",
			);
			return false;
		}

		// #657: en edición solo se envía lo que ha cambiado en esta pestaña, para
		// no devolver al servidor valores que otra sesión ya ha corregido.
		const changes =
			isNew || !loadedPayloadRef.current
				? payload
				: changedResourceFields(loadedPayloadRef.current, payload);
		if (Object.keys(changes).length === 0) return true;

		setSaveBtnText("Guardando...");

		try {
			const api = await getApiClient();
			const result = await api.updateResource(resource.id, changes);

			if (!result.ok) {
				if (result.details) {
					const errs: Record<string, string> = {};
					result.details.forEach((d: { field: string; message: string }) => {
						errs[d.field] = d.message;
					});
					setFieldErrors(errs);
				}
				setErrorMsg(result.error ?? "Error al guardar");
				return false;
			}

			if (isNew) {
				setSaveBtnText("Generando .elpx...");
				await api.generateElpx(resource.id, elpxTheme);
			} else {
				loadedPayloadRef.current = payload;
				// Las familias que se han borrado al quitar FP ya no se avisan.
				setProfessionalFamilyIds(payload.professionalFamilyIds);
				dropSealIfLost();
			}
			return true;
		} catch {
			setErrorMsg("Error de conexión");
			return false;
		} finally {
			setSaveBtnText(isNew ? "Crear recurso" : "Guardar cambios");
		}
	}

	/** Lo que hay en el formulario, tal como se envía al guardar. */
	function readFormPayload(current: Resource) {
		const author = authorRef.current?.value ?? "";
		const educationalAreas = selectionsToAssignments(educationalSelections);
		return {
			title: titleRef.current?.value ?? "",
			description: descriptionRef.current?.value ?? "",
			// Vacío = «Sin indicar»: se omite para no asignar un idioma (#473).
			language: languageRef.current?.value || undefined,
			license: licenseRef.current?.value ?? DEFAULT_LICENSE,
			resourceType: resourceTypeRef.current?.value ?? "material-de-consulta",
			// Al crear el autor es obligatorio y uno existente no se puede borrar,
			// pero un recurso antiguo sin autor se sigue guardando sin él.
			author: isNew || current.author || author.trim() ? author : undefined,
			// Opcional (issue #417): se envía siempre para poder vaciarlo.
			otherAuthors: otherAuthorsRef.current?.value ?? "",
			keywordIds: catalogKeywords.map((keyword) => keyword.id),
			educationalAreas,
			// #448: sin FP no se guardan familias (el campo avisa antes).
			knowledgeAreaIds,
			professionalFamilyIds: familiesToSave(
				educationalAreas.map((area) => area.categoryId),
				professionalFamilyIds,
			),
		};
	}

	/** Edición del recurso recién creado: la URL del alta lleva `&new=1`. */
	function editPath(id: string) {
		return url(`editar?id=${id}`).replace(window.location.origin, "");
	}

	async function handleFormSubmit(e: React.FormEvent) {
		e.preventDefault();
		if (!resource || !operationLock.tryAcquire()) return;
		try {
			if (!(await saveForm())) return;
			if (isNew) {
				navigate(editPath(resource.id));
				return;
			}
			setSuccessMsg("Cambios guardados correctamente");
			setTimeout(() => setSuccessMsg(""), 3000);
		} finally {
			operationLock.release();
		}
	}

	async function handleWorkflowBtn(
		newStatus: string,
		options?: EditorialTransitionOptions,
	) {
		if (!resource || !operationLock.tryAcquire()) return;
		// Tras el éxito la página se recarga o cambia: sigue bloqueada hasta
		// entonces para no repetir la transición. Tras un error se puede reintentar.
		let leavingPage = false;
		try {
			leavingPage = await changeStatus(resource, newStatus, options);
		} finally {
			if (!leavingPage) operationLock.release();
		}
	}

	/** Guarda si hace falta y cambia el estado; devuelve si se sale de la página. */
	async function changeStatus(
		target: Resource,
		newStatus: string,
		options?: EditorialTransitionOptions,
	): Promise<boolean> {
		// #644: revisar o publicar actúa sobre lo que se ve en el formulario, así
		// que antes se guarda. El servidor valida lo guardado, y pedía campos que
		// ya estaban rellenos pero sin guardar.
		if (
			STATUSES_REQUIRING_COMPLETE_RESOURCE.includes(newStatus) &&
			!(await saveForm(newStatus))
		) {
			return false;
		}
		setErrorMsg("");
		setSuccessMsg("");
		setFieldErrors({});
		try {
			const api = await getApiClient();
			await api.updateResourceStatus(target.id, newStatus, options);
			setSuccessMsg(
				`Estado actualizado a "${labelFor(STATUS_LABELS, newStatus)?.label ?? newStatus}"`,
			);
			// #460: un curator que devuelve a borrador un recurso ajeno deja de
			// poder verlo; vuelve al listado de Administrar en vez de recargar.
			if (
				sessionUser &&
				!keepsAccessAfterStatusChange(sessionUser, target, newStatus)
			) {
				setTimeout(
					() =>
						navigate(
							url("admin?section=resources").replace(
								window.location.origin,
								"",
							),
						),
					800,
				);
				return true;
			}
			// Recargar la URL del alta volvería a abrir el formulario de creación.
			const path = editPath(target.id);
			setTimeout(
				() => (isNew ? window.location.assign(path) : window.location.reload()),
				800,
			);
			return true;
		} catch (error) {
			const feedback = statusChangeFeedback(error);
			setFieldErrors(feedback.fieldErrors);
			setErrorMsg(
				Object.keys(feedback.fieldErrors).length > 0
					? `${feedback.message} Completa los campos y vuelve a intentarlo.`
					: feedback.message,
			);
			// El alta ya está guardada: sigue como edición para no repetirla.
			if (isNew) navigate(editPath(target.id));
			return false;
		}
	}

	function handleApplyElpxMeta() {
		if (!elpx?.metadata) return;
		const m = elpx.metadata;
		if (m.title && titleRef.current) titleRef.current.value = m.title;
		if (m.description && descriptionRef.current)
			descriptionRef.current.value = m.description;
		if (m.author && authorRef.current) authorRef.current.value = m.author;
		if (m.language && languageRef.current) {
			const opt = languageRef.current.querySelector(
				`option[value="${m.language}"]`,
			);
			if (opt) languageRef.current.value = m.language;
		}
		if (m.license && licenseRef.current) {
			const opt = licenseRef.current.querySelector(
				`option[value="${m.license}"]`,
			);
			if (opt) licenseRef.current.value = m.license;
		}
		setApplyMetaDone(true);
	}

	function openExeEditor(
		resId: string,
		elpxHash: string | null,
		elpxFileUrl: string | null,
		elpxFilename: string | null,
	) {
		exeResourceIdRef.current = resId;
		exeElpxHashRef.current = elpxHash;
		exeElpxFileUrlRef.current = elpxFileUrl;
		exeElpxFilenameRef.current = elpxFilename;
		exeReadyRef.current = false;
		exeSavingRef.current = false;
		exeHasChangesRef.current = false;
		setExeSaveBtnDisabled(true);
		setExeStatus("Cargando editor...");
		setExeModalVisible(true);
		document.body.style.overflow = "hidden";

		const editorPage = url("api/v1/exelearning-editor/index.html");
		const elpxParam = elpxFileUrl ? encodeURIComponent(elpxFileUrl) : "";
		if (exeIframeRef.current) {
			exeIframeRef.current.src = `${editorPage}?elpxUrl=${elpxParam}&resourceId=${resId}`;
		}
	}

	function handleExeSaveBtnClick() {
		if (exeSavingRef.current || !exeReadyRef.current) return;
		exeSavingRef.current = true;
		setExeSaveBtnDisabled(true);
		setExeStatus("Exportando...");
		setExeSavingOverlayVisible(true);
		postToExe({ type: "WP_REQUEST_SAVE", requestId: nextReqId("export") });
	}

	async function handleFileUpload(file: File) {
		if (!resource) return;
		const statusEl = uploadStatusRef.current;
		if (!statusEl) return;
		statusEl.textContent = "Subiendo archivo...";
		statusEl.className = "edit-upload-status edit-upload-loading";
		statusEl.style.display = "block";
		try {
			const formData = new FormData();
			formData.append("file", file);
			const res = await fetch(url(`api/admin/elpx/upload/${resource.id}`), {
				method: "POST",
				credentials: "include",
				body: formData,
			});
			if (!res.ok) {
				const err = await res.json().catch(() => ({}));
				throw new Error(
					(err as Record<string, string>).error || "Error al subir",
				);
			}
			statusEl.textContent = `Archivo "${file.name}" subido correctamente. Recargando...`;
			statusEl.className = "edit-upload-status edit-upload-success";
			setTimeout(() => window.location.reload(), 1000);
		} catch (err) {
			statusEl.textContent = `Error: ${(err as Error).message || "No se pudo subir el archivo"}`;
			statusEl.className = "edit-upload-status edit-upload-error";
		}
	}

	if (state === "loading") {
		return (
			<div id="edit-page" className="edit-page">
				<div className="edit-loading">Cargando recurso...</div>
			</div>
		);
	}

	if (state === "auth") {
		return (
			<div id="edit-page" className="edit-page">
				<div className="edit-auth">
					<span className="material-symbols-outlined" aria-hidden="true">
						lock
					</span>
					<p>
						Necesitas <a href={url("login")}>iniciar sesión</a> para editar
						recursos.
					</p>
				</div>
			</div>
		);
	}

	if (state === "notfound") {
		return (
			<div id="edit-page" className="edit-page">
				<div className="edit-auth">
					<span className="material-symbols-outlined" aria-hidden="true">
						search_off
					</span>
					<p>
						Recurso no encontrado. <a href="/">Volver al inicio</a>
					</p>
				</div>
			</div>
		);
	}

	// state === "ready"
	// state solo pasa a "ready" después de setResource(), pero eso TypeScript no
	// lo sabe: la guarda lo hace explícito en vez de afirmarlo con `!`.
	if (!resource) return null;
	const res = resource;
	const resourceTypeOptions = getResourceTypeOptions(
		isNew ? null : res.resourceType,
	);
	const authorRequired = isNew || Boolean(res.author);
	const st =
		labelFor(STATUS_LABELS, res.editorialStatus) ??
		STATUS_LABELS.draft ??
		({ label: res.editorialStatus, cssClass: "" } as const);
	const date = formatDate(res.updatedAt || res.createdAt);
	const previewUrl = res.elpxPreview?.previewUrl ?? "";
	const isAutoGenerated = elpx?.originalFilename === "recurso-generado.elpx";
	// #496: a curator who can only review the resource gets neither its files
	// nor its versions from the API: an empty list here would be misleading.
	const canManage = sessionUser !== null && canManageResource(sessionUser, res);
	const showMultiUpload = canManage && (isNew || !elpx || isAutoGenerated);
	const showDirectUpload = !isNew && elpx !== null && !isAutoGenerated;
	const isCreator = sessionUser?.id === res.createdBy;
	// #496: the creator cannot edit while the resource is in review, nor a
	// curator who can only review it; the server refuses it too. The editorial
	// actions stay available.
	const editLock =
		!isNew && sessionUser ? resourceEditLockError(sessionUser, res) : null;

	return (
		<>
			<div id="edit-page" className="edit-page">
				{/* Header */}
				<div className="edit-header">
					<div className="edit-header-top">
						<span className={`edit-badge ${st.cssClass}`}>{st.label}</span>
						{date && (
							<span className="edit-date">
								<span className="material-symbols-outlined">
									calendar_today
								</span>
								{date}
							</span>
						)}
					</div>
					<a href={url(`recurso?slug=${res.slug}`)} className="edit-view-link">
						<span className="material-symbols-outlined">visibility</span>
						Ver ficha pública
					</a>
				</div>

				{errorMsg && (
					<div className="edit-msg edit-msg-error" role="alert">
						{errorMsg}
					</div>
				)}
				{successMsg && (
					<div className="edit-msg edit-msg-success" role="status">
						{successMsg}
					</div>
				)}
				{editLock && (
					<div className="edit-msg edit-msg-info" role="status">
						{editLock}
					</div>
				)}
				{/* #420: el autor pierde el sello «Validado» si guarda cambios. */}
				<ValidatedEditWarning
					resource={res}
					userRole={userRole}
					isAuthor={isCreator}
				/>

				<form className="edit-grid" onSubmit={handleFormSubmit} noValidate>
					{/* Left column */}
					<fieldset className="edit-main" disabled={editLock !== null}>
						<div className="edit-field edit-field-title">
							<label htmlFor="ed-title">Título</label>
							<input
								type="text"
								id="ed-title"
								ref={titleRef}
								defaultValue={isNew ? "" : res.title}
								required
								placeholder="Título del recurso"
								aria-describedby="ed-title-error"
								aria-invalid={fieldErrors.title ? "true" : undefined}
							/>
							<span id="ed-title-error" className="edit-field-error">
								{fieldErrors.title ?? ""}
							</span>
						</div>

						{previewUrl && (
							<div className="edit-preview-section">
								<div className="edit-preview-header">
									<h3>Previsualización</h3>
									<button
										type="button"
										className="edit-exe-btn"
										onClick={async () => {
											try {
												const api = await getApiClient();
												const elpxData = await api.getElpxProject(res.id);
												if (elpxData) {
													openExeEditor(
														res.id,
														elpxData.hash,
														elpxData.elpxFileUrl,
														elpxData.originalFilename,
													);
												}
											} catch {
												// ignore
											}
										}}
									>
										<span className="material-symbols-outlined">edit_note</span>
										Editar en eXeLearning
									</button>
								</div>
								<div className="edit-preview-wrapper">
									<iframe
										src={previewUrl}
										className="edit-preview-iframe"
										sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
										loading="lazy"
										title="Vista previa"
									/>
								</div>
							</div>
						)}

						{/* Multi-file uploader */}
						{showMultiUpload && (
							<div
								id="edit-multiupload-panel"
								ref={uploadPanelRef}
								className="edit-files-section"
							>
								<h3>Archivos adjuntos</h3>
								{elpxThemes.length > 1 && (
									<div className="edit-field">
										<label htmlFor="ed-elpx-theme">Estilo del recurso</label>
										<select
											id="ed-elpx-theme"
											value={elpxTheme}
											// aria-disabled y no disabled: el selector no pierde el
											// foco de teclado mientras se regenera.
											aria-disabled={elpxBusy || undefined}
											onChange={async (e) => {
												if (elpxBusy) return;
												const theme = e.target.value;
												const confirmed = elpxTheme;
												setElpxTheme(theme);
												// Al crear, el estilo se aplica al guardar.
												if (isNew) return;
												const applied = await regenerate(
													res.id,
													"Estilo aplicado. Paquete .elpx actualizado.",
													theme,
												);
												// Si falla, vuelve al último estilo confirmado.
												if (!applied) setElpxTheme(confirmed);
											}}
										>
											{elpxThemes.map((t) => (
												<option key={t.name} value={t.name}>
													{t.title}
												</option>
											))}
										</select>
									</div>
								)}
								<div
									data-upload-dropzone
									className="edit-dropzone"
									id="edit-multi-dropzone"
								>
									<label className="edit-file-label">
										<span className="material-symbols-outlined">
											upload_file
										</span>
										<span>Seleccionar archivos</span>
										<input data-upload-input type="file" multiple />
									</label>
									<p className="edit-drop-hint">
										o arrastra aquí (PDF, DOCX, imágenes, vídeo…)
									</p>
								</div>
								<div
									data-upload-feedback
									className="edit-upload-status"
									aria-live="polite"
								></div>
								<div className="edit-upload-progress-row">
									<progress
										data-global-progress
										max={100}
										value={0}
										style={{ width: "100%" }}
									/>
									<span
										data-global-progress-label
										style={{ fontSize: "0.85rem", color: "#555" }}
									>
										Sin subidas activas
									</span>
								</div>
								<ul data-upload-queue className="edit-upload-queue">
									<li style={{ color: "#888", fontSize: "0.9rem" }}>
										No hay archivos en cola.
									</li>
								</ul>
								<ul data-persisted-uploads style={{ display: "none" }} />
								<div className="edit-files-list-header">
									<span>Archivos del recurso</span>
								</div>
								<ul data-media-list className="edit-media-list">
									<li style={{ color: "#888", fontSize: "0.9rem" }}>
										No hay archivos adjuntos todavía.
									</li>
								</ul>
								<div
									id="elpx-auto-status"
									className="edit-upload-status"
									style={{ display: "none" }}
									aria-live="polite"
								/>
							</div>
						)}

						{/* Direct .elpx upload */}
						{showDirectUpload && (
							<div className="edit-upload-section">
								<h3>
									{previewUrl
										? "Actualizar archivo .elpx"
										: "Subir archivo .elpx directamente"}
								</h3>
								{/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- arrastrar y soltar es un atajo; el selector de archivo de la zona es la alternativa de teclado. */}
								<section
									ref={dropzoneRef}
									aria-label="Zona para arrastrar el archivo .elpx"
									className="edit-dropzone"
									onDragOver={(e) => {
										e.preventDefault();
										dropzoneRef.current?.classList.add("is-dragover");
									}}
									onDragLeave={() => {
										dropzoneRef.current?.classList.remove("is-dragover");
									}}
									onDrop={(e) => {
										e.preventDefault();
										dropzoneRef.current?.classList.remove("is-dragover");
										const f = e.dataTransfer?.files[0];
										if (f) handleFileUpload(f);
									}}
								>
									<label className="edit-file-label">
										<span className="material-symbols-outlined">
											upload_file
										</span>
										<span>Seleccionar archivo .elpx</span>
										<input
											type="file"
											id="edit-file-input"
											ref={fileInputRef}
											accept=".elpx,.elp"
											onChange={() => {
												const f = fileInputRef.current?.files?.[0];
												if (f) handleFileUpload(f);
											}}
										/>
									</label>
									<p className="edit-drop-hint">o arrastra aquí</p>
								</section>
								<div
									ref={uploadStatusRef}
									id="edit-upload-status"
									className="edit-upload-status"
									style={{ display: "none" }}
								/>
							</div>
						)}

						<div className="edit-field">
							<label htmlFor="ed-description">Descripción</label>
							<textarea
								id="ed-description"
								ref={descriptionRef}
								rows={6}
								required
								placeholder="Describe el contenido, objetivos y destinatarios..."
								defaultValue={isNew ? "" : res.description}
								aria-describedby="ed-description-error"
								aria-invalid={fieldErrors.description ? "true" : undefined}
							/>
							<span id="ed-description-error" className="edit-field-error">
								{fieldErrors.description ?? ""}
							</span>
						</div>

						{isNew && (
							<>
								<div className="edit-form-row">
									<div className="edit-field">
										<label htmlFor="ed-language">Idioma</label>
										<select
											id="ed-language"
											ref={languageRef}
											defaultValue="es"
										>
											<option value="es">Español</option>
											<option value="en">Inglés</option>
											<option value="ca">Catalán</option>
											<option value="eu">Euskera</option>
											<option value="gl">Gallego</option>
										</select>
									</div>
									<div className="edit-field">
										<label htmlFor="ed-license">Licencia</label>
										<select
											id="ed-license"
											ref={licenseRef}
											defaultValue={DEFAULT_LICENSE}
										>
											<LicenseSelectOptions />
										</select>
									</div>
								</div>
								<div className="edit-field">
									<label htmlFor="ed-resourceType">Tipo de recurso</label>
									<select
										id="ed-resourceType"
										ref={resourceTypeRef}
										defaultValue="actividad-didactica"
									>
										{resourceTypeOptions.map((option) => (
											<option key={option.value} value={option.value}>
												{option.label}
											</option>
										))}
									</select>
								</div>
							</>
						)}

						<div className="edit-field">
							<label htmlFor="ed-author">
								{authorRequired ? "Autor *" : "Autor"}
							</label>
							<input
								type="text"
								id="ed-author"
								ref={authorRef}
								required={authorRequired}
								aria-describedby="ed-author-error"
								aria-invalid={fieldErrors.author ? "true" : undefined}
								defaultValue={res.author ?? ""}
								placeholder="Nombre del autor"
							/>
							<span id="ed-author-error" className="edit-field-error">
								{fieldErrors.author ?? ""}
							</span>
						</div>

						<div className="edit-field">
							<label htmlFor="ed-other-authors">
								Otros autores (opcional, separados por comas)
							</label>
							<input
								type="text"
								id="ed-other-authors"
								ref={otherAuthorsRef}
								maxLength={MAX_OTHER_AUTHORS_LENGTH}
								aria-describedby="ed-other-authors-error"
								aria-invalid={fieldErrors.otherAuthors ? "true" : undefined}
								defaultValue={res.otherAuthors ?? ""}
							/>
							<span id="ed-other-authors-error" className="edit-field-error">
								{fieldErrors.otherAuthors ?? ""}
							</span>
						</div>

						<EducationalClassificationEditor
							idPrefix="ed-educational"
							selections={educationalSelections}
							onChange={setEducationalSelections}
						/>

						<ProfessionalFamilyField
							idPrefix="ed"
							catalog={areaCatalog}
							categoryIds={educationalSelections.map(
								(selection) => selection.categoryId,
							)}
							selectedIds={professionalFamilyIds}
							onChange={(ids) => {
								setProfessionalFamilyIds(ids);
								setFieldErrors((current) => ({
									...current,
									professionalFamilyIds: "",
								}));
							}}
							error={fieldErrors.professionalFamilyIds}
						/>

						<KnowledgeAreaField
							idPrefix="ed"
							catalog={areaCatalog}
							selectedIds={knowledgeAreaIds}
							resourceAreas={res.knowledgeAreas}
							onChange={(ids) => {
								setKnowledgeAreaIds(ids);
								setFieldErrors((current) => ({
									...current,
									knowledgeAreaIds: "",
								}));
							}}
							error={fieldErrors.knowledgeAreaIds}
						/>

						<div className="edit-field">
							<KeywordCatalogField
								id="ed-keywords"
								selected={catalogKeywords}
								onChange={setCatalogKeywords}
								canCreate={hasMinRole(userRole, "curator")}
							/>
						</div>

						{canManage && <ResourceVersionPanel />}
					</fieldset>

					{/* Right sidebar */}
					<aside className="edit-sidebar">
						<div className="edit-sidebar-card">
							<h3 className="edit-sidebar-title">Acciones</h3>
							<button
								type="submit"
								className="edit-save-btn"
								disabled={busy || editLock !== null}
							>
								<span className="material-symbols-outlined">save</span>
								{saveBtnText}
							</button>
							<EditorialActions
								status={res.editorialStatus}
								role={userRole}
								isCreator={isCreator}
								onTransition={handleWorkflowBtn}
								disabled={busy}
							/>
							{elpx?.metadata &&
								(elpx.metadata.title || elpx.metadata.description) && (
									<button
										type="button"
										className="edit-wf-btn edit-wf-btn-outline"
										disabled={applyMetaDone || editLock !== null}
										onClick={handleApplyElpxMeta}
									>
										<span className="material-symbols-outlined">
											{applyMetaDone ? "check" : "auto_awesome"}
										</span>
										{applyMetaDone
											? "Metadatos aplicados"
											: "Aplicar metadatos del .elpx"}
									</button>
								)}
							{!isNew && (
								<DeleteResourceAction
									user={sessionUser}
									resource={res}
									onDeleted={() =>
										navigate(
											url(deleteResourceRedirectPath(userRole)).replace(
												window.location.origin,
												"",
											),
										)
									}
								/>
							)}
						</div>

						{/* Metadata card — hidden in creation mode */}
						{!isNew && (
							<fieldset
								className="edit-sidebar-card"
								disabled={editLock !== null}
							>
								<h3 className="edit-sidebar-title">Metadatos</h3>

								<div className="edit-field">
									<label htmlFor="ed-language">Idioma</label>
									<select
										id="ed-language"
										ref={languageRef}
										defaultValue={res.language ?? ""}
									>
										{/* Sin idioma en origen: no se asume español (#473). */}
										{!res.language && <option value="">Sin indicar</option>}
										<option value="es">Español</option>
										<option value="en">Inglés</option>
										<option value="ca">Catalán</option>
										<option value="eu">Euskera</option>
										<option value="gl">Gallego</option>
									</select>
								</div>

								<div className="edit-field">
									<label htmlFor="ed-license">Licencia</label>
									<select
										id="ed-license"
										ref={licenseRef}
										defaultValue={res.license ?? DEFAULT_LICENSE}
									>
										<LicenseSelectOptions />
									</select>
								</div>

								<div className="edit-field">
									<label htmlFor="ed-resourceType">Tipo de recurso</label>
									<select
										id="ed-resourceType"
										ref={resourceTypeRef}
										defaultValue={res.resourceType ?? "material-de-consulta"}
									>
										{resourceTypeOptions.map((option) => (
											<option key={option.value} value={option.value}>
												{option.label}
											</option>
										))}
									</select>
								</div>
							</fieldset>
						)}
					</aside>
				</form>
				{/* #729: fuera del formulario de edición. Dentro, el envío del
				    comentario acababa en el formulario padre (formularios
				    anidados, HTML inválido) y podía guardar cambios sin guardar. */}
				{!isNew ? <ReviewThread resourceId={res.id} /> : null}
			</div>

			{/* eXeLearning editor modal */}
			<div
				id="exe-editor-modal"
				className="exe-modal"
				style={{ display: exeModalVisible ? "flex" : "none" }}
			>
				<div className="exe-modal-bar">
					<div className="exe-modal-bar-left">
						<span className="material-symbols-outlined" aria-hidden="true">
							edit_note
						</span>
						<span className="exe-modal-title">Editor eXeLearning</span>
						<span className="exe-modal-status">{exeStatus}</span>
					</div>
					<div className="exe-modal-bar-right">
						<button
							type="button"
							className="exe-save-btn"
							disabled={exeSaveBtnDisabled}
							onClick={handleExeSaveBtnClick}
						>
							<span className="material-symbols-outlined">save</span>
							Guardar
						</button>
						<button
							type="button"
							className="exe-close-btn"
							onClick={() => closeExeEditor()}
						>
							<span className="material-symbols-outlined">close</span>
						</button>
					</div>
				</div>
				<iframe
					id="exe-iframe"
					ref={exeIframeRef}
					className="exe-modal-iframe"
					src="about:blank"
					title="Editor eXeLearning"
				/>
				{exeSavingOverlayVisible && (
					<div className="exe-saving-overlay">
						<span>Guardando cambios...</span>
					</div>
				)}
			</div>
		</>
	);
}
