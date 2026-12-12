import {
	type FormEvent,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import type {
	CatalogKeyword,
	PublicKnowledgeAreaCatalog,
	ResourceKnowledgeArea,
} from "../../lib/api-client.ts";
import {
	type CommunityFormField,
	type CommunityFormValues,
	communityFormErrors,
	communityFormValues,
	communityPayload,
	EMPTY_COMMUNITY_FORM,
} from "../../lib/communities.ts";
import type {
	CommunityDetail,
	CommunityInput,
} from "../../lib/community-api.ts";
import {
	assignmentsToSelections,
	type EducationalSelection,
	selectionsToAssignments,
} from "../../lib/educational-classification.ts";
import { getApiClient } from "../../lib/get-api-client.ts";
import { EducationalClassificationEditor } from "../resources/EducationalClassificationFields.tsx";
import { KeywordCatalogField } from "../resources/KeywordCatalogField.tsx";
import { KnowledgeAreaField } from "../resources/KnowledgeClassificationFields.tsx";
import { apiErrorMessage } from "./CommunityShared.tsx";
import "../admin/AdminPageIsland.css";
import "../../lib/paraglide-client.ts";
import * as m from "../../paraglide/messages.js";

const FIELD_ERRORS: Record<CommunityFormField, () => string> = {
	title: m.community_form_error_title,
	description: m.community_form_error_description,
	coverImageUrl: m.community_form_error_cover,
	visibility: m.community_form_error_visibility,
	slug: m.community_form_error_slug,
};

const FIELD_IDS: Record<CommunityFormField, string> = {
	title: "title",
	description: "description",
	coverImageUrl: "cover",
	visibility: "visibility-public",
	slug: "slug",
};

export interface CommunityFormInitial {
	values: CommunityFormValues;
	keywords: CatalogKeyword[];
	areas: string[];
	educational: EducationalSelection[];
	resourceAreas?: ResourceKnowledgeArea[];
}

export function initialFromDetail(
	detail: CommunityDetail | null,
): CommunityFormInitial {
	if (!detail) {
		return {
			values: EMPTY_COMMUNITY_FORM,
			keywords: [],
			areas: [],
			educational: [],
		};
	}
	return {
		values: communityFormValues(detail),
		keywords: detail.tags,
		areas: detail.knowledgeAreas.map((area) => area.id),
		educational: assignmentsToSelections(detail.educationalAreas ?? []),
		resourceAreas: detail.knowledgeAreas.map((area) => ({
			id: area.id,
			label: area.label,
			blockId: area.blockId ?? "",
			active: true,
		})),
	};
}

/**
 * Formulario de comunidad: solicitud nueva, corrección de una solicitud y
 * edición de metadatos por quien la gestiona. Reutiliza los selectores de
 * etiquetas, áreas y contexto educativo de recursos y colecciones.
 */
export function CommunityForm({
	idPrefix,
	initial,
	slugEditable,
	submitLabel,
	onSubmit,
	extraActions,
}: {
	idPrefix: string;
	initial: CommunityFormInitial;
	slugEditable: boolean;
	submitLabel: string;
	/** Devuelve el mensaje de éxito; los errores se lanzan. */
	onSubmit: (payload: CommunityInput) => Promise<string>;
	extraActions?: React.ReactNode;
}) {
	const [values, setValues] = useState(initial.values);
	const [keywords, setKeywords] = useState(initial.keywords);
	const [areas, setAreas] = useState(initial.areas);
	const [educational, setEducational] = useState(initial.educational);
	const [errors, setErrors] = useState<CommunityFormField[]>([]);
	const [busy, setBusy] = useState(false);
	const [feedback, setFeedback] = useState<{
		message: string;
		error: boolean;
	}>({ message: "", error: false });
	const [catalog, setCatalog] = useState<PublicKnowledgeAreaCatalog | null>(
		null,
	);
	const [catalogFailed, setCatalogFailed] = useState(false);
	const feedbackRef = useRef<HTMLDivElement>(null);

	const loadCatalog = useCallback(() => {
		void getApiClient()
			.then((api) => api.getKnowledgeAreaCatalog())
			.then((loaded) => {
				setCatalog(loaded);
				setCatalogFailed(false);
			})
			.catch(() => setCatalogFailed(true));
	}, []);
	useEffect(loadCatalog, [loadCatalog]);

	function set<K extends keyof CommunityFormValues>(
		key: K,
		value: CommunityFormValues[K],
	) {
		setValues((current) => ({ ...current, [key]: value }));
	}

	async function submit(event: FormEvent) {
		event.preventDefault();
		const nextErrors = communityFormErrors(values, { slugEditable });
		setErrors(nextErrors);
		if (nextErrors.length) {
			setFeedback({ message: m.community_form_has_errors(), error: true });
			const first = nextErrors[0];
			if (first) {
				document.getElementById(`${idPrefix}-${FIELD_IDS[first]}`)?.focus();
			}
			return;
		}
		setBusy(true);
		try {
			const message = await onSubmit(
				communityPayload(
					values,
					{
						keywordIds: keywords.map(({ id }) => id),
						knowledgeAreaIds: areas,
						educationalAreas: selectionsToAssignments(educational),
					},
					{ slugEditable },
				),
			);
			setFeedback({ message, error: false });
		} catch (error) {
			setFeedback({ message: apiErrorMessage(error), error: true });
		} finally {
			setBusy(false);
			feedbackRef.current?.focus();
		}
	}

	const invalid = (field: CommunityFormField) => errors.includes(field);
	const describedBy = (field: CommunityFormField, help?: string) =>
		[help, invalid(field) ? `${idPrefix}-${field}-error` : null]
			.filter(Boolean)
			.join(" ") || undefined;
	const fieldError = (field: CommunityFormField) =>
		invalid(field) ? (
			<p id={`${idPrefix}-${field}-error`} className="community-field-error">
				{FIELD_ERRORS[field]()}
			</p>
		) : null;

	return (
		<form className="community-form" onSubmit={submit} noValidate>
			<p className="community-field-help">{m.community_form_required_note()}</p>
			<div className="community-field">
				<label htmlFor={`${idPrefix}-title`}>
					{m.community_form_title()} *
				</label>
				<input
					id={`${idPrefix}-title`}
					value={values.title}
					required
					maxLength={300}
					aria-invalid={invalid("title") || undefined}
					aria-describedby={describedBy("title")}
					onChange={(event) => set("title", event.currentTarget.value)}
				/>
				{fieldError("title")}
			</div>
			<div className="community-field">
				<label htmlFor={`${idPrefix}-description`}>
					{m.community_form_description()} *
				</label>
				<textarea
					id={`${idPrefix}-description`}
					rows={5}
					required
					value={values.description}
					aria-invalid={invalid("description") || undefined}
					aria-describedby={describedBy("description")}
					onChange={(event) => set("description", event.currentTarget.value)}
				/>
				{fieldError("description")}
			</div>
			<div className="community-field">
				<label htmlFor={`${idPrefix}-cover`}>{m.community_form_cover()}</label>
				<input
					id={`${idPrefix}-cover`}
					type="url"
					placeholder="https://..."
					value={values.coverImageUrl}
					aria-invalid={invalid("coverImageUrl") || undefined}
					aria-describedby={describedBy(
						"coverImageUrl",
						`${idPrefix}-cover-help`,
					)}
					onChange={(event) => set("coverImageUrl", event.currentTarget.value)}
				/>
				<p id={`${idPrefix}-cover-help`} className="community-field-help">
					{m.community_form_cover_help()}
				</p>
				{fieldError("coverImageUrl")}
			</div>
			<fieldset className="community-field">
				<legend>{m.community_visibility_label()} *</legend>
				<div className="community-radio-group">
					<label htmlFor={`${idPrefix}-visibility-public`}>
						<input
							id={`${idPrefix}-visibility-public`}
							type="radio"
							name={`${idPrefix}-visibility`}
							value="public"
							checked={values.visibility === "public"}
							onChange={() => set("visibility", "public")}
						/>
						{m.community_visibility_public()}
					</label>
					<label htmlFor={`${idPrefix}-visibility-private`}>
						<input
							id={`${idPrefix}-visibility-private`}
							type="radio"
							name={`${idPrefix}-visibility`}
							value="private"
							checked={values.visibility === "private"}
							onChange={() => set("visibility", "private")}
						/>
						{m.community_visibility_private()}
					</label>
				</div>
				<p className="community-field-help">
					{m.community_form_visibility_help()}
				</p>
			</fieldset>
			{slugEditable ? (
				<div className="community-field">
					<label htmlFor={`${idPrefix}-slug`}>{m.community_form_slug()}</label>
					<input
						id={`${idPrefix}-slug`}
						value={values.slug}
						maxLength={200}
						autoCapitalize="off"
						spellCheck={false}
						aria-invalid={invalid("slug") || undefined}
						aria-describedby={describedBy("slug", `${idPrefix}-slug-help`)}
						onChange={(event) => set("slug", event.currentTarget.value)}
					/>
					<p id={`${idPrefix}-slug-help`} className="community-field-help">
						{m.community_form_slug_help()}
					</p>
					{fieldError("slug")}
				</div>
			) : null}
			<fieldset className="admin-form-field">
				<legend>{m.community_form_classification()}</legend>
				<KeywordCatalogField
					id={`${idPrefix}-keywords`}
					selected={keywords}
					onChange={setKeywords}
				/>
				<KnowledgeAreaField
					idPrefix={idPrefix}
					catalog={catalog}
					selectedIds={areas}
					onChange={setAreas}
					resourceAreas={initial.resourceAreas}
					onCatalogRetry={catalogFailed ? loadCatalog : undefined}
					requiredToPublish={false}
				/>
				<EducationalClassificationEditor
					subject="Una comunidad"
					idPrefix={idPrefix}
					selections={educational}
					onChange={setEducational}
				/>
			</fieldset>
			<div className="community-actions">
				<button type="submit" className="community-btn" disabled={busy}>
					{busy ? m.community_working() : submitLabel}
				</button>
				{extraActions}
			</div>
			<div
				ref={feedbackRef}
				tabIndex={-1}
				role={feedback.error ? "alert" : "status"}
				aria-live={feedback.error ? "assertive" : "polite"}
				className={
					feedback.message
						? `community-notice${feedback.error ? " community-notice--error" : ""}`
						: undefined
				}
			>
				{feedback.message}
			</div>
		</form>
	);
}
