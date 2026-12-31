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

// #837, ADR-0058: la CI y las pruebas usan la misma versión que se despliega.
test("PostgreSQL es la misma versión en desarrollo, despliegue, E2E y CI", () => {
	type Service = { image: string; volumes?: string[] };
	const services = (file: string) =>
		(
			Bun.YAML.parse(readFileSync(file, "utf8")) as {
				services: Record<string, Service>;
			}
		).services;
	const local = services("docker-compose.yml").db;
	const deploy = services("docs/operaciones/despliegue/docker-compose.yml").db;
	const e2e = services("e2e/docker-compose.postgres.yml").postgres;
	const { build } = (
		Bun.YAML.parse(readFileSync(".github/workflows/ci.yml", "utf8")) as {
			jobs: {
				build: {
					services?: Record<string, Service>;
					steps: { run?: string; env?: Record<string, string> }[];
				};
			};
		}
	).jobs;

	for (const service of [local, deploy, e2e, build.services?.postgres]) {
		expect(service?.image).toBe("postgres:18-alpine");
	}
	// Desde la 18, la imagen guarda los datos en /var/lib/postgresql/<versión>.
	for (const service of [local, deploy]) {
		expect(service?.volumes).toEqual(["pgdata:/var/lib/postgresql"]);
	}
	// Sin TEST_DATABASE_URL, las pruebas con PostgreSQL real se saltan.
	const tests = build.steps.find((step) => step.run === "make check-coverage");
	expect(tests?.env?.TEST_DATABASE_URL).toStartWith("postgres://");
});

// #847: con PGlite, las E2E no veían los fallos que solo da PostgreSQL.
test("las E2E de la CI usan el PostgreSQL que se despliega", () => {
	const { jobs } = Bun.YAML.parse(
		readFileSync(".github/workflows/e2e.yml", "utf8"),
	) as {
		jobs: Record<
			string,
			{
				services?: Record<string, { image: string }>;
				env?: Record<string, string>;
			}
		>;
	};
	expect(Object.keys(jobs)).toEqual(["e2e-chromium", "e2e-cross-browser"]);
	for (const job of Object.values(jobs)) {
		expect(job.services?.postgres?.image).toBe("postgres:18-alpine");
		// En el job y no en un paso: lo necesitan la carga de datos y la API.
		expect(job.env?.DATABASE_URL).toStartWith("postgres://");
	}
});

// #859
test.each([
	"docker-compose.yml",
	"docs/operaciones/despliegue/docker-compose.yml",
])("%s quita los permisos especiales a todos los servicios", (file) => {
	const { services } = Bun.YAML.parse(readFileSync(file, "utf8")) as {
		services: Record<
			string,
			{ user?: string; cap_drop?: string[]; security_opt?: string[] }
		>;
	};
	expect(Object.keys(services)).toEqual(["db", "app", "thumbnailer"]);
	for (const service of Object.values(services)) {
		expect(service.cap_drop).toEqual(["ALL"]);
		expect(service.security_opt).toContain("no-new-privileges:true");
	}
	// La imagen oficial arranca como root y luego cambia de usuario; sin
	// permisos no puede, así que se indica desde el principio.
	expect(services.db?.user).toBe("postgres");
});
