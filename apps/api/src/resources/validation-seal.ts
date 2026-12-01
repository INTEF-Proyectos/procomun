import * as repo from "@procomun/db/repository";
import { keepsValidationOnEdit } from "@procomun/db/validation-seal";

type Db = Parameters<typeof repo.revokeResourceValidation>[0];

/**
 * Punto único de paso tras cambiar el contenido o los metadatos públicos de
 * un recurso (issue #420, ADR-0049): metadatos, `.elpx` nuevo, adjuntos,
 * etiquetas y versión restaurada. Siempre anota el cambio, para que
 * `--mark-certified` no selle después lo cambiado. Si quien edita no es curator ni admin, o edita un recurso propio,
 * el recurso pierde el sello «Validado» hasta que lo revise otra persona.
 * Devuelve true si lo quitó.
 */
export async function onPublicContentChanged(
	db: Db,
	resourceId: string,
	actor: { id?: string | null; role?: string | null },
) {
	await repo.markResourceContentChanged(db, resourceId);
	if (!keepsValidationOnEdit(actor.role)) {
		return repo.revokeResourceValidation(db, resourceId);
	}
	// Curator o admin: solo lo pierde si el recurso es suyo.
	if (!actor.id) return false;
	return repo.revokeResourceValidation(db, resourceId, {
		createdBy: actor.id,
	});
}
