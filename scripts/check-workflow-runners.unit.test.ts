import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";

/**
 * #789: el repositorio es público, así que un job que pueda acabar en un runner
 * autoalojado ejecutaría en esa máquina el código de cualquier PR. Solo se
 * admiten etiquetas literales de runners de GitHub: una expresión (`vars.*`,
 * `matrix.*`) permitiría cambiar el destino sin tocar el workflow.
 */
const WORKFLOWS_DIR = ".github/workflows";
const GITHUB_HOSTED = /^ubuntu-(latest|\d+\.\d+)$/;

type Job = { "runs-on"?: unknown; uses?: string };

test("todos los jobs corren en runners de GitHub", () => {
	const rejected: string[] = [];
	let checked = 0;
	for (const file of readdirSync(WORKFLOWS_DIR)) {
		if (!/\.ya?ml$/.test(file)) continue;
		const { jobs } = Bun.YAML.parse(
			readFileSync(`${WORKFLOWS_DIR}/${file}`, "utf8"),
		) as { jobs: Record<string, Job> };
		for (const [name, job] of Object.entries(jobs)) {
			checked++;
			// Un workflow reutilizable de este repositorio ya se revisa en su fichero.
			if (job.uses?.startsWith("./.github/workflows/")) continue;
			const label = job["runs-on"];
			if (typeof label !== "string" || !GITHUB_HOSTED.test(label)) {
				rejected.push(`${file}#${name}: ${JSON.stringify(label ?? job.uses)}`);
			}
		}
	}
	expect(checked).toBeGreaterThan(0);
	expect(rejected).toEqual([]);
});
