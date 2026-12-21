import { describe, expect, test } from "bun:test";

import { applySuccessfulCliExit } from "./exit-code.ts";
import { CLI_COMMANDS, loadCommand, printHelp } from "./index.ts";

describe("CLI dispatcher", () => {
	test("lista los comandos públicos", () => {
		expect(CLI_COMMANDS).toContain("seed");
		expect(CLI_COMMANDS).toContain("fts:reindex");
		expect(CLI_COMMANDS).toContain("import:legacy-procomun");
		expect(CLI_COMMANDS).toContain("import:legacy-users");
		expect(CLI_COMMANDS).toContain("import:legacy-itineraries");
		expect(CLI_COMMANDS).toContain("catalog:area-keywords");
		expect(CLI_COMMANDS).toContain("catalog:legacy-areas");
		expect(CLI_COMMANDS).toContain("import:legacy-keywords");
		expect(CLI_COMMANDS).toContain("communities:check");
		expect(CLI_COMMANDS).toContain("simulate:legacy-resource-types");
		expect(CLI_COMMANDS).toContain("communities:expire-invitations");
		expect(CLI_COMMANDS).toContain("import:legacy-communities");
	});

	test("devuelve null para comandos desconocidos", async () => {
		await expect(loadCommand("missing")).resolves.toBeNull();
	});

	test("imprime ayuda sin cargar handlers", () => {
		const lines: string[] = [];

		printHelp({ log: (line) => lines.push(line) });

		expect(lines.join("\n")).toContain("seed");
		expect(lines.join("\n")).toContain("fts:reindex");
		expect(lines.join("\n")).toContain("import:legacy-procomun");
		expect(lines.join("\n")).toContain("--link-authors");
		expect(lines.join("\n")).toContain("import:legacy-users");
		expect(lines.join("\n")).toContain("import:legacy-itineraries");
		expect(lines.join("\n")).toContain("catalog:area-keywords");
		expect(lines.join("\n")).toContain("import:legacy-keywords");
		expect(lines.join("\n")).toContain("import:legacy-communities");
		expect(lines.join("\n")).toContain(
			"import:legacy-communities resolve --community",
		);
		expect(lines.join("\n")).toContain("import:legacy-communities revoke");
	});

	test("un comando que termina bien no propaga el 99 residual de PGlite", () => {
		process.exitCode = 99;
		try {
			expect(applySuccessfulCliExit()).toBe(0);
			expect(process.exitCode).toBe(0);
		} finally {
			process.exitCode = 0;
		}
	});
});

test("la ayuda incluye cada comando registrado, incluidas las miniaturas", () => {
	const lines: string[] = [];
	printHelp({ log: (line) => lines.push(line) });
	for (const command of CLI_COMMANDS) {
		expect(
			lines.some(
				(line) =>
					line.trim().startsWith(`${command} `) || line.trim() === command,
			),
		).toBe(true);
	}
});
