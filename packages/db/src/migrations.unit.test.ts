import { describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { SCHEMA_STATEMENTS } from "./setup.ts";

const migrationsDir = path.resolve(import.meta.dir, "../migrations");

describe("migración de unicidad de email", () => {
	test("registra la migración 0006 y bloquea duplicados por mayúsculas antes de crear el índice", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ tag: string }> };
		expect(journal.entries.map((entry) => entry.tag)).toContain(
			"0006_user_email_case_insensitive",
		);

		const migration = await readFile(
			path.join(migrationsDir, "0006_user_email_case_insensitive.sql"),
			"utf8",
		);
		expect(migration).toContain("GROUP BY lower(email)");
		expect(migration).toContain("HAVING count(*) > 1");
		expect(migration).toContain(
			"CREATE UNIQUE INDEX IF NOT EXISTS user_email_lower_unique",
		);
		expect(await readdir(migrationsDir)).not.toContain(
			"0005_user_email_case_insensitive.sql",
		);
	});

	test("detiene la migración ante duplicados históricos y crea el índice cuando no los hay", async () => {
		const migration = (
			await readFile(
				path.join(migrationsDir, "0006_user_email_case_insensitive.sql"),
				"utf8",
			)
		).replace("--> statement-breakpoint", "");
		const conflictingDb = new PGlite();
		const cleanDb = new PGlite();

		try {
			await conflictingDb.exec(
				'CREATE TABLE "user" (email varchar(255) NOT NULL)',
			);
			await conflictingDb.exec(
				"INSERT INTO \"user\" (email) VALUES ('Admin@example.test'), ('admin@example.test')",
			);
			await expect(conflictingDb.exec(migration)).rejects.toThrow(
				"No se puede crear user_email_lower_unique",
			);

			await cleanDb.exec('CREATE TABLE "user" (email varchar(255) NOT NULL)');
			await expect(cleanDb.exec(migration)).resolves.toBeDefined();
			await expect(
				cleanDb.exec(
					"INSERT INTO \"user\" (email) VALUES ('Admin@example.test'), ('admin@example.test')",
				),
			).rejects.toThrow();
		} finally {
			await Promise.all([conflictingDb.close(), cleanDb.close()]);
		}
	});
});

// 2026-09-15: better-auth 1.7 exige session.impersonatedBy (plugin admin) y
// lanza SchemaMismatchError en el sign-in si el esquema Drizzle no la tiene.
describe("migración session.impersonated_by (better-auth 1.7)", () => {
	const OLD_SESSION_TABLE = `CREATE TABLE "session" (
		id TEXT PRIMARY KEY,
		user_id TEXT NOT NULL,
		expires_at TIMESTAMP NOT NULL,
		token TEXT NOT NULL UNIQUE
	)`;
	const COLUMN_QUERY = `SELECT column_name FROM information_schema.columns
		WHERE table_name = 'session' AND column_name = 'impersonated_by'`;

	test("registra la migración 0008 y añade la columna a una tabla session previa", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ tag: string }> };
		expect(journal.entries.map((entry) => entry.tag)).toContain(
			"0008_session_impersonated_by",
		);

		const migration = (
			await readFile(
				path.join(migrationsDir, "0008_session_impersonated_by.sql"),
				"utf8",
			)
		).replace("--> statement-breakpoint", "");
		const db = new PGlite();
		try {
			await db.exec(OLD_SESSION_TABLE);
			await db.exec(migration);
			await db.exec(migration); // idempotente
			expect((await db.query(COLUMN_QUERY)).rows).toHaveLength(1);
		} finally {
			await db.close();
		}
	});

	test("createTables añade la columna tanto en BD nueva como en PGlite ya existente", async () => {
		const { createTables } = await import("./setup.ts");
		const fresh = new PGlite();
		const existing = new PGlite();
		try {
			await createTables(fresh);
			expect((await fresh.query(COLUMN_QUERY)).rows).toHaveLength(1);

			await existing.exec(OLD_SESSION_TABLE);
			await createTables(existing);
			expect((await existing.query(COLUMN_QUERY)).rows).toHaveLength(1);
		} finally {
			await Promise.all([fresh.close(), existing.close()]);
		}
	});
});

describe("migración resources.thumbnail_url (issue #407)", () => {
	const COLUMN_QUERY = `SELECT column_name FROM information_schema.columns
		WHERE table_name = 'resources' AND column_name = 'thumbnail_url'`;

	test("registra la migración 0010 y añade la columna a una tabla resources previa", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ tag: string }> };
		expect(journal.entries.map((entry) => entry.tag)).toContain(
			"0010_resource_thumbnail_url",
		);

		const migration = await readFile(
			path.join(migrationsDir, "0010_resource_thumbnail_url.sql"),
			"utf8",
		);
		const db = new PGlite();
		try {
			await db.exec(
				'CREATE TABLE "resources" (id TEXT PRIMARY KEY, title TEXT NOT NULL)',
			);
			await db.exec(migration);
			await db.exec(migration);
			expect((await db.query(COLUMN_QUERY)).rows).toHaveLength(1);
		} finally {
			await db.close();
		}
	});
});

describe("migración resources.other_authors (issue #417)", () => {
	const COLUMN_QUERY = `SELECT column_name FROM information_schema.columns
		WHERE table_name = 'resources' AND column_name = 'other_authors'`;

	test("registra la migración 0012 y añade la columna a una tabla resources previa", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ tag: string }> };
		expect(journal.entries.map((entry) => entry.tag)).toContain(
			"0012_resource_other_authors",
		);

		const migration = await readFile(
			path.join(migrationsDir, "0012_resource_other_authors.sql"),
			"utf8",
		);
		const db = new PGlite();
		try {
			await db.exec(
				'CREATE TABLE "resources" (id TEXT PRIMARY KEY, title TEXT NOT NULL)',
			);
			await db.exec(migration);
			await db.exec(migration);
			expect((await db.query(COLUMN_QUERY)).rows).toHaveLength(1);
		} finally {
			await db.close();
		}
	});

	test("createTables añade la columna tanto en BD nueva como en una ya existente", async () => {
		const { createTables } = await import("./setup.ts");
		const fresh = new PGlite();
		const existing = new PGlite();
		try {
			await createTables(fresh);
			expect((await fresh.query(COLUMN_QUERY)).rows).toHaveLength(1);

			await createTables(existing);
			await existing.exec('ALTER TABLE "resources" DROP COLUMN other_authors');
			await createTables(existing);
			expect((await existing.query(COLUMN_QUERY)).rows).toHaveLength(1);
		} finally {
			await Promise.all([fresh.close(), existing.close()]);
		}
	});
});

describe("migración elpx_projects.has_screenshot (issue #409)", () => {
	const COLUMN_QUERY = `SELECT column_name FROM information_schema.columns
		WHERE table_name = 'elpx_projects' AND column_name = 'has_screenshot'`;

	test("registra 0015 y añade la columna con false a los proyectos previos", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ tag: string }> };
		expect(journal.entries.map((entry) => entry.tag)).toContain(
			"0018_elpx_has_screenshot",
		);

		const migration = await readFile(
			path.join(migrationsDir, "0018_elpx_has_screenshot.sql"),
			"utf8",
		);
		const db = new PGlite();
		try {
			await db.exec(
				`CREATE TABLE "elpx_projects" (id TEXT PRIMARY KEY, has_preview BOOLEAN NOT NULL DEFAULT false);
				INSERT INTO elpx_projects (id) VALUES ('previo');`,
			);
			await db.exec(migration);
			await db.exec(migration);
			expect((await db.query(COLUMN_QUERY)).rows).toHaveLength(1);
			const rows = await db.query<{ has_screenshot: boolean }>(
				"SELECT has_screenshot FROM elpx_projects",
			);
			expect(rows.rows).toEqual([{ has_screenshot: false }]);
		} finally {
			await db.close();
		}
	});
});

describe("migración de categorización educativa", () => {
	test("registra 0009 sin sustituir 0000–0008 y crea la tabla con unicidad", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ tag: string }> };
		const tags = journal.entries.map((entry) => entry.tag);
		expect(tags).toContain("0009_educational_areas");
		for (const previous of [
			"0000_slippery_mongoose",
			"0001_needy_stellaris",
			"0005_atomized_tags",
			"0006_user_email_case_insensitive",
			"0007_resource_versions",
			"0008_session_impersonated_by",
		]) {
			expect(tags).toContain(previous);
		}
		const files = await readdir(migrationsDir);
		expect(files).toContain("0008_session_impersonated_by.sql");
		expect(files).toContain("0009_educational_areas.sql");

		const migration = (
			await readFile(
				path.join(migrationsDir, "0009_educational_areas.sql"),
				"utf8",
			)
		).replaceAll("--> statement-breakpoint", "");
		const db = new PGlite();
		try {
			await db.exec('CREATE TABLE "resources" (id text PRIMARY KEY)');
			await db.exec(`INSERT INTO "resources" (id) VALUES ('r1')`);
			await db.exec(migration);
			await db.exec(migration);
			await db.exec(
				`INSERT INTO resource_educational_areas (resource_id, category_id, option_id)
				 VALUES ('r1', 'bachillerato', NULL)`,
			);
			await expect(
				db.exec(
					`INSERT INTO resource_educational_areas (resource_id, category_id, option_id)
					 VALUES ('r1', 'bachillerato', NULL)`,
				),
			).rejects.toThrow();
		} finally {
			await db.close();
		}
	});
});

// El migrador de drizzle solo aplica migraciones con `when` mayor que el de la
// última aplicada: si dos ramas registran el mismo número o el mismo `when`,
// una de ellas se salta en silencio en las bases que ya tengan la otra.
describe("journal de migraciones", () => {
	// Historial previo a esta regla. Ya está aplicado, así que no se reescribe.
	const LEGACY_WHEN_OUT_OF_ORDER = new Set(["0002_text_to_jsonb_metadata"]);
	const LEGACY_FILES_OUTSIDE_JOURNAL = new Set([
		"0002_add_downloads_format.sql",
		"0003_add_reports_table.sql",
		"0004_resources_import_dedup_index.sql",
	]);

	test("idx igual a la posición, when creciente y un fichero por número", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ idx: number; when: number; tag: string }> };

		let lastWhen = 0;
		journal.entries.forEach((entry, position) => {
			expect(entry.idx).toBe(position);
			if (LEGACY_WHEN_OUT_OF_ORDER.has(entry.tag)) return;
			expect(entry.when).toBeGreaterThan(lastWhen);
			lastWhen = entry.when;
		});

		const prefixes = journal.entries.map((entry) => entry.tag.slice(0, 4));
		expect(prefixes).toEqual([...new Set(prefixes)].sort());

		const files = (await readdir(migrationsDir))
			.filter((file) => file.endsWith(".sql"))
			.filter((file) => !LEGACY_FILES_OUTSIDE_JOURNAL.has(file));
		expect(files.sort()).toEqual(
			journal.entries.map((entry) => `${entry.tag}.sql`).sort(),
		);
		const filePrefixes = files.map((file) => file.slice(0, 4));
		expect(new Set(filePrefixes).size).toBe(filePrefixes.length);
	});
});

// ADR-0042: catálogo de palabras clave. Va detrás de 0010 (#425) en el journal.
describe("migración 0011_keyword_catalog", () => {
	const OLD_SCHEMA = `CREATE TABLE "user" (id TEXT PRIMARY KEY);
		CREATE TABLE "tags" (
			id TEXT PRIMARY KEY,
			slug VARCHAR(255) NOT NULL UNIQUE,
			label TEXT NOT NULL,
			description TEXT,
			usage_count INTEGER NOT NULL DEFAULT 0,
			canonical_tag_id TEXT,
			created_at TIMESTAMP NOT NULL DEFAULT NOW(),
			updated_at TIMESTAMP NOT NULL DEFAULT NOW()
		);
		INSERT INTO tags (id, slug, label) VALUES ('libre-1', 'matematicas', 'matemáticas');`;

	test("va después de todas las anteriores en el journal", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const entry = journal.entries.find(
			(item) => item.tag === "0011_keyword_catalog",
		);
		expect(entry?.idx).toBe(9);
		// Solo las anteriores: 0012_resource_other_authors (#417) va detrás.
		const others = journal.entries.filter((item) => item.idx < 9);
		expect(Math.max(...others.map((item) => item.when))).toBeLessThan(
			entry?.when ?? 0,
		);
		// 0010_resource_thumbnail_url (#425) usa when 1792080000000.
		expect(entry?.when ?? 0).toBeGreaterThan(1792080000000);
	});

	test("siembra el catálogo una vez sin renombrar etiquetas existentes", async () => {
		const migration = (
			await readFile(
				path.join(migrationsDir, "0011_keyword_catalog.sql"),
				"utf8",
			)
		).replaceAll("--> statement-breakpoint", "");
		const { KEYWORD_CATALOG_SEED } = await import("./setup.ts");
		expect(migration).toContain(KEYWORD_CATALOG_SEED);

		const db = new PGlite();
		try {
			await db.exec(OLD_SCHEMA);
			await db.exec(migration);
			await db.exec(migration); // idempotente
			const rows = await db.query<{
				id: string;
				slug: string;
				catalog: boolean;
			}>(
				"SELECT id, slug, catalog FROM tags WHERE label ILIKE 'matem%' ORDER BY id",
			);
			expect(rows.rows).toEqual([
				{ id: "libre-1", slug: "matematicas", catalog: false },
				{ id: "matematicas", slug: "matematicas-catalogo", catalog: true },
			]);
			const count = await db.query<{ n: number }>(
				"SELECT count(*)::int AS n FROM tags WHERE catalog",
			);
			expect(count.rows[0]?.n).toBe(50);
			await expect(
				db.exec(
					"INSERT INTO tags (id, slug, label, catalog) VALUES ('x', 'x', 'GEOMETRIA', true)",
				),
			).rejects.toThrow();
		} finally {
			await db.close();
		}
	});
});

// ADR-0045: áreas de conocimiento y familias profesionales (#448).
describe("migración 0014_knowledge_areas", () => {
	const OLD_SCHEMA = `CREATE TABLE "user" (id TEXT PRIMARY KEY);
		CREATE TABLE "resources" (id TEXT PRIMARY KEY);
		CREATE TABLE "tags" (id TEXT PRIMARY KEY, label TEXT NOT NULL);
		INSERT INTO "resources" (id) VALUES ('r1');`;

	test("va después de todas las anteriores en el journal", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ tag: string; when: number }> };
		const entry = journal.entries.find(
			(item) => item.tag === "0014_knowledge_areas",
		);
		expect(entry).toBeDefined();
		// Las posteriores, como 0015, no forman parte de las anteriores a 0014.
		const others = journal.entries.filter(
			(item) => item.tag < "0014_knowledge_areas",
		);
		expect(Math.max(...others.map((item) => item.when))).toBeLessThan(
			entry?.when ?? 0,
		);
	});

	test("crea el catálogo una vez y coincide con setup.ts", async () => {
		const migration = (
			await readFile(
				path.join(migrationsDir, "0014_knowledge_areas.sql"),
				"utf8",
			)
		).replaceAll("--> statement-breakpoint", "");
		const { KNOWLEDGE_AREA_SEED_SQL, KNOWLEDGE_AREA_SEED } =
			await import("./knowledge-areas.ts");
		const { SCHEMA_STATEMENTS } = await import("./setup.ts");
		expect(migration).toContain(KNOWLEDGE_AREA_SEED_SQL);
		expect(SCHEMA_STATEMENTS).toContain(KNOWLEDGE_AREA_SEED_SQL);

		const db = new PGlite();
		try {
			await db.exec(OLD_SCHEMA);
			await db.exec(migration);
			await db.exec(migration); // idempotente
			const count = await db.query<{ n: number }>(
				"SELECT count(*)::int AS n FROM knowledge_areas",
			);
			expect(count.rows[0]?.n).toBe(KNOWLEDGE_AREA_SEED.length);
			await db.exec(
				"INSERT INTO resource_knowledge_areas (resource_id, area_id) VALUES ('r1', 'quimica')",
			);
			await db.exec(
				"INSERT INTO resource_professional_families (resource_id, family_id) VALUES ('r1', 'sanidad')",
			);
			// Un área con recursos no se puede borrar: se desactiva.
			await expect(
				db.exec("DELETE FROM knowledge_areas WHERE id = 'quimica'"),
			).rejects.toThrow();
			await expect(
				db.exec(
					"INSERT INTO knowledge_areas (id, label, block_id) VALUES ('x', 'QUIMICA', 'ciencias')",
				),
			).rejects.toThrow();
			const retired = await db.query<{ column_name: string }>(
				"SELECT column_name FROM information_schema.columns WHERE table_name = 'tags' AND column_name = 'retired_at'",
			);
			expect(retired.rows).toHaveLength(1);
		} finally {
			await db.close();
		}
	});
});

// ADR-0044 (#421): contador de visitas. 0012 queda para #457.
describe("migración 0013_resource_views", () => {
	test("coincide con setup.ts y se puede aplicar dos veces", async () => {
		const migration = await readFile(
			path.join(migrationsDir, "0013_resource_views.sql"),
			"utf8",
		);
		const { RESOURCE_VIEWS_SCHEMA } = await import("./setup.ts");
		const statements = migration
			.replace(/^--[^\n]*\n/, "")
			.split("--> statement-breakpoint")
			.map((statement) => statement.trim().replace(/;$/, ""));
		expect(statements).toEqual(RESOURCE_VIEWS_SCHEMA);

		const db = new PGlite();
		try {
			await db.exec(`CREATE TABLE "resources" (id TEXT PRIMARY KEY);
				INSERT INTO resources (id) VALUES ('r1');`);
			const sql = migration.replaceAll("--> statement-breakpoint", "");
			await db.exec(sql);
			await db.exec(sql);
			await db.exec(
				"INSERT INTO resource_view_sessions (resource_id, session_hash) VALUES ('r1', 'h')",
			);
			await expect(
				db.exec(
					"INSERT INTO resource_view_sessions (resource_id, session_hash) VALUES ('r1', 'h')",
				),
			).rejects.toThrow();
			await db.exec("DELETE FROM resources WHERE id = 'r1'");
			const left = await db.query<{ n: number }>(
				"SELECT count(*)::int AS n FROM resource_view_sessions",
			);
			expect(left.rows[0]?.n).toBe(0);
		} finally {
			await db.close();
		}
	});
});

// Issue #473: un recurso sin idioma en origen se guarda sin idioma, no "es".
describe("migración 0016_resource_language_nullable", () => {
	const OLD_RESOURCES =
		'CREATE TABLE "resources" (id TEXT PRIMARY KEY, title TEXT NOT NULL, language VARCHAR(10) NOT NULL)';
	const NULL_LANGUAGE_INSERT = `INSERT INTO "resources" (id, title, language) VALUES ('r2', 'Sin idioma', NULL)`;

	test("está en el journal y quita el NOT NULL de resources.language", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ tag: string }> };
		expect(journal.entries.map((entry) => entry.tag)).toContain(
			"0016_resource_language_nullable",
		);

		const migration = await readFile(
			path.join(migrationsDir, "0016_resource_language_nullable.sql"),
			"utf8",
		);
		const db = new PGlite();
		try {
			await db.exec(OLD_RESOURCES);
			await expect(db.exec(NULL_LANGUAGE_INSERT)).rejects.toThrow();
			await db.exec(migration);
			await db.exec(migration);
			await db.exec(NULL_LANGUAGE_INSERT);
		} finally {
			await db.close();
		}
	});

	test("el esquema de arranque (setup.ts) también lo quita en una base previa", async () => {
		const db = new PGlite();
		try {
			await db.exec(OLD_RESOURCES);
			const dropNotNull = SCHEMA_STATEMENTS.find((statement) =>
				/ALTER COLUMN language DROP NOT NULL/i.test(statement),
			);
			expect(dropNotNull).toBeDefined();
			await db.exec(dropNotNull as string);
			await db.exec(NULL_LANGUAGE_INSERT);
		} finally {
			await db.close();
		}
	});
});

// Issue #456: perfil migrado del Procomún anterior. Era la 0017, pero la 0018
// de #471 llegó antes a main: pasa a 0019 para ir detrás con un `when` mayor.
describe("migración 0019_user_profile", () => {
	// Era la última; con #470 detrás van las de la cola de miniaturas (0020 y
	// 0021), así que se comprueba que va detrás de todo lo anterior a ellas.
	test("va detrás de todas las anteriores, hasta la 0018", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ tag: string; when: number }> };
		const entry = journal.entries.find(
			(item) => item.tag === "0019_user_profile",
		);
		expect(entry).toBeDefined();
		const previous = journal.entries.filter(
			(item) => item.tag < "0019_user_profile",
		);
		expect(entry?.when).toBeGreaterThan(
			Math.max(...previous.map((item) => item.when)),
		);
		expect(entry?.when ?? 0).toBeGreaterThan(1793200000000);
	});

	test("es idempotente y el perfil se borra con el usuario", async () => {
		const migration = (
			await readFile(path.join(migrationsDir, "0019_user_profile.sql"), "utf8")
		).replaceAll("--> statement-breakpoint", "");
		const db = new PGlite();
		try {
			await db.exec('CREATE TABLE "user" (id text PRIMARY KEY)');
			await db.exec(migration);
			await db.exec(migration);
			await db.exec(`INSERT INTO "user" (id) VALUES ('u1')`);
			await db.exec(
				`INSERT INTO "user_profile" (user_id, country_code, locality) VALUES ('u1', 'ES', 'Burgos')`,
			);
			await db.exec(`DELETE FROM "user" WHERE id = 'u1'`);
			const rows = await db.query('SELECT * FROM "user_profile"');
			expect(rows.rows).toHaveLength(0);
		} finally {
			await db.close();
		}
	});
});

// Renumerada a 0018: la 0016 de #473 ya esta en main y #488 reclamo la 0017
// para user_profile, asi que esta va detras (AGENTS.md: renumera el ultimo).
describe("journal combinado de areas y miniaturas (#471)", () => {
	test("conserva 0014 y aplica la de miniaturas despues, con otro idx y when", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const areas = journal.entries.find(
			(entry) => entry.tag === "0014_knowledge_areas",
		);
		const screenshots = journal.entries.find(
			(entry) => entry.tag === "0018_elpx_has_screenshot",
		);
		expect(areas).toBeDefined();
		expect(screenshots).toBeDefined();
		// Ya no es la inmediatamente siguiente a 0014: entre medias esta la 0016
		// de #473, que se mezclo antes. Lo que importa es que va despues, con su
		// propio idx y su propio when, y que 0014 se conserva.
		expect(screenshots?.idx ?? -1).toBeGreaterThan(areas?.idx ?? 0);
		expect(screenshots?.when ?? 0).toBeGreaterThan(areas?.when ?? 0);
		// Ya no es la ultima: detras van la 0019_user_profile de #488 y las de
		// la cola de miniaturas de #470.
	});
});

// #470 (ADR-0046): cola de miniaturas generadas en el servidor.
describe("migración 0020_elpx_thumbnail_queue", () => {
	const COLUMNS_QUERY = `SELECT column_name FROM information_schema.columns
		WHERE table_name = 'elpx_projects' AND column_name LIKE 'thumbnail_%'
		ORDER BY column_name`;

	test("va detrás de 0018 y de la 0019 de #488 con el when reservado", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const screenshots = journal.entries.find(
			(entry) => entry.tag === "0018_elpx_has_screenshot",
		);
		const profile = journal.entries.find(
			(entry) => entry.tag === "0019_user_profile",
		);
		const queue = journal.entries.find(
			(entry) => entry.tag === "0020_elpx_thumbnail_queue",
		);
		expect(profile).toBeDefined();
		expect(queue?.idx ?? -1).toBeGreaterThan(screenshots?.idx ?? 0);
		// La 0019_user_profile de #488 ya está en main: esta va justo detrás.
		expect(queue?.idx).toBe((profile?.idx ?? -2) + 1);
		expect(queue?.when).toBe(1793400000000);
		expect(queue?.when ?? 0).toBeGreaterThan(profile?.when ?? Infinity);
		expect(queue?.when ?? 0).toBeGreaterThan(screenshots?.when ?? 0);
	});

	test("coincide con setup.ts, se aplica dos veces y deja nulo el estado de los previos", async () => {
		const migration = await readFile(
			path.join(migrationsDir, "0020_elpx_thumbnail_queue.sql"),
			"utf8",
		);
		const { ELPX_THUMBNAIL_QUEUE_SCHEMA, SCHEMA_STATEMENTS } =
			await import("./setup.ts");
		const statements = migration
			.replace(/^--[^\n]*\n/, "")
			.split("--> statement-breakpoint")
			.map((statement) => statement.trim().replace(/;$/, ""));
		expect(statements).toEqual([...ELPX_THUMBNAIL_QUEUE_SCHEMA]);
		for (const statement of ELPX_THUMBNAIL_QUEUE_SCHEMA) {
			expect(SCHEMA_STATEMENTS).toContain(statement);
		}

		const db = new PGlite();
		try {
			await db.exec(
				`CREATE TABLE "elpx_projects" (id TEXT PRIMARY KEY, has_preview BOOLEAN NOT NULL DEFAULT false);
				INSERT INTO elpx_projects (id) VALUES ('previo');`,
			);
			const sql = migration.replaceAll("--> statement-breakpoint", "");
			await db.exec(sql);
			await db.exec(sql);
			const columns = await db.query<{ column_name: string }>(COLUMNS_QUERY);
			expect(columns.rows.map((row) => row.column_name)).toEqual([
				"thumbnail_attempts",
				"thumbnail_error",
				"thumbnail_file",
				"thumbnail_next_attempt_at",
				"thumbnail_status",
				"thumbnail_updated_at",
			]);
			const rows = await db.query<{
				thumbnail_status: string | null;
				thumbnail_attempts: number;
			}>("SELECT thumbnail_status, thumbnail_attempts FROM elpx_projects");
			expect(rows.rows).toEqual([
				{ thumbnail_status: null, thumbnail_attempts: 0 },
			]);
			await expect(
				db.exec(
					"UPDATE elpx_projects SET thumbnail_status = 'inventado' WHERE id = 'previo'",
				),
			).rejects.toThrow();
		} finally {
			await db.close();
		}
	});
});

// Revisión de #481 (adenda 2026-11-03 de ADR-0046): la ruta de miniaturas
// busca el dueño del fichero en cada petición.
describe("migración 0021_thumbnail_owner_indexes", () => {
	test("va detrás de 0020 en el journal", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const queue = journal.entries.find(
			(entry) => entry.tag === "0020_elpx_thumbnail_queue",
		);
		const owners = journal.entries.find(
			(entry) => entry.tag === "0021_thumbnail_owner_indexes",
		);
		expect(owners?.idx).toBe((queue?.idx ?? -2) + 1);
		expect(owners?.when ?? 0).toBeGreaterThan(queue?.when ?? 0);
	});

	test("coincide con setup.ts, se aplica dos veces y crea los dos índices", async () => {
		const migration = await readFile(
			path.join(migrationsDir, "0021_thumbnail_owner_indexes.sql"),
			"utf8",
		);
		const { THUMBNAIL_OWNER_INDEXES_SCHEMA, SCHEMA_STATEMENTS } =
			await import("./setup.ts");
		const statements = migration
			.replace(/^--[^\n]*\n/, "")
			.split("--> statement-breakpoint")
			.map((statement) => statement.trim().replace(/;$/, ""));
		expect(statements).toEqual([...THUMBNAIL_OWNER_INDEXES_SCHEMA]);
		for (const statement of THUMBNAIL_OWNER_INDEXES_SCHEMA) {
			expect(SCHEMA_STATEMENTS).toContain(statement);
		}

		const db = new PGlite();
		try {
			await db.exec(
				`CREATE TABLE "resources" (id TEXT PRIMARY KEY, thumbnail_url TEXT);
				CREATE TABLE "elpx_projects" (id TEXT PRIMARY KEY, thumbnail_file TEXT);`,
			);
			const sql = migration.replaceAll("--> statement-breakpoint", "");
			await db.exec(sql);
			await db.exec(sql);
			const indexes = await db.query<{ indexname: string }>(
				`SELECT indexname FROM pg_indexes
				WHERE indexname IN ('idx_resources_thumbnail_url', 'idx_elpx_projects_thumbnail_file')
				ORDER BY indexname`,
			);
			expect(indexes.rows.map((row) => row.indexname)).toEqual([
				"idx_elpx_projects_thumbnail_file",
				"idx_resources_thumbnail_url",
			]);
		} finally {
			await db.close();
		}
	});
});

// Revisión de #512 (2026-11-08): el migrador de drizzle solo aplica una
// migración cuyo `when` sea mayor que el `created_at` de la última aplicada.
// Si la cola de miniaturas comparte número o `when` con una ya aplicada, se
// salta en silencio y la de índices posterior falla. Se prueba con el migrador
// real de drizzle sobre PGlite.
describe("actualización con el migrador de drizzle (#512)", () => {
	// Última migración de main: la 0019_user_profile de #488, ya mezclada.
	const MAIN_LAST_TAG = "0019_user_profile";
	// Última migración de main antes de mezclarse #488.
	const BEFORE_PROFILE_TAG = "0018_elpx_has_screenshot";
	const QUEUE_TAG = "0020_elpx_thumbnail_queue";
	const OWNER_INDEXES_TAG = "0021_thumbnail_owner_indexes";
	const THUMBNAIL_COLUMNS_QUERY = `SELECT column_name FROM information_schema.columns
		WHERE table_name = 'elpx_projects' AND column_name LIKE 'thumbnail_%'`;
	const OWNER_INDEXES_QUERY = `SELECT indexname FROM pg_indexes
		WHERE indexname IN ('idx_resources_thumbnail_url', 'idx_elpx_projects_thumbnail_file')`;

	type JournalEntry = { idx: number; when: number; tag: string };

	async function readJournal(): Promise<{ entries: JournalEntry[] }> {
		return JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		);
	}

	/**
	 * Base tal como la deja main: el esquema completo sin la cola de miniaturas
	 * ni sus índices, y la tabla de control de drizzle con todas las entradas
	 * del journal hasta `lastTag` (por defecto `MAIN_LAST_TAG`). La cadena
	 * 0000→0001 no se puede reproducir desde cero (0001 cambia email_verified a
	 * boolean sin USING), así que se parte del esquema de arranque y se retira
	 * lo que añade este PR. Si la base se quedó antes de la 0019, también se
	 * retira la tabla de perfiles que crea esa migración.
	 */
	async function mainDatabase(lastTag = MAIN_LAST_TAG): Promise<PGlite> {
		const { createTables } = await import("./setup.ts");
		const db = new PGlite();
		await createTables(db);
		await db.exec(`ALTER TABLE elpx_projects
			DROP COLUMN thumbnail_status, DROP COLUMN thumbnail_file,
			DROP COLUMN thumbnail_attempts, DROP COLUMN thumbnail_error,
			DROP COLUMN thumbnail_updated_at, DROP COLUMN thumbnail_next_attempt_at;
			DROP INDEX IF EXISTS idx_resources_thumbnail_url;`);
		if (lastTag < MAIN_LAST_TAG) {
			await db.exec('DROP TABLE "user_profile"');
		}
		const journal = await readJournal();
		const mainLast = journal.entries.findIndex(
			(entry) => entry.tag === lastTag,
		);
		expect(mainLast).toBeGreaterThanOrEqual(0);
		await db.exec(`CREATE SCHEMA drizzle;
			CREATE TABLE drizzle.__drizzle_migrations (
				id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint
			);`);
		for (const entry of journal.entries.slice(0, mainLast + 1)) {
			await db.query(
				"INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)",
				[entry.tag, entry.when],
			);
		}
		return db;
	}

	async function migrateAll(db: PGlite) {
		await migrate(drizzle(db), { migrationsFolder: migrationsDir });
	}

	async function expectThumbnailSchema(db: PGlite) {
		const columns = await db.query(THUMBNAIL_COLUMNS_QUERY);
		expect(columns.rows).toHaveLength(6);
		const indexes = await db.query(OWNER_INDEXES_QUERY);
		expect(indexes.rows).toHaveLength(2);
	}

	test("las migraciones de la cola van detrás de main y de la 0019 de #488", async () => {
		const journal = await readJournal();
		const tags = journal.entries.map((entry) => entry.tag);
		const mainLast = tags.indexOf(MAIN_LAST_TAG);
		const queueAt = tags.indexOf(QUEUE_TAG);
		expect(queueAt).toBeGreaterThan(mainLast);
		expect(tags.indexOf(OWNER_INDEXES_TAG)).toBe(queueAt + 1);
		const queue = journal.entries[queueAt] as JournalEntry;
		const profile = journal.entries[mainLast] as JournalEntry;
		expect(queue.when).toBeGreaterThan(profile.when);
	});

	test("en una base nueva el esquema de arranque trae la cola y sus índices", async () => {
		const { createTables } = await import("./setup.ts");
		const db = new PGlite();
		try {
			await createTables(db);
			await expectThumbnailSchema(db);
		} finally {
			await db.close();
		}
	});

	test("en una base migrada con main aplica la cola y los índices", async () => {
		const db = await mainDatabase();
		try {
			expect((await db.query(THUMBNAIL_COLUMNS_QUERY)).rows).toHaveLength(0);
			await migrateAll(db);
			await expectThumbnailSchema(db);
		} finally {
			await db.close();
		}
	});

	// Antes se simulaba la 0019 de #488 con una fila a mano en la tabla de
	// control; ya está en main, así que se aplica la migración real.
	test("en una base que se quedó en la 0018 aplica la 0019 de main, la cola y los índices", async () => {
		const db = await mainDatabase(BEFORE_PROFILE_TAG);
		try {
			const profileTable = `SELECT 1 FROM information_schema.tables
				WHERE table_name = 'user_profile'`;
			expect((await db.query(profileTable)).rows).toHaveLength(0);
			await migrateAll(db);
			expect((await db.query(profileTable)).rows).toHaveLength(1);
			await expectThumbnailSchema(db);
			const applied = await db.query<{ created_at: string }>(
				"SELECT created_at FROM drizzle.__drizzle_migrations ORDER BY id",
			);
			const journal = await readJournal();
			expect(applied.rows.map((row) => Number(row.created_at))).toEqual(
				journal.entries.map((entry) => entry.when),
			);
		} finally {
			await db.close();
		}
	});
	test("una base con la 0027 aplica después la migración de itinerarios", async () => {
		const db = await mainDatabase("0027_taxonomy_articulo");
		try {
			await db.exec(
				"ALTER TABLE collections DROP COLUMN import_source, DROP COLUMN external_id, DROP COLUMN published_at",
			);
			const query =
				"SELECT 1 FROM information_schema.columns WHERE table_name = 'collections' AND column_name = 'external_id'";
			expect((await db.query(query)).rows).toHaveLength(0);
			await migrateAll(db);
			expect((await db.query(query)).rows).toHaveLength(1);
		} finally {
			await db.close();
		}
	});
});

describe("0027_taxonomy_articulo (#595)", () => {
	test("añade «Artículo» a resource-type y es idempotente", async () => {
		const migration = await readFile(
			path.join(migrationsDir, "0027_taxonomy_articulo.sql"),
			"utf8",
		);
		const db = new PGlite();
		try {
			await db.exec(
				`CREATE TABLE "taxonomies" (id TEXT PRIMARY KEY, slug VARCHAR(255) NOT NULL UNIQUE, name TEXT NOT NULL, type VARCHAR(100) NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT NOW(), updated_at TIMESTAMP NOT NULL DEFAULT NOW())`,
			);
			await db.exec(migration);
			await db.exec(migration);
			const rows = await db.query<{ name: string }>(
				`SELECT name FROM taxonomies WHERE type = 'resource-type' AND slug = 'articulo'`,
			);
			expect(rows.rows).toEqual([{ name: "Artículo" }]);
		} finally {
			await db.close();
		}
	});
});

// Issue #432: los itinerarios del Procomún antiguo se importan como colecciones.
// La clave de importación es (import_source, external_id), como en resources.
// La 0028 se aplica después de la 0027 ya integrada en main.
describe("migración 0028_collections_legacy_import", () => {
	const OLD_COLLECTIONS = `CREATE TABLE "collections" (
		id TEXT PRIMARY KEY,
		slug VARCHAR(512) NOT NULL UNIQUE,
		title TEXT NOT NULL
	)`;
	const COLUMNS_QUERY = `SELECT column_name FROM information_schema.columns
		WHERE table_name = 'collections'
		AND column_name IN ('import_source', 'external_id', 'published_at')
		ORDER BY column_name`;
	const insert = (id: string, externalId: string | null) =>
		`INSERT INTO "collections" (id, slug, title, import_source, external_id)
		VALUES ('${id}', '${id}', 'T', 'legacy-procomun', ${externalId ? `'${externalId}'` : "NULL"})`;

	test("va después de la 0021 en el journal", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const previous = journal.entries.findIndex(
			(entry) => entry.tag === "0021_thumbnail_owner_indexes",
		);
		const current = journal.entries.findIndex(
			(entry) => entry.tag === "0028_collections_legacy_import",
		);
		expect(previous).toBeGreaterThanOrEqual(0);
		expect(current).toBeGreaterThan(previous);
		expect(journal.entries[current]?.when ?? 0).toBeGreaterThan(
			journal.entries[previous]?.when ?? Infinity,
		);
	});

	async function assertSchema(db: PGlite) {
		expect((await db.query(COLUMNS_QUERY)).rows).toEqual([
			{ column_name: "external_id" },
			{ column_name: "import_source" },
			{ column_name: "published_at" },
		]);
		await db.exec(insert("c1", "it-1"));
		// Dos colecciones con la misma clave de importación no pueden existir.
		await expect(db.exec(insert("c2", "it-1"))).rejects.toThrow();
		// Las que no vienen de una importación no se restringen entre sí.
		await db.exec(insert("c3", null));
		await db.exec(insert("c4", null));
	}

	test("añade las columnas y el índice único parcial, y se puede aplicar dos veces", async () => {
		const migration = (
			await readFile(
				path.join(migrationsDir, "0028_collections_legacy_import.sql"),
				"utf8",
			)
		).replaceAll("--> statement-breakpoint", "");
		const db = new PGlite();
		try {
			await db.exec(OLD_COLLECTIONS);
			await db.exec(migration);
			await db.exec(migration);
			await assertSchema(db);
		} finally {
			await db.close();
		}
	});

	test("createTables deja el mismo esquema en una base nueva y en una previa", async () => {
		const { createTables } = await import("./setup.ts");
		const fresh = new PGlite();
		try {
			await createTables(fresh);
			await fresh.exec(
				`INSERT INTO "user" (id, email, name) VALUES ('u1', 'u1@ejemplo.test', 'U')`,
			);
			expect((await fresh.query(COLUMNS_QUERY)).rows).toHaveLength(3);
			const insertWithCurator = (id: string, externalId: string) =>
				`INSERT INTO "collections" (id, slug, title, description, curator_id, import_source, external_id)
				VALUES ('${id}', '${id}', 'T', 'D', 'u1', 'legacy-procomun', '${externalId}')`;
			await fresh.exec(insertWithCurator("c1", "it-1"));
			await expect(
				fresh.exec(insertWithCurator("c2", "it-1")),
			).rejects.toThrow();
		} finally {
			await fresh.close();
		}

		const previous = new PGlite();
		try {
			await previous.exec(OLD_COLLECTIONS);
			for (const statement of SCHEMA_STATEMENTS.filter(
				(s) =>
					/collections/i.test(s) &&
					/import_source|external_id|published_at/.test(s),
			)) {
				await previous.exec(statement);
			}
			await assertSchema(previous);
		} finally {
			await previous.close();
		}
	});
});

// #533: el «Sobre mí» queda solo en user_profile.about, privado como el resto
// del perfil (ADR-0037). La 0029 le pasa el user.bio que se escribió en la
// plataforma nueva y borra esa columna. setup.ts aplica la misma sentencia.
describe("migración 0029_user_bio_to_profile", () => {
	test("va en el journal con su when reservado", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ tag: string; when: number }> };
		const entry = journal.entries.find(
			(item) => item.tag === "0029_user_bio_to_profile",
		);
		expect(entry?.when).toBe(1793700000000);
	});

	test("coincide con setup.ts, mueve la bio sin perder el «Sobre mí» importado y es idempotente", async () => {
		const migration = await readFile(
			path.join(migrationsDir, "0029_user_bio_to_profile.sql"),
			"utf8",
		);
		const { USER_BIO_TO_PROFILE } = await import("./setup.ts");
		expect(migration.replace(/^(--[^\n]*\n)+/, "").trim()).toBe(
			`${USER_BIO_TO_PROFILE};`,
		);
		expect(SCHEMA_STATEMENTS).toContain(USER_BIO_TO_PROFILE);

		const db = new PGlite();
		try {
			await db.exec(`CREATE TABLE "user" (id text PRIMARY KEY, bio text);
				CREATE TABLE "user_profile" (user_id text PRIMARY KEY, locality text, about text,
					created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now());
				INSERT INTO "user" (id, bio) VALUES
					('u1', 'Nueva 1'), ('u2', 'Nueva 2'), ('u3', '  '), ('u4', NULL), ('u5', 'Nueva 5'),
					('u6', E'\\t\\n \\r\\n');
				INSERT INTO "user_profile" (user_id, locality, about) VALUES
					('u2', 'Burgos', 'Antiguo 2'), ('u3', NULL, 'Antiguo 3'), ('u5', 'Soria', NULL),
					('u6', NULL, 'Antiguo 6');`);
			await db.exec(migration);
			await db.exec(migration);

			const profiles = await db.query<{
				user_id: string;
				locality: string | null;
				about: string | null;
				edited: boolean;
			}>(
				'SELECT user_id, locality, about, about_edited_at IS NOT NULL AS edited FROM "user_profile" ORDER BY user_id',
			);
			expect(profiles.rows).toEqual([
				// Sin fila de perfil: se crea con la bio.
				{ user_id: "u1", locality: null, about: "Nueva 1", edited: true },
				// Lo escrito en la plataforma nueva prevalece sobre lo importado.
				{ user_id: "u2", locality: "Burgos", about: "Nueva 2", edited: true },
				// Una bio en blanco no borra el «Sobre mí» importado, que sigue
				// sin marcar como editado: la administración no lo ve (#586).
				{ user_id: "u3", locality: null, about: "Antiguo 3", edited: false },
				{ user_id: "u5", locality: "Soria", about: "Nueva 5", edited: true },
				// Tabuladores y saltos de línea tampoco cuentan como contenido (#586).
				{ user_id: "u6", locality: null, about: "Antiguo 6", edited: false },
			]);
			const columns = await db.query<{ column_name: string }>(
				"SELECT column_name FROM information_schema.columns WHERE table_name = 'user'",
			);
			expect(columns.rows.map((row) => row.column_name)).not.toContain("bio");
		} finally {
			await db.close();
		}
	});

	// Revisión de #586: con el migrador real, sobre una base que se quedó en la
	// 0021 (con user.bio y sin about_edited_at), la bio se copia antes de borrar
	// la columna.
	test("con el migrador de drizzle copia la bio a user_profile.about y después borra user.bio", async () => {
		const { createTables } = await import("./setup.ts");
		const db = new PGlite();
		try {
			await createTables(db);
			await db.exec(`ALTER TABLE "user" ADD COLUMN bio TEXT;
				ALTER TABLE "user_profile" DROP COLUMN about_edited_at;
				INSERT INTO "user" (id, email, bio) VALUES
					('nueva', 'nueva@example.test', 'Escrita en la plataforma'),
					('importada', 'importada@example.test', NULL);
				INSERT INTO "user_profile" (user_id, about) VALUES ('importada', 'Del Procomún anterior');
				CREATE SCHEMA drizzle;
				CREATE TABLE drizzle.__drizzle_migrations (
					id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint
				);`);
			const journal = JSON.parse(
				await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
			) as { entries: Array<{ tag: string; when: number }> };
			const at = journal.entries.findIndex(
				(entry) => entry.tag === "0029_user_bio_to_profile",
			);
			for (const entry of journal.entries.slice(0, at)) {
				await db.query(
					"INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)",
					[entry.tag, entry.when],
				);
			}

			await migrate(drizzle(db), { migrationsFolder: migrationsDir });

			const profiles = await db.query(
				'SELECT user_id, about, about_edited_at IS NOT NULL AS edited FROM "user_profile" ORDER BY user_id',
			);
			expect(profiles.rows).toEqual([
				{ user_id: "importada", about: "Del Procomún anterior", edited: false },
				{ user_id: "nueva", about: "Escrita en la plataforma", edited: true },
			]);
			const bio = await db.query(
				"SELECT 1 FROM information_schema.columns WHERE table_name = 'user' AND column_name = 'bio'",
			);
			expect(bio.rows).toHaveLength(0);
		} finally {
			await db.close();
		}
	});
});

// Issue #539: las colecciones también se pueden denunciar. Una denuncia apunta
// a un recurso o a una colección, nunca a los dos ni a ninguno.
describe("migración 0030_reports_collections", () => {
	const OLD_SCHEMA = `CREATE TABLE "user" (id TEXT PRIMARY KEY);
		CREATE TABLE "resources" (id TEXT PRIMARY KEY);
		CREATE TABLE "collections" (id TEXT PRIMARY KEY);
		CREATE TABLE "reports" (
			id TEXT PRIMARY KEY,
			resource_id TEXT NOT NULL REFERENCES "resources"(id) ON DELETE CASCADE,
			reporter_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
			reason VARCHAR(50) NOT NULL,
			status VARCHAR(20) NOT NULL DEFAULT 'pending'
		);
		INSERT INTO "resources" (id) VALUES ('r1');
		INSERT INTO "collections" (id) VALUES ('c1');
		INSERT INTO "reports" (id, resource_id, reason) VALUES ('previa', 'r1', 'spam');`;
	const sqlText = (value: string | null) => (value ? `'${value}'` : "NULL");
	const insert = (
		id: string,
		resourceId: string | null,
		collectionId: string | null,
	) =>
		`INSERT INTO "reports" (id, resource_id, collection_id, reason)
		VALUES ('${id}', ${sqlText(resourceId)}, ${sqlText(collectionId)}, 'spam')`;

	test("está en el journal justo después de la 0029, con un when posterior", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const entry = journal.entries.find(
			(item) => item.tag === "0030_reports_collections",
		);
		const profile = journal.entries.find(
			(item) => item.tag === "0029_user_bio_to_profile",
		);
		expect(entry?.idx).toBe((profile?.idx ?? -1) + 1);
		expect(entry?.when).toBe(1793900000000);
		expect(entry?.when ?? 0).toBeGreaterThan(profile?.when ?? Infinity);
	});

	async function assertSchema(db: PGlite) {
		// La denuncia previa sigue apuntando a su recurso.
		const previous = await db.query<{ resource_id: string }>(
			`SELECT resource_id FROM "reports" WHERE id = 'previa'`,
		);
		expect(previous.rows).toEqual([{ resource_id: "r1" }]);
		await db.exec(insert("a-coleccion", null, "c1"));
		await expect(db.exec(insert("a-nada", null, null))).rejects.toThrow();
		await expect(db.exec(insert("a-ambos", "r1", "c1"))).rejects.toThrow();
		// Al borrar la colección se van sus denuncias.
		await db.exec(`DELETE FROM "collections" WHERE id = 'c1'`);
		const rows = await db.query<{ id: string }>(
			`SELECT id FROM "reports" ORDER BY id`,
		);
		expect(rows.rows).toEqual([{ id: "previa" }]);
	}

	test("es idempotente y admite denuncias de colecciones", async () => {
		const migration = (
			await readFile(
				path.join(migrationsDir, "0030_reports_collections.sql"),
				"utf8",
			)
		).replaceAll("--> statement-breakpoint", "");
		const db = new PGlite();
		try {
			await db.exec(OLD_SCHEMA);
			await db.exec(migration);
			await db.exec(migration);
			await assertSchema(db);
		} finally {
			await db.close();
		}
	});

	// Review de #585: con el migrador real de drizzle, sobre una base que tiene
	// aplicadas todas las migraciones del journal anteriores a la 0030. Si su
	// `when` quedara por debajo del de una migración ya
	// aplicada, drizzle se la saltaría en silencio y este test fallaría.
	test("el migrador de drizzle la aplica sobre una base con las anteriores", async () => {
		const { createTables } = await import("./setup.ts");
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ tag: string; when: number }> };
		const at = journal.entries.findIndex(
			(item) => item.tag === "0030_reports_collections",
		);
		expect(at).toBeGreaterThan(0);
		const db = new PGlite();
		try {
			await createTables(db);
			// Se retira lo que añade la 0030 para partir del esquema de la 0029.
			await db.exec(`DELETE FROM "reports" WHERE resource_id IS NULL;
				ALTER TABLE "reports" DROP CONSTRAINT IF EXISTS "reports_target_check";
				DROP INDEX IF EXISTS "idx_reports_collection_id";
				ALTER TABLE "reports" DROP COLUMN "collection_id";
				ALTER TABLE "reports" ALTER COLUMN "resource_id" SET NOT NULL;
				CREATE SCHEMA drizzle;
				CREATE TABLE drizzle.__drizzle_migrations (
					id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint
				);`);
			for (const entry of journal.entries.slice(0, at)) {
				await db.query(
					"INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)",
					[entry.tag, entry.when],
				);
			}
			await migrate(drizzle(db), { migrationsFolder: migrationsDir });
			const column = await db.query(`SELECT 1 FROM information_schema.columns
				WHERE table_name = 'reports' AND column_name = 'collection_id'`);
			expect(column.rows).toHaveLength(1);
			const check = await db.query(`SELECT 1 FROM pg_constraint
				WHERE conname = 'reports_target_check'`);
			expect(check.rows).toHaveLength(1);
		} finally {
			await db.close();
		}
	});

	test("el esquema de arranque (setup.ts) hace lo mismo en una base previa", async () => {
		const statements = SCHEMA_STATEMENTS.filter((statement) =>
			/"reports"[\s\S]*(collection_id|resource_id DROP NOT NULL)/.test(
				statement,
			),
		);
		expect(statements.length).toBeGreaterThan(0);
		const db = new PGlite();
		try {
			await db.exec(OLD_SCHEMA);
			for (const statement of [...statements, ...statements]) {
				await db.exec(statement);
			}
			await assertSchema(db);
		} finally {
			await db.close();
		}
	});
});

test("0032 conserva colecciones previas y crea sesiones de visita sin duplicados (#608)", async () => {
	const migration = await readFile(
		path.join(migrationsDir, "0032_collection_views.sql"),
		"utf8",
	);
	const { COLLECTION_VIEWS_SCHEMA } = await import("./setup.ts");
	const statements = migration
		.split("--> statement-breakpoint")
		.map((statement) => statement.trim().replace(/;$/, ""));
	expect(statements).toEqual(COLLECTION_VIEWS_SCHEMA);
	const db = new PGlite();
	try {
		await db.exec(
			"CREATE TABLE collections (id TEXT PRIMARY KEY); INSERT INTO collections VALUES ('c1');",
		);
		const sql = migration.replaceAll("--> statement-breakpoint", "");
		await db.exec(sql);
		await db.exec(sql);
		expect((await db.query("SELECT view_count FROM collections")).rows).toEqual(
			[{ view_count: 0 }],
		);
		await db.exec(
			"INSERT INTO collection_view_sessions (collection_id, session_hash) VALUES ('c1', 'hash');",
		);
		await expect(
			db.exec(
				"INSERT INTO collection_view_sessions (collection_id, session_hash) VALUES ('c1', 'hash');",
			),
		).rejects.toThrow();
		await db.exec("DELETE FROM collections WHERE id = 'c1';");
		expect(
			(await db.query("SELECT * FROM collection_view_sessions")).rows,
		).toEqual([]);
	} finally {
		await db.close();
	}
});

test("0033 añade valoraciones acotadas y únicas a colecciones existentes (#609)", async () => {
	const migration = await readFile(
		path.join(migrationsDir, "0033_collection_ratings.sql"),
		"utf8",
	);
	expect(
		SCHEMA_STATEMENTS.find((statement) =>
			statement.includes('"collection_ratings"'),
		),
	).toBe(migration.trim().slice(0, -1));
	const db = new PGlite();
	try {
		await db.exec(`
			CREATE TABLE collections (id TEXT PRIMARY KEY);
			CREATE TABLE "user" (id TEXT PRIMARY KEY, last_login_at TIMESTAMP, created_at TIMESTAMP, deleted_at TIMESTAMP);
			INSERT INTO collections VALUES ('importada');
			INSERT INTO "user" (id) VALUES ('cuenta');
		`);
		await db.exec(migration);
		await db.exec(migration);
		await expect(
			db.exec(`INSERT INTO collection_ratings (collection_id, user_id, score)
			VALUES ('importada', 'cuenta', 6)`),
		).rejects.toThrow("collection_ratings_score_check");
		await db.exec(`INSERT INTO collection_ratings (collection_id, user_id, score)
			VALUES ('importada', 'cuenta', 3)`);
		await expect(
			db.exec(`INSERT INTO collection_ratings (collection_id, user_id, score)
			VALUES ('importada', 'cuenta', 4)`),
		).rejects.toThrow("collection_ratings_pkey");
		await db.exec(`DELETE FROM "user" WHERE id = 'cuenta'`);
		expect(
			(await db.query("SELECT score FROM collection_ratings")).rows,
		).toEqual([]);
	} finally {
		await db.close();
	}
});

test("el migrador aplica la 0033 sobre una base que ya tiene la 0032 (#622)", async () => {
	const journal = JSON.parse(
		await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
	) as { entries: Array<{ tag: string; when: number }> };
	const views = journal.entries.find(
		(entry) => entry.tag === "0032_collection_views",
	);
	if (!views) throw new Error("Falta la 0032 en el journal");
	const migration = await readFile(
		path.join(migrationsDir, "0032_collection_views.sql"),
		"utf8",
	);
	const db = new PGlite();
	try {
		await db.exec(`
			CREATE TABLE collections (id TEXT PRIMARY KEY);
			CREATE TABLE "user" (id TEXT PRIMARY KEY, last_login_at TIMESTAMP, created_at TIMESTAMP, deleted_at TIMESTAMP);
			-- La 0037, posterior, añade columnas a resources (#420).
			CREATE TABLE resources (id TEXT PRIMARY KEY, created_at TIMESTAMP, license TEXT);
			-- La 0001 ya creó la tabla que indexa la 0049 (#719).
			CREATE TABLE activity_events (id TEXT PRIMARY KEY, user_id TEXT, created_at TIMESTAMP);
			-- La 0001 ya creó la taxonomía que completa la 0050 (#793).
			CREATE TABLE taxonomies (id TEXT PRIMARY KEY, slug TEXT UNIQUE, name TEXT, type TEXT, created_at TIMESTAMP, updated_at TIMESTAMP);
			CREATE TABLE resource_view_counts (
				resource_id TEXT PRIMARY KEY,
				view_count INTEGER NOT NULL DEFAULT 0,
				legacy_view_count INTEGER,
				updated_at TIMESTAMP NOT NULL DEFAULT NOW()
			);
			CREATE TABLE tags (id TEXT PRIMARY KEY);
			CREATE TABLE knowledge_areas (id TEXT PRIMARY KEY);
			INSERT INTO collections VALUES ('importada');
			CREATE SCHEMA drizzle;
			CREATE TABLE drizzle.__drizzle_migrations (
				id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint
			);
		`);
		await db.exec(migration);
		await db.exec("UPDATE collections SET view_count = 7");
		await db.query(
			"INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)",
			[views.tag, views.when],
		);

		await migrate(drizzle(db), { migrationsFolder: migrationsDir });
		expect(
			(
				await db.query(
					"SELECT to_regclass('idx_activity_events_user_created') AS idx",
				)
			).rows,
		).toEqual([{ idx: "idx_activity_events_user_created" }]);

		expect(
			(await db.query("SELECT score FROM collection_ratings")).rows,
		).toEqual([]);
		expect((await db.query("SELECT view_count FROM collections")).rows).toEqual(
			[{ view_count: 7 }],
		);
	} finally {
		await db.close();
	}
});

test("la migración de metadatos conserva las colecciones existentes (#611)", async () => {
	const migration = await readFile(
		path.join(migrationsDir, "0034_collection_metadata.sql"),
		"utf8",
	);
	const { COLLECTION_METADATA_SCHEMA } = await import("./setup.ts");
	expect(
		migration
			.split("--> statement-breakpoint")
			.map((statement) => statement.trim().replace(/;$/, "")),
	).toEqual(COLLECTION_METADATA_SCHEMA);
	const db = new PGlite();
	try {
		await db.exec(`
			CREATE TABLE collections (id TEXT PRIMARY KEY);
			CREATE TABLE tags (id TEXT PRIMARY KEY);
			CREATE TABLE knowledge_areas (id TEXT PRIMARY KEY);
			INSERT INTO collections (id) VALUES ('coleccion-previa');
		`);
		await db.exec(migration);
		await db.exec(migration);
		const { rows } = await db.query(
			"SELECT id, language, educational_areas FROM collections",
		);
		expect(rows).toEqual([
			{ id: "coleccion-previa", language: null, educational_areas: [] },
		]);
	} finally {
		await db.close();
	}
});

test("Drizzle aplica los metadatos a una base con el contador de visitas (#623)", async () => {
	const journal = JSON.parse(
		await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
	) as { entries: Array<{ tag: string; when: number }> };
	const views = journal.entries.find(
		(entry) => entry.tag === "0032_collection_views",
	);
	if (!views) throw new Error("Falta la 0032 en el journal");
	const migration = await readFile(
		path.join(migrationsDir, `${views.tag}.sql`),
		"utf8",
	);
	const db = new PGlite();
	try {
		await db.exec(`
			CREATE TABLE collections (id TEXT PRIMARY KEY);
			CREATE TABLE "user" (id TEXT PRIMARY KEY, last_login_at TIMESTAMP, created_at TIMESTAMP, deleted_at TIMESTAMP);
			CREATE TABLE resources (id TEXT PRIMARY KEY, created_at TIMESTAMP, license TEXT);
			-- La 0001 ya creó la tabla que indexa la 0049 (#719).
			CREATE TABLE activity_events (id TEXT PRIMARY KEY, user_id TEXT, created_at TIMESTAMP);
			-- La 0001 ya creó la taxonomía que completa la 0050 (#793).
			CREATE TABLE taxonomies (id TEXT PRIMARY KEY, slug TEXT UNIQUE, name TEXT, type TEXT, created_at TIMESTAMP, updated_at TIMESTAMP);
			CREATE TABLE resource_view_counts (
				resource_id TEXT PRIMARY KEY,
				view_count INTEGER NOT NULL DEFAULT 0,
				legacy_view_count INTEGER,
				updated_at TIMESTAMP NOT NULL DEFAULT NOW()
			);
			CREATE TABLE tags (id TEXT PRIMARY KEY);
			CREATE TABLE knowledge_areas (id TEXT PRIMARY KEY);
			INSERT INTO collections VALUES ('coleccion-previa');
			CREATE SCHEMA drizzle;
			CREATE TABLE drizzle.__drizzle_migrations (
				id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint
			);
		`);
		await db.exec(migration);
		await db.exec("UPDATE collections SET view_count = 7");
		await db.query(
			"INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)",
			[views.tag, views.when],
		);

		await migrate(drizzle(db), { migrationsFolder: migrationsDir });

		expect(
			(
				await db.query(
					"SELECT view_count, language, educational_areas FROM collections",
				)
			).rows,
		).toEqual([{ view_count: 7, language: null, educational_areas: [] }]);
	} finally {
		await db.close();
	}
});

test("la migración 0036 coincide con setup.ts y conserva las colecciones (#615)", async () => {
	const migration = await readFile(
		path.join(migrationsDir, "0036_collection_legacy_imported_metadata.sql"),
		"utf8",
	);
	const { COLLECTION_LEGACY_IMPORTED_METADATA_SCHEMA } =
		await import("./setup.ts");
	expect([migration.trim().replace(/;$/, "")]).toEqual(
		COLLECTION_LEGACY_IMPORTED_METADATA_SCHEMA,
	);
	const db = new PGlite();
	try {
		await db.exec(`
			CREATE TABLE collections (id TEXT PRIMARY KEY);
			INSERT INTO collections (id) VALUES ('existente');
		`);
		await db.exec(migration);
		expect(
			(await db.query("SELECT id, legacy_imported_metadata FROM collections"))
				.rows,
		).toEqual([{ id: "existente", legacy_imported_metadata: null }]);
	} finally {
		await db.close();
	}
});

test("la migración 0039 coincide con setup.ts y deja sin visitas de origen las colecciones existentes (#574)", async () => {
	const migration = await readFile(
		path.join(migrationsDir, "0039_collection_legacy_view_count.sql"),
		"utf8",
	);
	const { COLLECTION_LEGACY_VIEW_COUNT_SCHEMA } = await import("./setup.ts");
	expect([migration.trim().replace(/;$/, "")]).toEqual(
		COLLECTION_LEGACY_VIEW_COUNT_SCHEMA,
	);
	const db = new PGlite();
	try {
		await db.exec(`
			CREATE TABLE collections (id TEXT PRIMARY KEY, view_count INTEGER NOT NULL DEFAULT 0);
			INSERT INTO collections (id, view_count) VALUES ('existente', 7);
		`);
		await db.exec(migration);
		await db.exec(migration);
		expect(
			(
				await db.query(
					"SELECT id, view_count, legacy_view_count FROM collections",
				)
			).rows,
		).toEqual([{ id: "existente", view_count: 7, legacy_view_count: null }]);
	} finally {
		await db.close();
	}
});

/** Aplica el journal hasta la migración que puede ejecutar el esquema de prueba. */
async function migrateThrough(db: PGlite, lastTag: string) {
	const { cp, mkdtemp, rm, writeFile } = await import("node:fs/promises");
	const { tmpdir } = await import("node:os");
	const folder = await mkdtemp(path.join(tmpdir(), "procomun-migrations-"));
	try {
		await cp(migrationsDir, folder, { recursive: true });
		const journalPath = path.join(folder, "meta/_journal.json");
		const journal = JSON.parse(await readFile(journalPath, "utf8")) as {
			entries: Array<{ tag: string }>;
		};
		const last = journal.entries.findIndex(({ tag }) => tag === lastTag);
		if (last < 0) throw new Error(`Falta ${lastTag} en el journal`);
		journal.entries = journal.entries.slice(0, last + 1);
		await writeFile(journalPath, JSON.stringify(journal));
		await migrate(drizzle(db), { migrationsFolder: folder });
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
}

// Issue #420, ADR-0049 (adenda 2026-11-16): sello «Validado».
describe("migración 0037_resource_validation_seal", () => {
	const OLD_SCHEMA = `CREATE TABLE "user" (id TEXT PRIMARY KEY);
		CREATE TABLE "resources" (id TEXT PRIMARY KEY, title TEXT NOT NULL)`;

	test("va detrás de las anteriores con el when reservado", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ tag: string; when: number }> };
		const entry = journal.entries.find(
			(item) => item.tag === "0037_resource_validation_seal",
		);
		const previous = journal.entries.filter(
			(item) => item.tag < "0037_resource_validation_seal",
		);
		expect(entry?.when).toBe(1794600000000);
		expect(entry?.when ?? 0).toBeGreaterThan(
			Math.max(...previous.map((item) => item.when)),
		);
	});

	test("Drizzle aplica el sello, la visibilidad y las visitas a una base que ya tiene la 0036 (#587, #613, #574)", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ tag: string; when: number }> };
		const previous = journal.entries.find(
			(entry) => entry.tag === "0036_collection_legacy_imported_metadata",
		);
		if (!previous) throw new Error("Falta la 0036 en el journal");
		const db = new PGlite();
		try {
			await db.exec(OLD_SCHEMA);
			await db.exec(`
				INSERT INTO resources VALUES ('r1', 'Existente');
				CREATE TABLE collections (id TEXT PRIMARY KEY, view_count INTEGER NOT NULL DEFAULT 0);
				INSERT INTO collections (id, view_count) VALUES ('existente', 7);
				CREATE SCHEMA drizzle;
				CREATE TABLE drizzle.__drizzle_migrations (
					id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint
				);
			`);
			await db.query(
				"INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)",
				[previous.tag, previous.when],
			);

			await migrateThrough(db, "0039_collection_legacy_view_count");

			expect(
				(
					await db.query(
						"SELECT id, validated_at, validation_source, content_changed_at FROM resources",
					)
				).rows,
			).toEqual([
				{
					id: "r1",
					validated_at: null,
					validation_source: null,
					content_changed_at: null,
				},
			]);
			expect(
				(
					await db.query(
						"SELECT id, visibility, view_count, legacy_view_count FROM collections",
					)
				).rows,
			).toEqual([
				{
					id: "existente",
					visibility: "public",
					view_count: 7,
					legacy_view_count: null,
				},
			]);
		} finally {
			await db.close();
		}
	});

	test("es idempotente, solo admite los orígenes conocidos y suelta al validador borrado", async () => {
		const migration = (
			await readFile(
				path.join(migrationsDir, "0037_resource_validation_seal.sql"),
				"utf8",
			)
		).replaceAll("--> statement-breakpoint", "");
		const db = new PGlite();
		try {
			await db.exec(OLD_SCHEMA);
			await db.exec(migration);
			await db.exec(migration);
			await db.exec(`INSERT INTO "user" (id) VALUES ('curator-1')`);
			await db.exec(
				`INSERT INTO resources (id, title, validated_at, validated_by, validation_source)
				 VALUES ('r1', 'Uno', NOW(), 'curator-1', 'review'),
				        ('r2', 'Dos', NOW(), NULL, 'legacy'),
				        ('r3', 'Tres', NULL, NULL, NULL)`,
			);
			await expect(
				db.exec(
					`INSERT INTO resources (id, title, validated_at, validation_source)
					 VALUES ('r4', 'Cuatro', NOW(), 'manual')`,
				),
			).rejects.toThrow();
			await db.exec(`DELETE FROM "user" WHERE id = 'curator-1'`);
			const rows = await db.query<{ validated_by: string | null }>(
				"SELECT validated_by FROM resources WHERE id = 'r1'",
			);
			expect(rows.rows[0]?.validated_by).toBeNull();
		} finally {
			await db.close();
		}
	});

	test("createTables y la 0037 dejan una sola clave ajena en validated_by", async () => {
		const { createTables } = await import("./setup.ts");
		const migration = (
			await readFile(
				path.join(migrationsDir, "0037_resource_validation_seal.sql"),
				"utf8",
			)
		).replaceAll("--> statement-breakpoint", "");
		const db = new PGlite();
		try {
			await createTables(db);
			await db.exec(migration);
			const fks = await db.query<{ conname: string }>(
				`SELECT c.conname FROM pg_constraint c
				 JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
				 WHERE c.conrelid = 'resources'::regclass AND c.contype = 'f'
				   AND a.attname = 'validated_by'`,
			);
			expect(fks.rows.map((row) => row.conname)).toEqual([
				"resources_validated_by_user_id_fk",
			]);
		} finally {
			await db.close();
		}
	});

	test("el esquema de arranque (setup.ts) crea las mismas columnas", () => {
		for (const column of [
			"validated_at",
			"validated_by",
			"validation_source",
			"content_changed_at",
		]) {
			expect(
				SCHEMA_STATEMENTS.some((statement) => statement.includes(column)),
			).toBe(true);
		}
	});
});

// #613: visibilidad de las colecciones. Lo que ya existía pasa a pública una
// sola vez; lo nuevo nace privado.
describe("migración 0038_collection_visibility (#613)", () => {
	const TAG = "0038_collection_visibility";

	async function readMigration() {
		return readFile(path.join(migrationsDir, `${TAG}.sql`), "utf8");
	}

	test("va en el journal justo después de la 0037, con su when reservado", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const entry = journal.entries.find((e) => e.tag === TAG);
		const previous = journal.entries.find(
			(e) => e.tag === "0037_resource_validation_seal",
		);
		expect(entry?.idx).toBe((previous?.idx ?? -1) + 1);
		expect(entry?.when).toBe(1794700000000);
		expect(entry?.when ?? 0).toBeGreaterThan(previous?.when ?? Infinity);
	});

	test("coincide con setup.ts", async () => {
		const { COLLECTION_VISIBILITY_SCHEMA } = await import("./setup.ts");
		expect(
			(await readMigration())
				.split("--> statement-breakpoint")
				.map((statement) => statement.trim().replace(/;$/, "")),
		).toEqual(COLLECTION_VISIBILITY_SCHEMA);
	});

	test("pasa a pública lo que existe una sola vez, lo nuevo nace privado y el CHECK rechaza otros valores", async () => {
		const migration = await readMigration();
		const db = new PGlite();
		try {
			await db.exec(`
				CREATE TABLE collections (id TEXT PRIMARY KEY, editorial_status VARCHAR(50) NOT NULL DEFAULT 'draft');
				INSERT INTO collections (id, editorial_status) VALUES ('publicada', 'published'), ('borrador', 'draft');
			`);
			await db.exec(migration);
			expect(
				(await db.query("SELECT id, visibility FROM collections ORDER BY id"))
					.rows,
			).toEqual([
				{ id: "borrador", visibility: "public" },
				{ id: "publicada", visibility: "public" },
			]);

			await db.exec("INSERT INTO collections (id) VALUES ('nueva')");
			await db.exec(
				"UPDATE collections SET visibility = 'private' WHERE id = 'borrador'",
			);
			// Idempotente: la segunda pasada no vuelve a rellenar.
			await db.exec(migration);
			expect(
				(await db.query("SELECT id, visibility FROM collections ORDER BY id"))
					.rows,
			).toEqual([
				{ id: "borrador", visibility: "private" },
				{ id: "nueva", visibility: "private" },
				{ id: "publicada", visibility: "public" },
			]);

			await expect(
				db.exec(
					"UPDATE collections SET visibility = 'secreta' WHERE id = 'nueva'",
				),
			).rejects.toThrow();
		} finally {
			await db.close();
		}
	});

	test("createTables crea la columna privada por defecto, también en una base ya existente", async () => {
		const { createTables } = await import("./setup.ts");
		const db = new PGlite();
		try {
			await createTables(db);
			const { rows } = await db.query<{ column_default: string }>(
				`SELECT column_default FROM information_schema.columns
					WHERE table_name = 'collections' AND column_name = 'visibility'`,
			);
			expect(rows[0]?.column_default).toContain("private");
			await createTables(db);
		} finally {
			await db.close();
		}
	});

	test("el migrador de drizzle la aplica sobre una base que ya tiene la 0037", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ tag: string; when: number }> };
		const at = journal.entries.findIndex(
			(e) => e.tag === "0037_resource_validation_seal",
		);
		const db = new PGlite();
		try {
			await db.exec(`
				CREATE TABLE resources (id TEXT PRIMARY KEY);
				CREATE TABLE "user" (id TEXT PRIMARY KEY);
				CREATE TABLE collections (id TEXT PRIMARY KEY, editorial_status VARCHAR(50) NOT NULL DEFAULT 'draft');
				INSERT INTO collections (id, editorial_status) VALUES ('importada', 'published');
				CREATE SCHEMA drizzle;
				CREATE TABLE drizzle.__drizzle_migrations (
					id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint
				);
			`);
			for (const entry of journal.entries.slice(0, at + 1)) {
				await db.query(
					"INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)",
					[entry.tag, entry.when],
				);
			}
			await migrateThrough(db, TAG);
			expect(
				(await db.query("SELECT id, visibility FROM collections")).rows,
			).toEqual([{ id: "importada", visibility: "public" }]);
		} finally {
			await db.close();
		}
	});
});

describe("0040_communities (#493, ADR-0050)", () => {
	async function readCommunitiesMigration() {
		return readFile(path.join(migrationsDir, "0040_communities.sql"), "utf8");
	}

	test("Drizzle aplica la 0040 después de la 0039 y conserva las colecciones", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const previous = journal.entries.find(
			({ tag }) => tag === "0039_collection_legacy_view_count",
		);
		if (!previous) throw new Error("Falta la 0039 en el journal");
		const entry = journal.entries[journal.entries.indexOf(previous) + 1];
		expect(entry?.tag).toBe("0040_communities");
		expect(entry?.idx).toBe(previous.idx + 1);
		expect(entry?.when ?? 0).toBeGreaterThan(previous.when);
		const db = new PGlite();
		try {
			await db.exec(`
				CREATE TABLE "user" (id TEXT PRIMARY KEY, last_login_at TIMESTAMP, created_at TIMESTAMP, deleted_at TIMESTAMP);
				CREATE TABLE resources (id TEXT PRIMARY KEY, created_at TIMESTAMP, license TEXT);
			CREATE TABLE resource_view_counts (
				resource_id TEXT PRIMARY KEY,
				view_count INTEGER NOT NULL DEFAULT 0,
				legacy_view_count INTEGER,
				updated_at TIMESTAMP NOT NULL DEFAULT NOW()
			);
				CREATE TABLE tags (id TEXT PRIMARY KEY);
				CREATE TABLE knowledge_areas (id TEXT PRIMARY KEY);
				CREATE TABLE collections (id TEXT PRIMARY KEY, visibility TEXT, view_count INTEGER, legacy_view_count INTEGER);
				INSERT INTO collections VALUES ('existente', 'private', 7, 2186);
				CREATE SCHEMA drizzle;
				CREATE TABLE drizzle.__drizzle_migrations (
					id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint
				);
			`);
			await db.query(
				"INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)",
				[previous.tag, previous.when],
			);

			await migrateThrough(db, "0040_communities");

			expect((await db.query("SELECT id FROM communities")).rows).toEqual([]);
			expect(
				(await db.query("SELECT id FROM community_invitations")).rows,
			).toEqual([]);
			expect((await db.query("SELECT * FROM collections")).rows).toEqual([
				{
					id: "existente",
					visibility: "private",
					view_count: 7,
					legacy_view_count: 2186,
				},
			]);
		} finally {
			await db.close();
		}
	});

	test("contiene las mismas sentencias que COMMUNITIES_SCHEMA de setup.ts", async () => {
		const migration = await readCommunitiesMigration();
		const { COMMUNITIES_SCHEMA } = await import("./setup.ts");
		const statements = migration
			.split("\n")
			.filter((line) => !line.startsWith("-- "))
			.join("\n")
			.split("--> statement-breakpoint")
			.map((statement) => statement.trim().replace(/;$/, ""));
		expect(statements).toEqual(COMMUNITIES_SCHEMA);
		expect(SCHEMA_STATEMENTS).toEqual(
			expect.arrayContaining(COMMUNITIES_SCHEMA),
		);
	});

	test("se puede aplicar dos veces y protege modalidad, estado e invitaciones cerradas", async () => {
		const migration = await readCommunitiesMigration();
		const db = new PGlite();
		try {
			await db.exec(`
				CREATE TABLE "user" (id TEXT PRIMARY KEY, last_login_at TIMESTAMP, created_at TIMESTAMP, deleted_at TIMESTAMP);
				CREATE TABLE resources (id TEXT PRIMARY KEY, created_at TIMESTAMP, license TEXT);
			CREATE TABLE resource_view_counts (
				resource_id TEXT PRIMARY KEY,
				view_count INTEGER NOT NULL DEFAULT 0,
				legacy_view_count INTEGER,
				updated_at TIMESTAMP NOT NULL DEFAULT NOW()
			);
				CREATE TABLE tags (id TEXT PRIMARY KEY);
				CREATE TABLE knowledge_areas (id TEXT PRIMARY KEY);
				INSERT INTO "user" (id) VALUES ('u1');
			`);
			await db.exec(migration);
			await db.exec(migration);
			await db.exec(
				"INSERT INTO communities (id, slug, title, description) VALUES ('c1', 'c1', 'T', 'D')",
			);
			const [row] = (
				await db.query<{ visibility: string; status: string }>(
					"SELECT visibility, status FROM communities",
				)
			).rows;
			expect(row).toEqual({ visibility: "public", status: "pending" });
			for (const invalid of [
				"UPDATE communities SET visibility = 'secreta'",
				"UPDATE communities SET status = 'archived'",
				"INSERT INTO community_members (community_id, user_id, role) VALUES ('c1', 'u1', 'owner')",
				// Una invitación cerrada no conserva el correo ni el token (R-3).
				"INSERT INTO community_invitations (id, community_id, email, token_hash, status, expires_at) VALUES ('i1', 'c1', 'a@b.c', 'h', 'accepted', NOW())",
				"INSERT INTO community_invitations (id, community_id, email, token_hash, role, expires_at) VALUES ('i2', 'c1', 'a@b.c', 'h', 'admin', NOW())",
			]) {
				await expect(db.exec(invalid)).rejects.toThrow();
			}
			await db.exec(
				"INSERT INTO community_invitations (id, community_id, status, expires_at) VALUES ('i3', 'c1', 'expired', NOW())",
			);
		} finally {
			await db.close();
		}
	});
});

// #717: informes de administración, última visita, agregación diaria y
// registro de bajas (ADR-0051). La migración 0043 está reservada a esta tarea.
describe("migración 0043_admin_reports_activity (#717)", () => {
	test("va detrás de 0040 en el journal", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const communities = journal.entries.find(
			(entry) => entry.tag === "0040_communities",
		);
		const reports = journal.entries.find(
			(entry) => entry.tag === "0043_admin_reports_activity",
		);
		expect(reports).toBeDefined();
		// Puede no ser el siguiente índice si otra migración en paralelo entra
		// antes: lo que importa es que vaya después y con una fecha posterior.
		expect(reports?.idx ?? -1).toBeGreaterThan(communities?.idx ?? -1);
		expect(reports?.when ?? 0).toBeGreaterThan(communities?.when ?? 0);
	});

	test("coincide con setup.ts, se aplica dos veces y crea tablas, columna y restricciones", async () => {
		const migration = await readFile(
			path.join(migrationsDir, "0043_admin_reports_activity.sql"),
			"utf8",
		);
		const { ADMIN_REPORTS_ACTIVITY_SCHEMA, SCHEMA_STATEMENTS } =
			await import("./setup.ts");
		const statements = migration
			.replace(/^--[^\n]*\n/, "")
			.split("--> statement-breakpoint")
			.map((statement) => statement.trim().replace(/;$/, ""));
		expect(statements).toEqual([...ADMIN_REPORTS_ACTIVITY_SCHEMA]);
		for (const statement of ADMIN_REPORTS_ACTIVITY_SCHEMA) {
			expect(SCHEMA_STATEMENTS).toContain(statement);
		}

		const db = new PGlite();
		try {
			await db.exec(
				`CREATE TABLE "user" (id TEXT PRIMARY KEY, last_login_at TIMESTAMP, created_at TIMESTAMP, deleted_at TIMESTAMP);
				CREATE TABLE resources (id TEXT PRIMARY KEY, created_at TIMESTAMP, license TEXT);
				CREATE TABLE resource_view_counts (
					resource_id TEXT PRIMARY KEY REFERENCES resources(id) ON DELETE CASCADE,
					view_count INTEGER NOT NULL DEFAULT 0,
					legacy_view_count INTEGER,
					updated_at TIMESTAMP NOT NULL DEFAULT NOW()
				);`,
			);
			const sql = migration.replaceAll("--> statement-breakpoint", "");
			await db.exec(sql);
			await db.exec(sql);

			const column = await db.query<{ column_name: string }>(
				`SELECT column_name FROM information_schema.columns
				WHERE table_name = 'resource_view_counts' AND column_name = 'last_viewed_at'`,
			);
			expect(column.rows.map((row) => row.column_name)).toEqual([
				"last_viewed_at",
			]);
			const tables = await db.query<{ table_name: string }>(
				`SELECT table_name FROM information_schema.tables
				WHERE table_name IN ('account_removals', 'resource_view_daily')
				ORDER BY table_name`,
			);
			expect(tables.rows.map((row) => row.table_name)).toEqual([
				"account_removals",
				"resource_view_daily",
			]);
			await expect(
				db.exec(
					"INSERT INTO account_removals (id, user_id, origin, purge_after) VALUES ('x', 'u', 'inventado', NOW())",
				),
			).rejects.toThrow();
			await db.exec(
				"INSERT INTO account_removals (id, user_id, origin, purge_after) VALUES ('x', 'u', 'admin', NOW())",
			);
		} finally {
			await db.close();
		}
	});
});

describe("0041_community_legacy_relations (#495, ADR-0050)", () => {
	async function readLegacyRelationsMigration() {
		return readFile(
			path.join(migrationsDir, "0041_community_legacy_relations.sql"),
			"utf8",
		);
	}

	test("contiene las mismas sentencias que COMMUNITY_LEGACY_SCHEMA de setup.ts", async () => {
		const migration = await readLegacyRelationsMigration();
		const { COMMUNITY_LEGACY_SCHEMA } = await import("./setup.ts");
		const statements = migration
			.split("\n")
			.filter((line) => !line.startsWith("-- "))
			.join("\n")
			.split("--> statement-breakpoint")
			.map((statement) => statement.trim().replace(/;$/, ""));
		expect(statements).toEqual(COMMUNITY_LEGACY_SCHEMA);
		expect(SCHEMA_STATEMENTS).toEqual(
			expect.arrayContaining(COMMUNITY_LEGACY_SCHEMA),
		);
	});

	test("se puede aplicar dos veces, una sola relación por clave y una sola resolución vigente", async () => {
		const communities = await readFile(
			path.join(migrationsDir, "0040_communities.sql"),
			"utf8",
		);
		const migration = await readLegacyRelationsMigration();
		const db = new PGlite();
		try {
			await db.exec(`
				CREATE TABLE "user" (id TEXT PRIMARY KEY);
				CREATE TABLE resources (id TEXT PRIMARY KEY);
				CREATE TABLE tags (id TEXT PRIMARY KEY);
				CREATE TABLE knowledge_areas (id TEXT PRIMARY KEY);
				INSERT INTO "user" VALUES ('a'), ('admin');
			`);
			await db.exec(communities);
			await db.exec(migration);
			await db.exec(migration);
			await db.exec(`
				INSERT INTO communities (id, slug, title, description) VALUES ('c1', 'c1', 'T', 'D');
				INSERT INTO community_legacy_relations (id, community_id, kind, legacy_id, status, reason)
					VALUES ('r1', 'c1', 'admin', 'legacy-procomun:user:1', 'pending', 'identity_conflict');
				INSERT INTO community_legacy_resolutions (id, community_id, kind, legacy_id, user_id, resolved_by)
					VALUES ('s1', 'c1', 'admin', 'legacy-procomun:user:1', 'a', 'admin');
			`);
			for (const invalid of [
				"INSERT INTO community_legacy_relations (id, community_id, kind, legacy_id, status) VALUES ('r2', 'c1', 'admin', 'legacy-procomun:user:1', 'pending')",
				"INSERT INTO community_legacy_relations (id, community_id, kind, legacy_id, status) VALUES ('r3', 'c1', 'owner', 'x', 'pending')",
				"INSERT INTO community_legacy_relations (id, community_id, kind, legacy_id, status) VALUES ('r4', 'c1', 'ode', '1', 'done')",
				"INSERT INTO community_legacy_resolutions (id, community_id, kind, legacy_id, user_id) VALUES ('s2', 'c1', 'admin', 'legacy-procomun:user:1', 'a')",
				"INSERT INTO community_legacy_resolutions (id, community_id, kind, legacy_id, user_id) VALUES ('s3', 'c1', 'ode', '1', 'a')",
				// La nota nunca guarda un correo (R-7).
				"INSERT INTO community_legacy_resolutions (id, community_id, kind, legacy_id, user_id, note) VALUES ('s4', 'c1', 'member', 'legacy-procomun:user:2', 'a', 'era x@ejemplo.es')",
			]) {
				await expect(db.exec(invalid)).rejects.toThrow();
			}
			// Revocada la vigente, se puede registrar otra.
			await db.exec(`
				UPDATE community_legacy_resolutions SET revoked_at = NOW() WHERE id = 's1';
				INSERT INTO community_legacy_resolutions (id, community_id, kind, legacy_id, user_id)
					VALUES ('s5', 'c1', 'admin', 'legacy-procomun:user:1', 'a');
			`);
			// Borrar la cuenta confirmada borra sus resoluciones: no valen para
			// otra cuenta que reciba después el mismo ID.
			await db.exec(`DELETE FROM "user" WHERE id = 'a'`);
			const { rows } = await db.query<{ count: number }>(
				"SELECT count(*)::int AS count FROM community_legacy_resolutions",
			);
			expect(rows[0]?.count).toBe(0);
		} finally {
			await db.close();
		}
	});

	test("toda tabla y columna que deja la cadena de migraciones existe en el arranque (#751)", async () => {
		// La línea base del migrador asume que SCHEMA_STATEMENTS refleja todas
		// las migraciones del journal. Si una migración añade una tabla o una
		// columna que el arranque no tiene, una instalación nueva se la saltaría
		// en silencio.
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ tag: string }> };
		const added = new Set<string>();
		for (const entry of journal.entries) {
			const sql = await readFile(
				path.join(migrationsDir, `${entry.tag}.sql`),
				"utf8",
			);
			for (const match of sql.matchAll(
				/CREATE TABLE (?:IF NOT EXISTS )?"([^"]+)"/g,
			)) {
				added.add(`tabla ${match[1]}`);
			}
			for (const match of sql.matchAll(
				/ALTER TABLE "([^"]+)" ADD (?:COLUMN )?(?:IF NOT EXISTS )?"([^"]+)"/g,
			)) {
				added.add(`columna ${match[1]}.${match[2]}`);
			}
			for (const match of sql.matchAll(
				/ALTER TABLE "([^"]+)" DROP COLUMN (?:IF EXISTS )?"([^"]+)"/g,
			)) {
				added.delete(`columna ${match[1]}.${match[2]}`);
			}
			for (const match of sql.matchAll(
				/DROP TABLE (?:IF EXISTS )?"([^"]+)"/g,
			)) {
				added.delete(`tabla ${match[1]}`);
			}
		}

		const db = new PGlite();
		try {
			for (const statement of SCHEMA_STATEMENTS) await db.exec(statement);
			const missing: string[] = [];
			for (const item of added) {
				const [kind, name] = item.split(" ") as [string, string];
				if (kind === "tabla") {
					const { rows } = await db.query<{ t: string | null }>(
						`SELECT to_regclass('public."${name}"')::text AS t`,
					);
					if (!rows[0]?.t) missing.push(item);
				} else {
					const [table, column] = name.split(".");
					const { rows } = await db.query<{ n: number }>(
						`SELECT count(*)::int AS n FROM information_schema.columns
						 WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`,
						[table, column],
					);
					if (!rows[0]?.n) missing.push(item);
				}
			}
			expect(missing).toEqual([]);
		} finally {
			await db.close();
		}
	}, 120_000);
});

describe("orden de las migraciones 0041 y 0042", () => {
	test("Drizzle añade las relaciones de comunidades y las revisiones de áreas después de la 0040", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const previous = journal.entries.find(
			({ tag }) => tag === "0040_communities",
		);
		if (!previous) throw new Error("Falta la migración 0040 en el journal");
		const next = journal.entries.slice(
			journal.entries.indexOf(previous) + 1,
			journal.entries.indexOf(previous) + 3,
		);
		expect(next.map(({ idx, tag }) => ({ idx, tag }))).toEqual([
			{ idx: previous.idx + 1, tag: "0041_community_legacy_relations" },
			{ idx: previous.idx + 2, tag: "0042_legacy_area_reviews" },
		]);

		const db = new PGlite();
		try {
			await db.exec(`
				CREATE TABLE "user" (id TEXT PRIMARY KEY);
				CREATE TABLE resources (id TEXT PRIMARY KEY);
				CREATE TABLE tags (id TEXT PRIMARY KEY);
				CREATE TABLE knowledge_areas (id TEXT PRIMARY KEY);
				CREATE SCHEMA drizzle;
				CREATE TABLE drizzle.__drizzle_migrations (
					id SERIAL PRIMARY KEY, hash TEXT NOT NULL, created_at BIGINT
				);
			`);
			await db.exec(
				await readFile(path.join(migrationsDir, `${previous.tag}.sql`), "utf8"),
			);
			await db.query(
				"INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)",
				[previous.tag, previous.when],
			);

			await migrateThrough(db, "0042_legacy_area_reviews");
			const applied = await db.query<{ timestamp: string }>(
				"SELECT created_at::text AS timestamp FROM drizzle.__drizzle_migrations ORDER BY id",
			);
			expect(applied.rows.map(({ timestamp }) => timestamp)).toEqual(
				[previous, ...next].map(({ when }) => String(when)),
			);
			expect(
				(await db.query("SELECT id FROM community_legacy_relations")).rows,
			).toEqual([]);
			expect(
				(await db.query("SELECT resource_id FROM legacy_area_reviews")).rows,
			).toEqual([]);
		} finally {
			await db.close();
		}
	});
});

// Issue #496, ADR-0049 (adenda 2026-12-14): historial editorial y hilo privado.
describe("0045_editorial_review (#496)", () => {
	async function readEditorialMigration() {
		return readFile(
			path.join(migrationsDir, "0045_editorial_review.sql"),
			"utf8",
		);
	}

	test("contiene las mismas sentencias que EDITORIAL_REVIEW_SCHEMA de setup.ts", async () => {
		const migration = await readEditorialMigration();
		const { EDITORIAL_REVIEW_SCHEMA } = await import("./setup.ts");
		const statements = migration
			.replace(/^(--[^\n]*\n)+/, "")
			.split("--> statement-breakpoint")
			.map((statement) => statement.trim().replace(/;$/, ""));
		expect(statements).toEqual(EDITORIAL_REVIEW_SCHEMA);
		expect(SCHEMA_STATEMENTS).toEqual(
			expect.arrayContaining(EDITORIAL_REVIEW_SCHEMA),
		);
	});

	test("se aplica dos veces, acota el texto y cae con el recurso", async () => {
		const migration = await readEditorialMigration();
		const db = new PGlite();
		try {
			await db.exec(`
				CREATE TABLE "user" (id TEXT PRIMARY KEY);
				CREATE TABLE resources (id TEXT PRIMARY KEY);
				INSERT INTO "user" VALUES ('u1');
				INSERT INTO resources VALUES ('r1');
			`);
			await db.exec(migration);
			await db.exec(migration);
			await db.exec(`
				INSERT INTO resource_editorial_events (id, resource_id, action, from_status, to_status, actor_id, reason)
					VALUES ('e1', 'r1', 'request_changes', 'review', 'changes_requested', 'u1', 'Falta la licencia');
				INSERT INTO resource_review_comments (id, resource_id, author_id, aspect, body, status_at_time)
					VALUES ('c1', 'r1', 'u1', 'license', 'Revisa las imágenes', 'changes_requested');
			`);
			for (const invalid of [
				// El comentario no puede quedar vacío ni pasar de 5000 caracteres.
				"INSERT INTO resource_review_comments (id, resource_id, body) VALUES ('c2', 'r1', '')",
				`INSERT INTO resource_review_comments (id, resource_id, body) VALUES ('c3', 'r1', '${"x".repeat(5001)}')`,
				// Solo los aspectos conocidos.
				"INSERT INTO resource_review_comments (id, resource_id, aspect, body) VALUES ('c4', 'r1', 'inventado', 'Hola')",
				// Un motivo de más de 5000 caracteres no cabe.
				`INSERT INTO resource_editorial_events (id, resource_id, action, from_status, to_status, reason)
					VALUES ('e2', 'r1', 'reject', 'review', 'rejected', '${"x".repeat(5001)}')`,
			]) {
				await expect(db.exec(invalid)).rejects.toThrow();
			}
			// Al borrar al usuario, el historial se queda sin actor.
			await db.exec(`DELETE FROM "user" WHERE id = 'u1'`);
			expect(
				(await db.query("SELECT actor_id FROM resource_editorial_events")).rows,
			).toEqual([{ actor_id: null }]);
			// Al borrar el recurso, se va todo.
			await db.exec(`DELETE FROM resources WHERE id = 'r1'`);
			expect(
				(await db.query("SELECT * FROM resource_editorial_events")).rows,
			).toEqual([]);
			expect(
				(await db.query("SELECT * FROM resource_review_comments")).rows,
			).toEqual([]);
		} finally {
			await db.close();
		}
	});

	test("va en el journal detrás de la 0040 con un when mayor", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const entry = journal.entries.find(
			(item) => item.tag === "0045_editorial_review",
		);
		const previous = journal.entries.find(
			(item) => item.tag === "0040_communities",
		);
		// Puede no ser el siguiente índice si otra migración en paralelo entra
		// antes: lo que importa es que vaya después y con una fecha posterior.
		expect(entry?.idx ?? -1).toBeGreaterThan(previous?.idx ?? -1);
		expect(entry?.when ?? 0).toBeGreaterThan(previous?.when ?? Infinity);
	});
});

// #570: el idioma preferido de los correos se guarda en la cuenta. Las cuentas
// que ya existen (importadas del Procomún antiguo) empiezan en español.
describe("migración del idioma de la cuenta (#570)", () => {
	test("registra la 0044 y añade language con español por defecto", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const reports = journal.entries.find(
			(entry) => entry.tag === "0043_admin_reports_activity",
		);
		const language = journal.entries.find(
			(entry) => entry.tag === "0044_user_language",
		);
		expect(reports).toBeDefined();
		expect(language?.idx).toBeGreaterThan(reports?.idx ?? -1);
		expect(language?.when).toBeGreaterThan(reports?.when ?? 0);

		const migration = (
			await readFile(path.join(migrationsDir, "0044_user_language.sql"), "utf8")
		).replaceAll("--> statement-breakpoint", "");
		const db = new PGlite();
		try {
			await db.exec('CREATE TABLE "user" (id TEXT PRIMARY KEY)');
			await db.exec(`INSERT INTO "user" (id) VALUES ('importada')`);
			await db.exec(migration);
			await db.exec(migration); // idempotente

			const { rows } = await db.query<{ language: string }>(
				`SELECT language FROM "user" WHERE id = 'importada'`,
			);
			expect(rows[0]?.language).toBe("es");
			// Solo los idiomas de la interfaz: un valor inventado no entra.
			await expect(
				db.exec(`UPDATE "user" SET language = 'fr' WHERE id = 'importada'`),
			).rejects.toThrow();
			await db.exec(`UPDATE "user" SET language = 'eu' WHERE id = 'importada'`);
		} finally {
			await db.close();
		}
	});
});

// #719: la ficha de usuario pagina su actividad por cuenta y fecha. El índice
// existía solo en setup.ts (PGlite), así que en PostgreSQL real la consulta no
// lo usaba.
describe("migración del índice de actividad por usuario (#719)", () => {
	const INDEX = "idx_activity_events_user_created";

	test("registra la migración 0049 y crea el índice de forma idempotente", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ tag: string }> };
		expect(journal.entries.map((entry) => entry.tag)).toContain(
			"0049_activity_events_user_index",
		);

		const migration = (
			await readFile(
				path.join(migrationsDir, "0049_activity_events_user_index.sql"),
				"utf8",
			)
		).replaceAll("--> statement-breakpoint", "");
		const db = new PGlite();
		try {
			await db.exec(
				`CREATE TABLE "activity_events" (
					id TEXT PRIMARY KEY,
					user_id TEXT NOT NULL,
					created_at TIMESTAMP NOT NULL DEFAULT NOW()
				)`,
			);
			await db.exec(migration);
			await db.exec(migration);
			const { rows } = await db.query<{ indexname: string }>(
				"SELECT indexname FROM pg_indexes WHERE indexname = $1",
				[INDEX],
			);
			expect(rows).toHaveLength(1);
		} finally {
			await db.close();
		}
	});
});

// #793: the #594 catalogue types reach the resource-type taxonomy used by the
// catalogue filter. Only the taxonomy changes, never a resource's type.
describe("migración del catálogo de tipos de recurso (#793)", () => {
	test("registra la 0050, añade los tipos y renombra «Evaluacion» sin pisar ediciones", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ tag: string }> };
		expect(journal.entries.map((entry) => entry.tag)).toContain(
			"0050_resource_type_catalogue",
		);

		const migration = (
			await readFile(
				path.join(migrationsDir, "0050_resource_type_catalogue.sql"),
				"utf8",
			)
		).replaceAll("--> statement-breakpoint", "");
		const db = new PGlite();
		try {
			await db.exec(
				`CREATE TABLE "taxonomies" (id TEXT PRIMARY KEY, slug VARCHAR(255) NOT NULL UNIQUE, name TEXT NOT NULL, type VARCHAR(100) NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT NOW(), updated_at TIMESTAMP NOT NULL DEFAULT NOW());
				CREATE TABLE "resources" (id TEXT PRIMARY KEY, resource_type VARCHAR(100) NOT NULL);
				INSERT INTO taxonomies (id, slug, name, type) VALUES
					('rt-evaluacion', 'evaluacion', 'Evaluacion', 'resource-type'),
					('rt-guia-docente', 'guia-docente', 'Guía (editada)', 'resource-type');
				INSERT INTO resources VALUES ('r1', 'documento'), ('r2', 'actividad-interactiva');`,
			);
			await db.exec(migration);
			await db.exec(migration);
			const { rows } = await db.query<{ slug: string; name: string }>(
				`SELECT slug, name FROM taxonomies WHERE type = 'resource-type' ORDER BY slug`,
			);
			expect(rows).toEqual([
				{ slug: "actividad-didactica", name: "Actividad didáctica" },
				{ slug: "evaluacion", name: "Recurso de evaluación" },
				{ slug: "guia-docente", name: "Guía (editada)" },
				{ slug: "material-de-consulta", name: "Material de consulta" },
				{ slug: "propuesta-didactica", name: "Propuesta didáctica" },
				{ slug: "situacion-de-aprendizaje", name: "Situación de aprendizaje" },
			]);
			const types = await db.query<{ resource_type: string }>(
				"SELECT resource_type FROM resources ORDER BY id",
			);
			expect(types.rows.map((row) => row.resource_type)).toEqual([
				"documento",
				"actividad-interactiva",
			]);
		} finally {
			await db.close();
		}
	});
});

// #807: the questions that used to be in the code are the initial content.
// They are inserted in the same block that creates the table, so the existence
// of the table is what marks them as already seeded.
describe("migración 0051_faq_entries (#807)", () => {
	const TAG = "0051_faq_entries";
	const readMigration = () =>
		readFile(path.join(migrationsDir, `${TAG}.sql`), "utf8");
	const questions = async (db: PGlite) =>
		(
			await db.query<{ question: string }>(
				"SELECT question FROM faq_entries ORDER BY position",
			)
		).rows.map((row) => row.question);
	const INITIAL = [
		"¿Necesito cuenta para descargar materiales?",
		"¿Qué hago si no encuentro resultados?",
		"¿Quién publica definitivamente un recurso?",
	];

	test("está en el journal y coincide con setup.ts", async () => {
		const journal = JSON.parse(
			await readFile(path.join(migrationsDir, "meta/_journal.json"), "utf8"),
		) as { entries: Array<{ tag: string }> };
		expect(journal.entries.map((entry) => entry.tag)).toContain(TAG);

		const { FAQ_ENTRIES_SCHEMA } = await import("./setup.ts");
		const statement = (await readMigration()).replace(/^--.*\n/gm, "").trim();
		expect(statement).toBe(`${FAQ_ENTRIES_SCHEMA};`);
	});

	for (const [name, apply] of [
		["la migración", async (db: PGlite) => db.exec(await readMigration())],
		[
			"el arranque de PGlite",
			async (db: PGlite) => {
				const { createTables } = await import("./setup.ts");
				await createTables(db);
			},
		],
	] as const) {
		test(`${name} siembra una vez y no pisa ediciones ni recupera borradas`, async () => {
			const db = new PGlite();
			try {
				await apply(db);
				expect(await questions(db)).toEqual(INITIAL);

				await db.exec(`DELETE FROM faq_entries WHERE position = 2;
					UPDATE faq_entries SET question = 'Editada', published = false, position = 9 WHERE position = 1;`);
				await apply(db);
				expect(await questions(db)).toEqual([INITIAL[2] as string, "Editada"]);

				await db.exec("DELETE FROM faq_entries");
				await apply(db);
				expect(await questions(db)).toEqual([]);
			} finally {
				await db.close();
			}
		});
	}

	test("una base PGlite anterior recibe las preguntas al arrancar", async () => {
		const { createTables } = await import("./setup.ts");
		const db = new PGlite();
		try {
			await createTables(db);
			await db.exec("DROP TABLE faq_entries");
			await createTables(db);
			expect(await questions(db)).toEqual(INITIAL);
		} finally {
			await db.close();
		}
	});
});
