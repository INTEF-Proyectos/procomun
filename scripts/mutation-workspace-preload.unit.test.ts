import { describe, expect, test } from "bun:test";
import { toSandboxPath } from "./mutation-workspace-preload.ts";

const repo = "/repo";
const sandbox = "/repo/.mutation/tmp/db/sandbox-1";

describe("toSandboxPath", () => {
	test("lleva un fichero del workspace a su copia en el sandbox", () => {
		expect(
			toSandboxPath("/repo/packages/db/src/validation.ts", repo, sandbox),
		).toBe("/repo/.mutation/tmp/db/sandbox-1/packages/db/src/validation.ts");
	});

	test("fuera del sandbox no cambia nada", () => {
		expect(
			toSandboxPath("/repo/packages/db/src/validation.ts", repo, repo),
		).toBeUndefined();
	});

	test("no toca dependencias ni rutas de fuera del repositorio", () => {
		expect(
			toSandboxPath("/repo/node_modules/drizzle-orm/index.js", repo, sandbox),
		).toBeUndefined();
		expect(
			toSandboxPath("/repo/apps/api/node_modules/zod/index.js", repo, sandbox),
		).toBeUndefined();
		expect(
			toSandboxPath("/otro/packages/db/x.ts", repo, sandbox),
		).toBeUndefined();
	});
});
