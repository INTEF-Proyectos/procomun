import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { mapLegacyCommunity } from "@procomun/db/legacy-import";
import type { ImportLegacyCommunityResult } from "@procomun/db/repository";
import {
	type loadImportLegacyCommunitiesDependencies,
	parseImportLegacyCommunitiesArgs,
	runImportLegacyCommunities,
	runImportLegacyCommunitiesCommand,
	runLegacyCommunityResolutionCommand,
} from "./import-legacy-communities.ts";

type Deps = Awaited<ReturnType<typeof loadImportLegacyCommunitiesDependencies>>;

const EMPTY_COUNTS = { applied: 0, alreadyApplied: 0, pending: 0 };

function result(
	overrides: Partial<ImportLegacyCommunityResult> = {},
): ImportLegacyCommunityResult {
	return {
		outcome: "created",
		communityId: "c-1",
		status: "published",
		relations: {
			admin: { ...EMPTY_COUNTS, applied: 1 },
			member: EMPTY_COUNTS,
			ode: EMPTY_COUNTS,
			post: EMPTY_COUNTS,
		},
		pending: [],
		appliedByResolution: [],
		notices: [],
		...overrides,
	};
}

function buildDeps(overrides: Partial<Deps> = {}): Deps {
	return {
		getDb: () => ({
			db: {} as ReturnType<Deps["getDb"]>["db"],
			provider: "pg",
		}),
		waitForDb: async () => {},
		mapLegacyCommunity,
		ensureLegacyImportSystemUser: async () => null,
		loadLegacyCommunityKeywordIndex: async () => new Map(),
		importLegacyCommunity: async () => result(),
		findLegacyCommunityByExternalId: async () => null,
		registerCommunityLegacyResolution: async () => {
			throw new Error("no esperado");
		},
		revokeCommunityLegacyResolution: async () => {},
		getUserById: async () => null,
		getUserByEmail: async () => null,
		...overrides,
	} as Deps;
}

// Sintético (#495): nunca datos reales.
function community(id: number, overrides: Record<string, unknown> = {}) {
	return {
		id,
		label: `Comunidad ${id}`,
		type: "community",
		published: 1,
		description: "<p>Texto</p>",
		idElasticSearch: `Es${id}`,
		miembros: { "900": "persona.prueba@ejemplo.es" },
		admins: { "900": "persona.prueba@ejemplo.es" },
		odes: "-",
		posts: "-",
		urlDrupal: [`/comunidades/${id}`],
		metadata: { labelsStr: [] },
		...overrides,
	};
}

describe("parseImportLegacyCommunitiesArgs", () => {
	test("importación: exige --source-file y valida --limit y --only", () => {
		expect(() => parseImportLegacyCommunitiesArgs([])).toThrow(
			"Falta --source-file",
		);
		expect(() =>
			parseImportLegacyCommunitiesArgs([
				"--source-file",
				"x.json",
				"--limit",
				"0",
			]),
		).toThrow("--limit inválido");
		expect(() =>
			parseImportLegacyCommunitiesArgs([
				"--source-file",
				"x.json",
				"--only",
				" ",
			]),
		).toThrow("--only necesita");
		expect(
			parseImportLegacyCommunitiesArgs([
				"--source-file",
				"x.json",
				"--dry-run",
				"--limit",
				"3",
				"--only",
				"607",
				"--report-dir",
				"informes",
			]),
		).toMatchObject({
			action: "import",
			sourceFile: path.resolve("x.json"),
			dryRun: true,
			limit: 3,
			only: "607",
			reportDir: path.resolve("informes"),
		});
	});

	test("resolve: comunidad, tipo, UID, cuenta y quién resuelve", () => {
		const base = [
			"resolve",
			"--community",
			"607",
			"--kind",
			"admin",
			"--uid",
			"6207",
			"--user",
			"legacy-procomun:user:6207",
			"--by",
			"cuenta-admin",
		];
		expect(
			parseImportLegacyCommunitiesArgs([...base, "--note", "Revisado"]),
		).toEqual({
			action: "resolve",
			community: "607",
			kind: "admin",
			legacyId: "legacy-procomun:user:6207",
			userId: "legacy-procomun:user:6207",
			by: "cuenta-admin",
			note: "Revisado",
		});
		expect(() =>
			parseImportLegacyCommunitiesArgs(
				base.map((v) => (v === "admin" ? "ode" : v)),
			),
		).toThrow("--kind");
		expect(() =>
			parseImportLegacyCommunitiesArgs(
				base.map((v) => (v === "6207" ? "x" : v)),
			),
		).toThrow("--uid");
		expect(() => parseImportLegacyCommunitiesArgs(base.slice(0, -2))).toThrow(
			"--by",
		);
	});

	test("revoke: resolución y quién revoca; subcomando desconocido falla", () => {
		expect(
			parseImportLegacyCommunitiesArgs([
				"revoke",
				"--resolution",
				"r-1",
				"--by",
				"cuenta-admin",
			]),
		).toEqual({ action: "revoke", resolutionId: "r-1", by: "cuenta-admin" });
		expect(() =>
			parseImportLegacyCommunitiesArgs(["revoke", "--by", "x"]),
		).toThrow("--resolution");
		expect(() => parseImportLegacyCommunitiesArgs(["purge"])).toThrow();
	});
});

describe("runImportLegacyCommunities", () => {
	let dir: string;
	let logs: string[];
	let spies: Array<{ mockRestore: () => void }>;

	beforeEach(async () => {
		dir = await mkdtemp(path.join(tmpdir(), "legacy-communities-"));
		logs = [];
		spies = [
			spyOn(console, "log").mockImplementation((...a) => {
				logs.push(a.join(" "));
			}),
			spyOn(console, "warn").mockImplementation((...a) => {
				logs.push(a.join(" "));
			}),
			spyOn(console, "error").mockImplementation((...a) => {
				logs.push(a.join(" "));
			}),
		];
	});

	afterEach(() => {
		for (const spy of spies) spy.mockRestore();
	});

	async function source(items: unknown[]) {
		const file = path.join(dir, "comunidades.json");
		await writeFile(file, JSON.stringify(items));
		return file;
	}

	test("bloquea registros inválidos, sigue con el resto y no rompe el lote por un error", async () => {
		const sourceFile = await source([
			"no es un objeto",
			community(1, { type: "group" }),
			community(2),
			community(3),
		]);
		const report = await runImportLegacyCommunities(
			{ sourceFile, dryRun: false },
			buildDeps({
				importLegacyCommunity: async (_db, mapped) => {
					if (mapped.externalId === "3") {
						throw Object.assign(
							new Error("fallo con persona.prueba@ejemplo.es"),
							{
								code: "23505",
								detail: "Key (email)=(persona.prueba@ejemplo.es)",
							},
						);
					}
					return result({
						pending: [
							{
								relationId: "r-1",
								kind: "member",
								legacyId: "legacy-procomun:user:901",
								legacySearchId: null,
								reason: "identity_conflict",
							},
						],
						relations: {
							admin: { ...EMPTY_COUNTS, applied: 1 },
							member: { ...EMPTY_COUNTS, pending: 1 },
							ode: EMPTY_COUNTS,
							post: EMPTY_COUNTS,
						},
					});
				},
			}),
		);
		expect(report.totals).toMatchObject({
			found: 4,
			processed: 4,
			created: 1,
			blocked: 2,
			errored: 1,
			pendingRelations: 1,
			identityConflicts: 1,
		});
		expect(report.records.map((record) => record.outcome)).toEqual([
			"blocked",
			"blocked",
			"created",
			"error",
		]);
		const json = JSON.stringify(report);
		expect(json).not.toContain("@");
		expect(logs.join("\n")).not.toContain("@");
	});

	test("no repite correos que vengan en IDs de comunidad o de relación", async () => {
		const email = "persona.prueba@ejemplo.es";
		const sourceFile = await source([
			// ID de comunidad con forma de correo: el mapeo lo bloquea.
			community(10, { id: email }),
			community(11, { odes: `[38001: ${email}]` }),
		]);
		const report = await runImportLegacyCommunities(
			{ sourceFile, dryRun: true },
			buildDeps({
				importLegacyCommunity: async () =>
					result({
						outcome: "would_update",
						pending: [
							{
								relationId: "r-1",
								kind: "ode",
								legacyId: "38001",
								legacySearchId: email,
								reason: "not_imported",
							},
						],
					}),
			}),
		);
		const json = JSON.stringify(report);
		expect(json).not.toContain("@");
		expect(logs.join("\n")).not.toContain("@");
		expect(json).toContain("[omitido]");
	});

	test("cuenta sin administrador, avisos e imágenes sin descargar", async () => {
		const sourceFile = await source([
			community(4, { image: "/sites/default/files/c.png" }),
		]);
		const report = await runImportLegacyCommunities(
			{ sourceFile, dryRun: true },
			buildDeps({
				importLegacyCommunity: async () =>
					result({
						outcome: "would_create",
						status: "draft",
						notices: ["no_admin"],
					}),
			}),
		);
		expect(report.totals).toMatchObject({ wouldCreate: 1, withoutAdmin: 1 });
		const [record] = report.records;
		expect(record).toMatchObject({
			outcome: "would_create",
			communityLegacyId: "4",
			status: "draft",
			visibility: "public",
			sourcePublished: true,
			notices: ["no_admin"],
		});
		expect(JSON.stringify(record)).toContain("image");
	});

	test("--only y --limit seleccionan por el id de Drupal", async () => {
		const sourceFile = await source([community(5), community(6), community(7)]);
		const seen: string[] = [];
		const deps = buildDeps({
			importLegacyCommunity: async (_db, mapped) => {
				seen.push(mapped.externalId);
				return result();
			},
		});
		await runImportLegacyCommunities(
			{ sourceFile, dryRun: false, only: "6" },
			deps,
		);
		await runImportLegacyCommunities(
			{ sourceFile, dryRun: false, limit: 2 },
			deps,
		);
		expect(seen).toEqual(["6", "5", "6"]);
	});

	test("el JSON debe ser un array", async () => {
		const sourceFile = await source({} as unknown as unknown[]);
		await writeFile(sourceFile, "{}");
		await expect(
			runImportLegacyCommunities({ sourceFile, dryRun: false }, buildDeps()),
		).rejects.toThrow("array");
	});

	test("el comando escribe el informe y sale con 1 si hay bloqueados", async () => {
		const sourceFile = await source([
			community(8),
			community(9, { label: "" }),
		]);
		const code = await runImportLegacyCommunitiesCommand(
			{
				action: "import",
				sourceFile,
				dryRun: false,
				reportDir: dir,
			},
			buildDeps(),
		);
		expect(code).toBe(1);
		const files = await readdir(dir);
		expect(
			files.some((file) => /^informe_comunidades-.*\.json$/.test(file)),
		).toBe(true);
	});
});

describe("runLegacyCommunityResolutionCommand", () => {
	test("resolve busca la comunidad por su id de Drupal y la cuenta de quien resuelve", async () => {
		const calls: unknown[] = [];
		const logs: string[] = [];
		await runLegacyCommunityResolutionCommand(
			{
				action: "resolve",
				community: "607",
				kind: "admin",
				legacyId: "legacy-procomun:user:6207",
				userId: "legacy-procomun:user:6207",
				by: "admin@ejemplo.es",
				note: null,
			},
			buildDeps({
				findLegacyCommunityByExternalId: async () => ({
					id: "c-607",
					title: "T",
					status: "draft",
				}),
				getUserByEmail: async () => ({ id: "cuenta-admin" }) as never,
				registerCommunityLegacyResolution: async (_db, input) => {
					calls.push(input);
					return {
						id: "res-1" as ReturnType<typeof crypto.randomUUID>,
						communityId: input.communityId,
						kind: "admin",
						legacyId: input.legacyId,
						userId: input.userId,
					};
				},
			}),
			{ log: (line: string) => logs.push(line) },
		);
		expect(calls).toEqual([
			{
				communityId: "c-607",
				kind: "admin",
				legacyId: "legacy-procomun:user:6207",
				userId: "legacy-procomun:user:6207",
				resolvedBy: "cuenta-admin",
				note: null,
			},
		]);
		expect(logs.join("\n")).toContain("res-1");
	});

	test("comunidad o cuenta desconocidas fallan sin tocar nada", async () => {
		const options = {
			action: "resolve" as const,
			community: "607",
			kind: "admin" as const,
			legacyId: "legacy-procomun:user:6207",
			userId: "legacy-procomun:user:6207",
			by: "nadie",
			note: null,
		};
		await expect(
			runLegacyCommunityResolutionCommand(options, buildDeps()),
		).rejects.toThrow("Comunidad 607");
		await expect(
			runLegacyCommunityResolutionCommand(
				options,
				buildDeps({
					findLegacyCommunityByExternalId: async () => ({
						id: "c",
						title: "T",
						status: "draft",
					}),
				}),
			),
		).rejects.toThrow("cuenta");
	});

	test("revoke llama a la revocación con la cuenta de quien revoca", async () => {
		const calls: unknown[] = [];
		await runLegacyCommunityResolutionCommand(
			{ action: "revoke", resolutionId: "res-1", by: "cuenta-admin" },
			buildDeps({
				getUserById: async () => ({ id: "cuenta-admin" }) as never,
				revokeCommunityLegacyResolution: async (_db, input) => {
					calls.push(input);
				},
			}),
			{ log: () => {} },
		);
		expect(calls).toEqual([
			{ resolutionId: "res-1", revokedBy: "cuenta-admin" },
		]);
	});
});
