import { describe, expect, test } from "bun:test";
import { parseMaintenanceRunArgs } from "./maintenance-run.ts";

describe("maintenance:run (#664)", () => {
	test("acepta la ejecución normal y la simulación", () => {
		expect(parseMaintenanceRunArgs([])).toEqual({ dryRun: false });
		expect(parseMaintenanceRunArgs(["--dry-run"])).toEqual({ dryRun: true });
	});

	test("rechaza argumentos desconocidos", () => {
		expect(() => parseMaintenanceRunArgs(["--force"])).toThrow(
			"Uso: maintenance:run [--dry-run]",
		);
	});
});
