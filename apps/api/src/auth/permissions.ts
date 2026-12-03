import { createAccessControl } from "better-auth/plugins/access";

/**
 * Definición declarativa de permisos por entidad y acción.
 * Referencia: ADR-0008
 */
export const statement = {
	resource: ["create", "read", "update", "delete", "curate", "moderate"],
	collection: ["create", "read", "update", "delete"],
	user: ["create", "read", "update", "delete", "ban"],
} as const;

export const ac = createAccessControl(statement);

// #613: cualquier usuario crea colecciones (nacen privadas). Borrar solo las
// privadas propias depende de la colección: lo decide collectionDeleteError.
export const reader = ac.newRole({
	resource: ["read"],
	collection: ["create", "read", "update"],
});

export const author = ac.newRole({
	resource: ["create", "read", "update"],
	collection: ["create", "read", "update"],
});

export const editor = ac.newRole({
	resource: ["create", "read", "update"],
	collection: ["create", "read", "update"],
});

export const curator = ac.newRole({
	resource: ["create", "read", "update", "curate"],
	collection: ["create", "read", "update", "delete"],
});

export const admin = ac.newRole({
	resource: ["create", "read", "update", "delete", "curate", "moderate"],
	collection: ["create", "read", "update", "delete"],
	user: ["create", "read", "update", "delete", "ban"],
});
