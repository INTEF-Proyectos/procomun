import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/**
 * #784: `summary` es el único check obligatorio de `main`. Aquí se ejecutan los
 * scripts tal como están en ci.yml, sin copiarlos, con un repositorio temporal
 * y con los resultados que GitHub pasaría en `needs`.
 */
type Step = { id?: string; run?: string };
type Job = { needs?: string | string[]; if?: string; steps: Step[] };
type Workflow = { on: Record<string, unknown>; jobs: Record<string, Job> };

const readWorkflow = (file: string) =>
	Bun.YAML.parse(readFileSync(`.github/workflows/${file}`, "utf8")) as Workflow;
const ci = readWorkflow("ci.yml");
const REQUIRED = ["quality", "build", "e2e"];

function runScript(script: string, env: Record<string, string>, cwd = ".") {
	return Bun.spawnSync(["bash", "-eo", "pipefail", "-c", script], {
		cwd,
		env: { PATH: process.env.PATH ?? "", ...env },
	});
}

describe("summary", () => {
	const script = ci.jobs.summary?.steps[0]?.run ?? "";
	const run = (code: string, results: Record<string, string>) => {
		const needs = Object.fromEntries(
			Object.entries({ changes: "success", ...results }).map(
				([name, result]) => [
					name,
					{ result, outputs: name === "changes" ? { code } : {} },
				],
			),
		);
		return runScript(script, { NEEDS: JSON.stringify(needs) }).exitCode;
	};
	const all = (result: string) =>
		Object.fromEntries(REQUIRED.map((job) => [job, result]));

	test("se ejecuta siempre y depende de todos los jobs obligatorios", () => {
		expect(ci.jobs.summary?.if).toBe("always()");
		expect(ci.jobs.summary?.needs).toEqual(["changes", ...REQUIRED]);
		for (const job of REQUIRED) {
			expect(ci.jobs[job]?.if).toBe("needs.changes.outputs.code != 'false'");
		}
	});

	test("pasa si todo ha ido bien o si la PR es solo de documentación", () => {
		expect(run("true", all("success"))).toBe(0);
		expect(run("false", all("skipped"))).toBe(0);
	});

	test.each(REQUIRED)("falla si %s falla, se cancela o se omite", (job) => {
		for (const result of ["failure", "cancelled", "skipped"]) {
			expect(run("true", { ...all("success"), [job]: result })).not.toBe(0);
		}
	});

	test("falla si no se pudo saber qué cambia", () => {
		for (const result of ["failure", "cancelled"]) {
			expect(run("", { ...all("skipped"), changes: result })).not.toBe(0);
		}
		// Sin salida de `changes`, un job omitido no cuenta como intencionado.
		expect(run("", all("skipped"))).not.toBe(0);
	});
});

describe("changes", () => {
	const script =
		ci.jobs.changes?.steps.find((step) => step.id === "diff")?.run ?? "";
	let repo = "";
	const git = (...args: string[]) => {
		const result = Bun.spawnSync(
			["git", "-c", "user.name=t", "-c", "user.email=t@example.org", ...args],
			{ cwd: repo },
		);
		if (result.exitCode !== 0) throw new Error(result.stderr.toString());
	};
	const write = async (files: string[], content: string) => {
		for (const file of files) {
			mkdirSync(dirname(join(repo, file)), { recursive: true });
			await Bun.write(join(repo, file), content);
		}
	};
	const detect = async (files: string[], event = "pull_request") => {
		git("checkout", "-q", "--detach", "base");
		await write(files, `${files.join()} changed\n`);
		git("add", "-A");
		git("commit", "-qm", "change");
		return output(event);
	};
	const output = (event = "pull_request") =>
		runScript(
			script,
			{ GITHUB_EVENT_NAME: event, GITHUB_OUTPUT: "/dev/null" },
			repo,
		)
			.stdout.toString()
			.trim();

	beforeAll(async () => {
		repo = mkdtempSync(join(tmpdir(), "ci-changes-"));
		git("init", "-q");
		await write(["README.md", "apps/api/src/index.ts"], "base\n");
		git("add", "-A");
		git("commit", "-qm", "base");
		git("tag", "base");
	});
	afterAll(() => rmSync(repo, { recursive: true, force: true }));

	test.each([
		[["docs/operaciones/instalacion.md"]],
		[["README.md", "apps/api/README.md", "docs/a.md"]],
	])("solo documentación: %j", async (files) => {
		expect(await detect(files)).toBe("code=false");
	});

	test.each([
		[["apps/frontend/src/App.tsx"]],
		[["apps/api/src/index.ts"]],
		[["packages/db/migrations/0001_a.sql"]],
		[[".github/workflows/ci.yml"]],
		[["docs/a.md", "apps/api/src/index.ts"]],
		[["DESIGN.md"]],
		[["docs/negocio/decisiones/decision-log.yaml"]],
		[["docs/operaciones/despliegue/docker-compose.yml"]],
		[["docs/operaciones/despliegue/reset-on-update.sh"]],
		[["status.yaml"]],
	])("con código o ficheros validados: %j", async (files) => {
		expect(await detect(files)).toBe("code=true");
	});

	test("mover código a docs/ cuenta como código", () => {
		git("checkout", "-q", "--detach", "base");
		mkdirSync(join(repo, "docs"), { recursive: true });
		git("mv", "apps/api/src/index.ts", "docs/index.ts");
		git("commit", "-qm", "move");
		expect(output()).toBe("code=true");
	});

	test("en push y si el diff falla se ejecuta todo", async () => {
		expect(await detect(["docs/a.md"], "push")).toBe("code=true");
		git("checkout", "-q", "--detach", "base"); // sin HEAD^1
		expect(output()).toBe("code=true");
	});
});

test("el workflow arranca en todas las PR y los E2E solo desde ci.yml", () => {
	expect(ci.on.pull_request).toEqual({ branches: ["main", "develop"] });
	expect(Object.keys(readWorkflow("e2e.yml").on).sort()).toEqual([
		"workflow_call",
		"workflow_dispatch",
	]);
	expect(readWorkflow("visual-preview-publish.yml").on.workflow_run).toEqual({
		workflows: ["CI Pipeline"],
		types: ["completed"],
	});
});
