import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

type DockerJob = {
	strategy: { matrix: { include: { target: string; suffix: string }[] } };
	env: { IMAGE_NAME: string };
	steps: { id?: string; uses?: string; with?: Record<string, unknown> }[];
};

test("publica y escanea app y thumbnailer con las mismas etiquetas", () => {
	const { jobs } = Bun.YAML.parse(
		readFileSync(".github/workflows/ci.yml", "utf8"),
	) as { jobs: { docker: DockerJob } };
	const docker = jobs.docker;

	expect(docker.strategy.matrix.include).toEqual([
		{ target: "app", suffix: "" },
		{ target: "thumbnailer", suffix: "-thumbnailer" },
	]);
	expect(docker.env.IMAGE_NAME).toBe(
		`ghcr.io/\${{ github.repository }}\${{ matrix.suffix }}`,
	);

	const publish = docker.steps.find((step) => step.id === "publish");
	expect(publish?.with).toMatchObject({
		target: `\${{ matrix.target }}`,
		push: true,
		tags: `\${{ env.IMAGE_NAME }}:main\n\${{ env.IMAGE_NAME }}:latest\n\${{ env.IMAGE_NAME }}:sha-\${{ github.sha }}\n`,
	});
	const scan = docker.steps.find((step) =>
		step.uses?.startsWith("aquasecurity/trivy-action@"),
	);
	expect(scan?.with?.["image-ref"]).toBe(
		`\${{ env.IMAGE_NAME }}@\${{ steps.publish.outputs.digest }}`,
	);
});

test("agrupa las actualizaciones de Playwright y exige que las versiones coincidan", () => {
	const { updates } = Bun.YAML.parse(
		readFileSync(".github/dependabot.yml", "utf8"),
	) as {
		updates: {
			"package-ecosystem": string;
			groups?: Record<string, { patterns: string[] }>;
		}[];
	};
	const bun = updates.find((update) => update["package-ecosystem"] === "bun");
	expect(bun?.groups?.playwright?.patterns).toEqual([
		"@playwright/test",
		"playwright-core",
	]);
	expect(Object.keys(bun?.groups ?? {}).indexOf("playwright")).toBeLessThan(
		Object.keys(bun?.groups ?? {}).indexOf("minor-patch"),
	);

	const root = JSON.parse(readFileSync("package.json", "utf8"));
	const thumbnailer = JSON.parse(
		readFileSync("apps/thumbnailer/package.json", "utf8"),
	);
	expect(root.devDependencies["@playwright/test"]).toMatch(/^\d+\.\d+\.\d+$/);
	expect(thumbnailer.dependencies["playwright-core"]).toBe(
		root.devDependencies["@playwright/test"],
	);
});

test("la release etiqueta las imágenes probadas sin volver a construirlas", () => {
	const raw = readFileSync(".github/workflows/release.yml", "utf8");
	const { on, jobs } = Bun.YAML.parse(raw) as {
		on: unknown;
		jobs: Record<string, { steps: { name?: string; run?: string }[] }>;
	};
	expect(on).toEqual({ push: { tags: ["v*"] } });
	const script = readFileSync("scripts/promote-release.sh", "utf8");
	expect(raw).not.toContain("build-push-action");
	expect(raw + script).not.toMatch(/docker (buildx )?build /);
	expect(raw).toContain("--draft");

	const check =
		jobs.promote?.steps.find((step) => step.name === "Check version tag")
			?.run ?? "";
	const pattern = check.match(/=~ (\S+) \]\]/)?.[1] ?? "";
	const accepts = (tag: string) =>
		Bun.spawnSync(["bash", "-c", `[[ "$TAG" =~ ${pattern} ]]`], {
			env: { TAG: tag },
		}).exitCode === 0;
	for (const tag of ["v0.1.0", "v1.2.3", "v1.2.3-rc.1"]) {
		expect(accepts(tag)).toBe(true);
	}
	for (const tag of ["v1.2", "v01.2.3", "v1.2.3+build", "vfoo", "1.2.3"]) {
		expect(accepts(tag)).toBe(false);
	}
});

test("el despliegue exige una versión y no carga datos de ejemplo", () => {
	const { services } = Bun.YAML.parse(
		readFileSync("docs/operaciones/despliegue/docker-compose.yml", "utf8"),
	) as {
		services: Record<
			string,
			{ image: string; environment?: Record<string, string> }
		>;
	};
	for (const name of ["app", "thumbnailer"]) {
		expect(services[name]?.image).toMatch(/:\$\{PROCOMUN_VERSION:\?[^}]+\}$/);
	}
	expect(services.app?.environment?.LOAD_SAMPLE_DATA).toBe(
		`\${LOAD_SAMPLE_DATA:-false}`,
	);
});
