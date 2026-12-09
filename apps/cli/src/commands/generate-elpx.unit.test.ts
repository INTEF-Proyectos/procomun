import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEMO_RESOURCES } from "@procomun/db/seed-data";
import { generateDemoElpx } from "./generate-elpx.ts";
import { ELPX_CONTENT } from "./seed-elpx-content.ts";

const outputDir = await mkdtemp(path.join(tmpdir(), "generate-elpx-test-"));
afterAll(() => rm(outputDir, { recursive: true, force: true }));

describe("generateDemoElpx", () => {
	test(
		"genera un .elpx cuyo ZIP pasa la comprobación de CRC de unzip",
		async () => {
			const resource = DEMO_RESOURCES.find(
				(r) => (ELPX_CONTENT[r.id]?.length ?? 0) > 0,
			);
			if (!resource) throw new Error("ningún recurso demo con contenido .elpx");

			const files = await generateDemoElpx([resource], outputDir, {
				log: () => {},
			});
			const filename = files.get(resource.id);
			if (!filename) throw new Error("no se generó el .elpx");
			const elpxPath = path.join(outputDir, filename);

			const proc = Bun.spawn(["unzip", "-tq", elpxPath], {
				stdout: "pipe",
				stderr: "pipe",
			});
			const output = await new Response(proc.stdout).text();
			expect(await proc.exited).toBe(0);
			expect(output).toContain("No errors detected");
		},
		{ timeout: 60_000 },
	);
});
