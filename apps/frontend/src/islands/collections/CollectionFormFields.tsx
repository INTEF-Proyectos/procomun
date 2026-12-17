import { VALID_LANGUAGES } from "@procomun/db/validation";
import type { Dispatch, SetStateAction } from "react";
import type {
	CollectionRecord,
	CollectionVisibility,
	PublicKnowledgeAreaCatalog,
} from "../../lib/api-client.ts";
import type { CollectionMetadata } from "../../lib/collection-editor.ts";
import { languageLabel } from "../../lib/resource-display.ts";
import * as m from "../../paraglide/messages.js";
import { EducationalClassificationEditor } from "../resources/EducationalClassificationFields.tsx";
import { KeywordCatalogField } from "../resources/KeywordCatalogField.tsx";
import { KnowledgeAreaField } from "../resources/KnowledgeClassificationFields.tsx";

export const EDITORIAL_STATUS_LABELS: Record<string, () => string> = {
	draft: m.resource_draft,
	review: m.resource_in_review,
	published: m.resource_published,
	archived: m.resource_archived,
};

export const EDITORIAL_STATUS_BADGES: Record<string, string> = {
	draft: "admin-badge--draft",
	review: "admin-badge--review",
	published: "admin-badge--published",
	archived: "admin-badge--archived",
};

export const VISIBILITY_LABELS: Record<CollectionVisibility, () => string> = {
	private: m.collection_visibility_private,
	public: m.collection_visibility_public,
};

/**
 * Campo «Visibilidad» del alta y de la edición (#613). Quien no es curator lo
 * ve deshabilitado, con una nota que explica por qué (WCAG 3.3.2), enlazada
 * con aria-describedby para que el lector de pantalla la anuncie.
 */
export function CollectionVisibilityField({
	idPrefix,
	value,
	canChange,
	onChange,
}: {
	idPrefix: string;
	value: CollectionVisibility;
	canChange: boolean;
	onChange: (value: CollectionVisibility) => void;
}) {
	const noteId = `${idPrefix}-visibility-note`;
	return (
		<fieldset
			className="admin-form-field"
			aria-describedby={canChange ? undefined : noteId}
			disabled={!canChange}
		>
			<legend>{m.collection_visibility()}</legend>
			{(["private", "public"] as const).map((option) => (
				<label
					key={option}
					className="admin-form-check"
					htmlFor={`${idPrefix}-visibility-${option}`}
				>
					<input
						id={`${idPrefix}-visibility-${option}`}
						type="radio"
						name={`${idPrefix}-visibility`}
						value={option}
						checked={value === option}
						onChange={() => onChange(option)}
					/>
					{VISIBILITY_LABELS[option]()}
				</label>
			))}
			{!canChange && (
				<p id={noteId} className="admin-collection-meta">
					{m.collection_visibility_note()}
				</p>
			)}
		</fieldset>
	);
}

/**
 * Campos técnicos compartidos por el alta (#614) y la edición (#646) de una
 * colección: idioma, palabras clave, áreas de conocimiento y contexto
 * educativo. En la página de edición la leyenda es la de su sección.
 */
export function CollectionMetadataFields({
	idPrefix,
	metadata,
	setMetadata,
	catalog,
	resourceAreas,
	onCatalogRetry,
	legend = "Detalles técnicos",
}: {
	idPrefix: string;
	metadata: CollectionMetadata;
	setMetadata: Dispatch<SetStateAction<CollectionMetadata>>;
	catalog: PublicKnowledgeAreaCatalog | null;
	resourceAreas?: CollectionRecord["knowledgeAreas"];
	onCatalogRetry?: () => void;
	legend?: string;
}) {
	const { language, keywords, areas, educational } = metadata;
	return (
		<fieldset className="admin-form-field">
			<legend>{legend}</legend>
			<label htmlFor={`${idPrefix}-language`}>Idioma</label>
			<select
				id={`${idPrefix}-language`}
				value={language}
				onChange={(event) => {
					const { value } = event.currentTarget;
					setMetadata((current) => ({ ...current, language: value }));
				}}
			>
				<option value="">Sin indicar</option>
				{VALID_LANGUAGES.map((code) => (
					<option key={code} value={code}>
						{languageLabel(code)}
					</option>
				))}
			</select>
			<KeywordCatalogField
				id={`${idPrefix}-keywords`}
				selected={keywords}
				onChange={(keywords) =>
					setMetadata((current) => ({ ...current, keywords }))
				}
			/>
			<KnowledgeAreaField
				idPrefix={idPrefix}
				catalog={catalog}
				selectedIds={areas}
				onChange={(areas) => setMetadata((current) => ({ ...current, areas }))}
				resourceAreas={resourceAreas}
				onCatalogRetry={onCatalogRetry}
				requiredToPublish={false}
			/>
			<EducationalClassificationEditor
				subject="Una colección"
				idPrefix={idPrefix}
				selections={educational}
				onChange={(educational) =>
					setMetadata((current) => ({ ...current, educational }))
				}
			/>
		</fieldset>
	);
}
