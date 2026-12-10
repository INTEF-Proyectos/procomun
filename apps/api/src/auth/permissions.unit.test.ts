import { describe, expect, test } from "bun:test";
import { ac, admin, author, curator, editor, reader } from "./permissions.ts";

describe("Modelo de permisos RBAC", () => {
	describe("reader", () => {
		test("puede leer recursos", () => {
			expect(reader.authorize({ resource: ["read"] }).success).toBe(true);
		});

		test("puede leer colecciones", () => {
			expect(reader.authorize({ collection: ["read"] }).success).toBe(true);
		});

		test("no puede crear recursos", () => {
			expect(reader.authorize({ resource: ["create"] }).success).toBe(false);
		});

		// #613: cualquier usuario crea y edita sus colecciones (privadas). El
		// borrado de las privadas propias es condicional y lo decide
		// collectionDeleteError, no este modelo declarativo.
		test("puede crear y editar colecciones", () => {
			expect(
				reader.authorize({ collection: ["create", "update"] }).success,
			).toBe(true);
		});

		test("no puede gestionar usuarios", () => {
			expect(reader.authorize({ collection: ["delete"] }).success).toBe(false);
		});
	});

	describe("author", () => {
		test("puede crear recursos", () => {
			expect(author.authorize({ resource: ["create"] }).success).toBe(true);
		});

		test("puede actualizar recursos", () => {
			expect(author.authorize({ resource: ["update"] }).success).toBe(true);
		});

		test("no puede curar recursos", () => {
			expect(author.authorize({ resource: ["curate"] }).success).toBe(false);
		});

		test("no puede borrar recursos", () => {
			expect(author.authorize({ resource: ["delete"] }).success).toBe(false);
		});

		test("puede crear colecciones", () => {
			expect(author.authorize({ collection: ["create"] }).success).toBe(true);
		});

		test("no puede borrar colecciones", () => {
			expect(author.authorize({ collection: ["delete"] }).success).toBe(false);
		});
	});

	describe("editor", () => {
		test("puede crear recursos", () => {
			expect(editor.authorize({ resource: ["create"] }).success).toBe(true);
		});

		test("puede actualizar recursos", () => {
			expect(editor.authorize({ resource: ["update"] }).success).toBe(true);
		});

		test("no puede curar recursos", () => {
			expect(editor.authorize({ resource: ["curate"] }).success).toBe(false);
		});

		test("no puede borrar recursos", () => {
			expect(editor.authorize({ resource: ["delete"] }).success).toBe(false);
		});

		test("puede crear colecciones", () => {
			expect(editor.authorize({ collection: ["create"] }).success).toBe(true);
		});

		test("no puede borrar colecciones", () => {
			expect(editor.authorize({ collection: ["delete"] }).success).toBe(false);
		});
	});

	describe("curator", () => {
		test("puede curar recursos", () => {
			expect(curator.authorize({ resource: ["curate"] }).success).toBe(true);
		});

		test("puede borrar colecciones", () => {
			expect(curator.authorize({ collection: ["delete"] }).success).toBe(true);
		});

		test("no puede moderar recursos", () => {
			expect(curator.authorize({ resource: ["moderate"] }).success).toBe(false);
		});

		test("no puede borrar recursos", () => {
			expect(curator.authorize({ resource: ["delete"] }).success).toBe(false);
		});
	});

	describe("admin", () => {
		test("puede moderar recursos", () => {
			expect(admin.authorize({ resource: ["moderate"] }).success).toBe(true);
		});

		test("puede borrar recursos", () => {
			expect(admin.authorize({ resource: ["delete"] }).success).toBe(true);
		});

		test("puede gestionar usuarios", () => {
			expect(
				admin.authorize({ user: ["create", "delete", "ban"] }).success,
			).toBe(true);
		});

		test("tiene todos los permisos de recurso", () => {
			expect(
				admin.authorize({
					resource: [
						"create",
						"read",
						"update",
						"delete",
						"curate",
						"moderate",
					],
				}).success,
			).toBe(true);
		});
	});

	// Matriz completa de ADR-0008: cada rol, cada entidad y cada acción. Los
	// casos sueltos de arriba no cubrían, por ejemplo, la lectura de recursos de
	// author o la gestión de colecciones de admin, y quitar esos permisos no
	// rompía ningún test (#674).
	const MATRIX = {
		reader: {
			roleDef: reader,
			resource: ["read"],
			// #613: cualquier usuario crea colecciones, que nacen privadas.
			collection: ["create", "read", "update"],
			user: [],
		},
		author: {
			roleDef: author,
			resource: ["create", "read", "update"],
			collection: ["create", "read", "update"],
			user: [],
		},
		editor: {
			roleDef: editor,
			resource: ["create", "read", "update"],
			collection: ["create", "read", "update"],
			user: [],
		},
		curator: {
			roleDef: curator,
			resource: ["create", "read", "update", "curate"],
			collection: ["create", "read", "update", "delete"],
			user: [],
		},
		admin: {
			roleDef: admin,
			resource: ["create", "read", "update", "delete", "curate", "moderate"],
			collection: ["create", "read", "update", "delete"],
			user: ["create", "read", "update", "delete", "ban"],
		},
	} as const;

	for (const [name, { roleDef, ...allowed }] of Object.entries(MATRIX)) {
		test(`${name}: puede exactamente lo que dice la matriz`, () => {
			for (const [entity, actions] of Object.entries(ac.statements)) {
				for (const action of actions) {
					const expected = (
						allowed[entity as keyof typeof allowed] as readonly string[]
					).includes(action);
					expect({
						entity,
						action,
						allowed: roleDef.authorize({ [entity]: [action] }).success,
					}).toEqual({ entity, action, allowed: expected });
				}
			}
		});
	}

	test("access control define las entidades correctas", () => {
		expect(ac.statements).toHaveProperty("resource");
		expect(ac.statements).toHaveProperty("collection");
		expect(ac.statements).toHaveProperty("user");
	});
});
