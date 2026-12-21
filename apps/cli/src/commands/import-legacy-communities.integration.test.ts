import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	spyOn,
	test,
} from "bun:test";
import { mkdir, mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import {
	ensureLegacyImportSystemUser,
	mapLegacyCommunity,
} from "@procomun/db/legacy-import";
import {
	findLegacyCommunityByExternalId,
	getUserByEmail,
	getUserById,
	importLegacyCommunity,
	LEGACY_USER_ID_PREFIX,
	loadLegacyCommunityKeywordIndex,
	registerCommunityLegacyResolution,
	revokeCommunityLegacyResolution,
} from "@procomun/db/repository";
import * as schema from "@procomun/db/schema";
import { createTables } from "@procomun/db/setup";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import {
	type loadImportLegacyCommunitiesDependencies,
	parseImportLegacyCommunitiesArgs,
	runImportLegacyCommunities,
	runImportLegacyCommunitiesCommand,
	runLegacyCommunityResolutionCommand,
} from "./import-legacy-communities.ts";

type Deps = Awaited<ReturnType<typeof loadImportLegacyCommunitiesDependencies>>;

// JSON sintético con la forma del exportador y los cinco casos de #495
// (328, 520, 607, 654 y 829): UIDs, correos y títulos inventados.
const SOURCE_FILE = path.join(
	import.meta.dir,
	"../test-fixtures/legacy-communities/comunidades.json",
);

// Cuentas que «exportó» el importador de usuarios (#488).
const EXPORTED_UIDS = [
	81001,
	...Array.from({ length: 8 }, (_, i) => 82001 + i),
	83001,
	83002,
	84001,
];
// ODE y artículos importados antes (#517); falta el 1700000000002 (19660 en
// #495) y SinteticoNoExportado01 (101331).
const IMPORTED_RESOURCES = [
	"es_sintetico_ode_1",
	"es_sintetico_ode_2",
	"es_sintetico_ode_3",
	"1700000000001",
	"1700000000003",
	"1700000000004",
	"1700000000005",
];

describe("import:legacy-communities (integración con PGlite)", () => {
	let pglite: PGlite;
	let db: ReturnType<typeof drizzle<typeof schema>>;
	let dir: string;
	let logs: string[];
	let spies: Array<{ mockRestore: () => void }>;

	function deps(): Deps {
		const shared = new Proxy(db, {
			has: (target, key) => key !== "$client" && key in target,
		});
		return {
			getDb: () => ({ db: shared, provider: "pglite" }),
			waitForDb: async () => {},
			mapLegacyCommunity,
			ensureLegacyImportSystemUser,
			importLegacyCommunity,
			loadLegacyCommunityKeywordIndex,
			findLegacyCommunityByExternalId,
			registerCommunityLegacyResolution,
			revokeCommunityLegacyResolution,
			getUserById,
			getUserByEmail,
		} as unknown as Deps;
	}

	beforeAll(async () => {
		pglite = new PGlite();
		await createTables(pglite);
		db = drizzle(pglite, { schema });
	}, 60_000);

	afterAll(async () => {
		await pglite.close();
	});

	beforeEach(async () => {
		await pglite.exec(`
			DELETE FROM communities;
			DELETE FROM activity_events;
			DELETE FROM resources;
			DELETE FROM "user";
		`);
		dir = await mkdtemp(path.join(tmpdir(), "legacy-communities-"));
		for (const uid of EXPORTED_UIDS) {
			await db.insert(schema.user).values({
				id: `${LEGACY_USER_ID_PREFIX}${uid}`,
				email: `docente.${uid}@ejemplo.es`,
				name: `Docente ${uid}`,
				role: "editor",
			});
		}
		await db.insert(schema.user).values({
			id: "plataforma",
			email: "plataforma@ejemplo.es",
			name: "Admin",
			role: "admin",
		});
		for (const externalId of IMPORTED_RESOURCES) {
			await db.insert(schema.resources).values({
				id: `res-${externalId}`,
				slug: `res-${externalId}`,
				title: externalId,
				description: "d",
				language: "es",
				license: "cc-by",
				resourceType: externalId.startsWith("es_") ? "documento" : "articulo",
				editorialStatus: "published",
				importSource: "legacy-procomun",
				externalId,
			});
		}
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

	async function counts(externalId: string) {
		const community = await findLegacyCommunityByExternalId(db, externalId);
		if (!community) throw new Error(`Sin comunidad ${externalId}`);
		const [row] = await db
			.select()
			.from(schema.communities)
			.where(eq(schema.communities.id, community.id));
		const members = await db
			.select({ role: schema.communityMembers.role })
			.from(schema.communityMembers)
			.where(eq(schema.communityMembers.communityId, community.id));
		const linked = await db
			.select({ type: schema.resources.resourceType })
			.from(schema.communityResources)
			.innerJoin(
				schema.resources,
				eq(schema.resources.id, schema.communityResources.resourceId),
			)
			.where(eq(schema.communityResources.communityId, community.id));
		return {
			visibility: row?.visibility,
			status: row?.status,
			members: members.length,
			admins: members.filter((m) => m.role === "admin").length,
			odes: linked.filter((l) => l.type !== "articulo").length,
			posts: linked.filter((l) => l.type === "articulo").length,
		};
	}

	test("los cinco casos de #495: tabla «Resultado esperado» del diseño", async () => {
		const report = await runImportLegacyCommunities(
			{ sourceFile: SOURCE_FILE, dryRun: false },
			deps(),
		);
		expect(report.totals).toMatchObject({
			found: 5,
			processed: 5,
			created: 5,
			blocked: 0,
			errored: 0,
			withoutAdmin: 2,
		});
		expect(await counts("328")).toEqual({
			visibility: "private",
			status: "published",
			members: 1,
			admins: 1,
			odes: 3,
			posts: 0,
		});
		expect(await counts("520")).toEqual({
			visibility: "public",
			status: "draft",
			members: 0,
			admins: 0,
			odes: 0,
			posts: 0,
		});
		expect(await counts("607")).toEqual({
			visibility: "public",
			status: "draft",
			members: 8,
			admins: 0,
			odes: 0,
			posts: 4,
		});
		expect(await counts("654")).toEqual({
			visibility: "public",
			status: "published",
			members: 2,
			admins: 1,
			odes: 0,
			posts: 0,
		});
		expect(await counts("829")).toEqual({
			visibility: "public",
			status: "draft",
			members: 1,
			admins: 1,
			odes: 0,
			posts: 0,
		});

		const byId = Object.fromEntries(
			report.records.map((record) => [
				"communityLegacyId" in record ? record.communityLegacyId : "",
				record,
			]),
		);
		expect(byId["520"]).toMatchObject({
			notices: ["no_admin"],
			relations: { admin: { pending: 1 } },
		});
		expect(byId["607"]).toMatchObject({
			notices: ["no_admin"],
			sourcePublished: true,
			relations: {
				admin: { pending: 1 },
				member: { applied: 8, pending: 17 },
				post: { applied: 4, pending: 1 },
			},
		});
		const r607 = report.records.find(
			(record) =>
				record.outcome === "created" && record.communityLegacyId === "607",
		);
		expect(
			r607 && "pending" in r607
				? r607.pending.filter((pending) => pending.kind === "post")
				: [],
		).toEqual([
			expect.objectContaining({
				legacyId: "72002",
				legacySearchId: "1700000000002",
				reason: "not_imported",
			}),
		]);
		expect(byId["654"]).toMatchObject({
			relations: { member: { applied: 1, pending: 1 } },
		});
		expect(byId["829"]).toMatchObject({
			notices: [],
			sourcePublished: false,
			relations: { post: { pending: 1 } },
		});
		// Ningún correo ni nombre en el informe ni en la consola (#543).
		const text = JSON.stringify(report) + logs.join("\n");
		expect(text).not.toContain("@");
		expect(text).not.toContain("Nombre Inventado");
		// Descripción HTML limpia, como en los itinerarios.
		const c607 = await findLegacyCommunityByExternalId(db, "607");
		const [row] = await db
			.select({ description: schema.communities.description })
			.from(schema.communities)
			.where(eq(schema.communities.id, c607?.id ?? ""));
		expect(row?.description).toBe(
			"Concurso de buenas prácticas con videojuegos en el aula «BWG».\n\nBases: ver web",
		);
	});

	test("reimportar no duplica ni cambia nada; el dry-run no escribe", async () => {
		const options = { sourceFile: SOURCE_FILE, dryRun: false };
		await runImportLegacyCommunities(options, deps());
		const before = await pglite.query(
			"SELECT (SELECT count(*) FROM communities) c, (SELECT count(*) FROM community_members) m, (SELECT count(*) FROM community_resources) r, (SELECT count(*) FROM community_legacy_relations) l, (SELECT max(updated_at) FROM community_legacy_relations) u",
		);
		const second = await runImportLegacyCommunities(options, deps());
		expect(second.totals).toMatchObject({
			unchanged: 5,
			created: 0,
			updated: 0,
		});
		const dry = await runImportLegacyCommunities(
			{ ...options, dryRun: true },
			deps(),
		);
		expect(dry.totals).toMatchObject({ unchanged: 5 });
		const after = await pglite.query(
			"SELECT (SELECT count(*) FROM communities) c, (SELECT count(*) FROM community_members) m, (SELECT count(*) FROM community_resources) r, (SELECT count(*) FROM community_legacy_relations) l, (SELECT max(updated_at) FROM community_legacy_relations) u",
		);
		expect(after.rows).toEqual(before.rows);
	});

	test("el dry-run de la primera pasada no crea nada", async () => {
		const report = await runImportLegacyCommunities(
			{ sourceFile: SOURCE_FILE, dryRun: true },
			deps(),
		);
		expect(report.totals).toMatchObject({ wouldCreate: 5 });
		const { rows } = await pglite.query<{ n: number }>(
			"SELECT count(*)::int AS n FROM communities",
		);
		expect(rows[0]?.n).toBe(0);
	});

	test("caso 607: se importa después la cuenta del administrador y se reimporta", async () => {
		const options = { sourceFile: SOURCE_FILE, dryRun: false, only: "607" };
		await runImportLegacyCommunities(options, deps());
		await db.insert(schema.user).values({
			id: `${LEGACY_USER_ID_PREFIX}82100`,
			email: "docente.82100@ejemplo.es",
			name: "Docente 82100",
			role: "editor",
		});
		const report = await runImportLegacyCommunities(options, deps());
		expect(report.totals).toMatchObject({ updated: 1, adminResolvedDraft: 1 });
		expect(await counts("607")).toMatchObject({ status: "draft", admins: 1 });
	});

	test("comando completo: informe en --report-dir y resolución por la CLI", async () => {
		// El administrador de la 654 tiene ahora el correo de otra cuenta.
		await db
			.update(schema.user)
			.set({ email: "otro.correo@ejemplo.es" })
			.where(eq(schema.user.id, `${LEGACY_USER_ID_PREFIX}83001`));
		await db.insert(schema.user).values({
			id: "cuenta-b",
			email: "docente.83001@ejemplo.es",
			name: "Cuenta B",
			role: "editor",
		});
		const options = parseImportLegacyCommunitiesArgs([
			"--source-file",
			SOURCE_FILE,
			"--only",
			"654",
			"--report-dir",
			dir,
		]);
		if (options.action !== "import") throw new Error("acción inesperada");
		expect(await runImportLegacyCommunitiesCommand(options, deps())).toBe(0);
		expect(await counts("654")).toMatchObject({ status: "draft", admins: 0 });
		const files = await readdir(dir);
		expect(files).toHaveLength(1);
		const report = await Bun.file(path.join(dir, files[0] as string)).json();
		expect(JSON.stringify(report)).not.toContain("@");
		expect(report.totals.identityConflicts).toBe(1);

		const resolve = parseImportLegacyCommunitiesArgs([
			"resolve",
			"--community",
			"654",
			"--kind",
			"admin",
			"--uid",
			"83001",
			"--user",
			`${LEGACY_USER_ID_PREFIX}83001`,
			"--by",
			"docente.82001@ejemplo.es",
		]);
		if (resolve.action !== "resolve") throw new Error("acción inesperada");
		await expect(
			runLegacyCommunityResolutionCommand(resolve, deps(), { log: () => {} }),
		).rejects.toMatchObject({ status: 403 });
		const adminResolve = parseImportLegacyCommunitiesArgs([
			"resolve",
			"--community",
			"654",
			"--kind",
			"admin",
			"--uid",
			"83001",
			"--user",
			`${LEGACY_USER_ID_PREFIX}83001`,
			"--by",
			"plataforma@ejemplo.es",
		]);
		if (adminResolve.action !== "resolve") throw new Error("acción inesperada");
		await runLegacyCommunityResolutionCommand(adminResolve, deps(), {
			log: () => {},
		});
		const again = await runImportLegacyCommunities(
			{ sourceFile: SOURCE_FILE, dryRun: false, only: "654" },
			deps(),
		);
		expect(again.totals).toMatchObject({
			updated: 1,
			appliedByResolution: 1,
			adminResolvedDraft: 1,
		});
		expect(await counts("654")).toMatchObject({ status: "draft", admins: 1 });
	});

	describe("exportación real: ODE por ID de Drupal suelto (#493)", () => {
		// Forma exacta de la comunidad 328 del exportador real, sin datos personales.
		const REAL_COMMUNITY = {
			id: 328,
			label: "Profesorado de Religión",
			type: "community_private",
			published: 1,
			description:
				"Punto de encuentro para el PROFESORADO DE RELIGIÓN encaminado a la difusión del conocimiento educativo.\n",
			idElasticSearch: "1675640121686",
			miembros: "-",
			admins: "81001",
			odes: "38341, 54004, 85199",
			posts: "-",
			urlDrupal: ["/comunidades/328"],
			metadata: {
				type: "COMMUNITY",
				titleStr: "Profesorado de Religión",
				descriptionStr: "Punto de encuentro…\n",
				idDrupal: "328",
				id: "1675640121686",
				certified: "0",
				lastIndexDate: "2023-03-14T10:43:37.548Z",
				published: 0,
				publicationDate: "2025-01-13T11:17:47.000Z",
			},
		};
		// Los .json de la exportación de ODE (el --source-dir de import:legacy-procomun).
		const EXPORTED_ODES = [
			{ idODE: "es_religion_1", idDrupal: "38341" },
			{ idODE: "es_religion_2", idDrupal: "54004" },
			{ idODE: "es_religion_3", idDrupal: "85199" },
		];

		async function writeSources() {
			const sourceFile = path.join(dir, "comunidades.json");
			await Bun.write(sourceFile, JSON.stringify([REAL_COMMUNITY]));
			const resourcesDir = path.join(dir, "ode-export");
			await mkdir(resourcesDir);
			for (const ode of EXPORTED_ODES) {
				await Bun.write(
					path.join(resourcesDir, `${ode.idODE}.json`),
					JSON.stringify({ id: ode.idODE, type: "ODE", ...ode }),
				);
			}
			await Bun.write(path.join(resourcesDir, "roto.json"), "{no es json");
			return { sourceFile, resourcesDir };
		}

		async function importResource(externalId: string) {
			await db.insert(schema.resources).values({
				id: `res-${externalId}`,
				slug: `res-${externalId}`,
				title: externalId,
				description: "d",
				language: "es",
				license: "cc-by",
				resourceType: "documento",
				editorialStatus: "published",
				importSource: "legacy-procomun",
				externalId,
			});
		}

		async function snapshot() {
			const { rows } = await pglite.query(
				"SELECT (SELECT count(*) FROM communities) c, (SELECT count(*) FROM community_members) m, (SELECT count(*) FROM community_resources) r, (SELECT count(*) FROM community_legacy_relations) l, (SELECT max(updated_at) FROM community_legacy_relations) u, (SELECT string_agg(title, ',') FROM communities) t",
			);
			return rows;
		}

		test("sin --resources-dir, los ODE quedan pendientes y se avisa de la opción", async () => {
			const { sourceFile } = await writeSources();
			await importResource("es_religion_1");
			const report = await runImportLegacyCommunities(
				{ sourceFile, dryRun: false },
				deps(),
			);
			expect(await counts("328")).toMatchObject({ admins: 1, odes: 0 });
			expect(report.records[0]).toMatchObject({
				relations: { ode: { applied: 0, pending: 3 } },
			});
			expect(logs.join("\n")).toContain("--resources-dir");
		});

		test("con --resources-dir: enlaza los importados, deja pendientes los que faltan y los enlaza al reimportar", async () => {
			const { sourceFile, resourcesDir } = await writeSources();
			await importResource("es_religion_1");
			await importResource("es_religion_2");
			const first = await runImportLegacyCommunities(
				{ sourceFile, resourcesDir, dryRun: false },
				deps(),
			);
			expect(await counts("328")).toMatchObject({
				visibility: "private",
				status: "published",
				admins: 1,
				odes: 2,
			});
			const record = first.records[0];
			expect(record && "pending" in record ? record.pending : []).toEqual([
				expect.objectContaining({
					kind: "ode",
					legacyId: "85199",
					legacySearchId: "es_religion_3",
					reason: "not_imported",
				}),
			]);
			expect(logs.join("\n")).toContain("1 .json ilegibles");

			await importResource("es_religion_3");
			const second = await runImportLegacyCommunities(
				{ sourceFile, resourcesDir, dryRun: false },
				deps(),
			);
			expect(second.totals).toMatchObject({ updated: 1, pendingRelations: 0 });
			expect(await counts("328")).toMatchObject({ odes: 3 });

			const third = await runImportLegacyCommunities(
				{ sourceFile, resourcesDir, dryRun: false },
				deps(),
			);
			expect(third.totals).toMatchObject({ unchanged: 1 });
			const { rows } = await pglite.query<{ n: number }>(
				"SELECT count(*)::int AS n FROM community_resources",
			);
			expect(rows[0]?.n).toBe(3);
		});

		test("comunidad ya importada sin enlaces: el dry-run no escribe y la reimportación los añade sin tocar lo editado", async () => {
			const { sourceFile, resourcesDir } = await writeSources();
			for (const ode of EXPORTED_ODES) await importResource(ode.idODE);
			// Primera importación como la de Jacobo, sin el índice.
			await runImportLegacyCommunities({ sourceFile, dryRun: false }, deps());
			expect(await counts("328")).toMatchObject({ odes: 0 });
			const community = await findLegacyCommunityByExternalId(db, "328");
			await db
				.update(schema.communities)
				.set({ title: "Religión (editado en la plataforma)" })
				.where(eq(schema.communities.id, community?.id ?? ""));

			const before = await snapshot();
			const dry = await runImportLegacyCommunities(
				{ sourceFile, resourcesDir, dryRun: true },
				deps(),
			);
			expect(dry.totals).toMatchObject({ wouldUpdate: 1, pendingRelations: 0 });
			expect(await snapshot()).toEqual(before);

			const options = parseImportLegacyCommunitiesArgs([
				"--source-file",
				sourceFile,
				"--resources-dir",
				resourcesDir,
				"--report-dir",
				dir,
			]);
			if (options.action !== "import") throw new Error("acción inesperada");
			expect(options.resourcesDir).toBe(resourcesDir);
			expect(await runImportLegacyCommunitiesCommand(options, deps())).toBe(0);
			expect(await counts("328")).toMatchObject({ admins: 1, odes: 3 });
			const [row] = await db
				.select({ title: schema.communities.title })
				.from(schema.communities)
				.where(eq(schema.communities.id, community?.id ?? ""));
			expect(row?.title).toBe("Religión (editado en la plataforma)");
		});

		test("el formato de parejas [idDrupal: idElasticSearch] sigue resolviendo sin índice", async () => {
			const sourceFile = path.join(dir, "parejas.json");
			await Bun.write(
				sourceFile,
				JSON.stringify([
					{
						...REAL_COMMUNITY,
						odes: "[38341: es_religion_1],[54004 : es_religion_2]",
					},
				]),
			);
			await importResource("es_religion_1");
			await importResource("es_religion_2");
			await runImportLegacyCommunities({ sourceFile, dryRun: false }, deps());
			expect(await counts("328")).toMatchObject({ odes: 2 });
		});
	});
});
