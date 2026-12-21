import {
	LEGACY_RESOURCE_TYPES,
	RESOURCE_TYPES,
} from "@procomun/db/resource-types";
import { VALID_LICENSES } from "@procomun/db/validation";

export const LANGUAGE_OPTIONS = [
	{ value: "es", label: "Español" },
	{ value: "en", label: "Inglés" },
	{ value: "ca", label: "Catalán" },
	{ value: "eu", label: "Euskera" },
	{ value: "gl", label: "Gallego" },
] as const;

export const LICENSE_OPTIONS = VALID_LICENSES.map((value) => ({
	value,
	label: value.toUpperCase().replace("CC-", "CC "),
}));

// Derived from RESOURCE_TYPES (packages/db/src/resource-types.ts), the single
// source of truth: only the seven catalogue types are offered for a new choice
// (#594, #793).
export const RESOURCE_TYPE_OPTIONS = RESOURCE_TYPES;

export interface ResourceTypeOption {
	readonly value: string;
	readonly label: string;
}

/**
 * Returns the catalogue types plus the current stored value when it is
 * non-empty and not in the catalogue. This prevents an edit form from silently
 * replacing a pre-catalogue or imported value when another field is saved: a
 * pre-catalogue type (#793) keeps its label, any other value is shown as is.
 *
 * @param currentValue Current resource type stored for the resource.
 * @return Options that preserve the current value when necessary.
 */
export function getResourceTypeOptions(
	currentValue?: string | null,
): readonly ResourceTypeOption[] {
	if (!currentValue?.trim()) {
		return RESOURCE_TYPE_OPTIONS;
	}

	if (RESOURCE_TYPE_OPTIONS.some((option) => option.value === currentValue)) {
		return RESOURCE_TYPE_OPTIONS;
	}

	const legacy = LEGACY_RESOURCE_TYPES.find(
		(type) => type.value === currentValue,
	);
	return [
		{
			value: currentValue,
			label: legacy
				? `${legacy.label} (tipo anterior)`
				: `${currentValue} (valor existente)`,
		},
		...RESOURCE_TYPE_OPTIONS,
	];
}
