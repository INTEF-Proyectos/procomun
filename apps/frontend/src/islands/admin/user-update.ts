/**
 * Resultado de una actualización de cuenta desde el panel (#719): la API
 * devuelve `{ ok: false, error }` en vez de lanzar, y una caída de red sí
 * lanza. Este punto único convierte las dos cosas en un resultado que la
 * interfaz puede enseñar, para no cerrar un diálogo como si se hubiera
 * guardado cuando no.
 */

export type UserUpdateOutcome = { ok: true } | { ok: false; error: string };

export interface UserUpdateApi {
	updateUser(
		id: string,
		data: {
			name?: string | null;
			bio?: string | null;
			role?: string;
			isActive?: boolean;
		},
	): Promise<{ ok: boolean; error?: string }>;
}

const GENERIC_ERROR = "No se pudo actualizar la cuenta. Inténtalo de nuevo.";

export async function runUserUpdate(
	api: UserUpdateApi,
	id: string,
	data: {
		name?: string | null;
		bio?: string | null;
		role?: string;
		isActive?: boolean;
	},
): Promise<UserUpdateOutcome> {
	try {
		const result = await api.updateUser(id, data);
		if (result.ok) return { ok: true };
		return { ok: false, error: result.error?.trim() || GENERIC_ERROR };
	} catch {
		return { ok: false, error: GENERIC_ERROR };
	}
}
