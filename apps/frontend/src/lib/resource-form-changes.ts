/**
 * Campos del formulario de edición que han cambiado desde que se cargó (#657).
 *
 * Guardar solo lo editado evita que una pestaña abierta hace rato devuelva al
 * servidor valores que otra sesión ya ha corregido, por ejemplo al publicar
 * sin tocar el título.
 */

/** El servidor valida las familias contra los niveles del mismo envío. */
const COUPLED_FIELDS = ["educationalAreas", "professionalFamilyIds"] as const;

function sameValue(a: unknown, b: unknown): boolean {
	return JSON.stringify(a) === JSON.stringify(b);
}

export function changedResourceFields<T extends Record<string, unknown>>(
	loaded: T,
	current: T,
): Partial<T> {
	const changes: Partial<T> = {};
	for (const key of Object.keys(current) as (keyof T)[]) {
		if (!sameValue(loaded[key], current[key])) changes[key] = current[key];
	}
	if (COUPLED_FIELDS.some((field) => field in changes)) {
		for (const field of COUPLED_FIELDS) {
			if (field in current) {
				(changes as Record<string, unknown>)[field] = current[field];
			}
		}
	}
	return changes;
}
