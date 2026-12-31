import { KNOWLEDGE_AREA_SEED_SQL } from "./knowledge-areas.ts";

/**
 * Crea todas las tablas del esquema en una instancia PGlite.
 * Reutilizable por: API (dev local), CLI (seed), preview (navegador).
 */

/**
 * Contador de visitas (ADR-0044). La migración 0013_resource_views contiene
 * estas mismas sentencias; un test comprueba que coinciden.
 */
export const RESOURCE_VIEWS_SCHEMA = [
	`CREATE TABLE IF NOT EXISTS "resource_view_counts" (
		resource_id TEXT PRIMARY KEY REFERENCES resources(id) ON DELETE CASCADE,
		view_count INTEGER NOT NULL DEFAULT 0,
		legacy_view_count INTEGER,
		updated_at TIMESTAMP NOT NULL DEFAULT NOW()
	)`,
	`CREATE TABLE IF NOT EXISTS "resource_view_sessions" (
		resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
		session_hash VARCHAR(64) NOT NULL,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		CONSTRAINT resource_view_sessions_resource_session UNIQUE (resource_id, session_hash)
	)`,
	`CREATE INDEX IF NOT EXISTS resource_view_sessions_created_at_idx ON resource_view_sessions (created_at)`,
];

/**
 * DDL de la migración 0043_admin_reports_activity (#717): índices para los
 * informes, última visita válida, agregación diaria y registro de bajas.
 * El registro de bajas no tiene clave ajena al usuario: debe sobrevivir a su
 * purga. `purge_after` lo borra el mantenimiento (#664).
 */
export const ADMIN_REPORTS_ACTIVITY_SCHEMA = [
	`CREATE INDEX IF NOT EXISTS idx_user_last_login_at ON "user"(last_login_at)`,
	`CREATE INDEX IF NOT EXISTS idx_user_created_at ON "user"(created_at)`,
	`CREATE INDEX IF NOT EXISTS idx_user_deleted_at ON "user"(deleted_at) WHERE deleted_at IS NOT NULL`,
	`CREATE INDEX IF NOT EXISTS idx_resources_created_at ON resources(created_at)`,
	`CREATE INDEX IF NOT EXISTS idx_resources_license ON resources(license)`,
	`ALTER TABLE "resource_view_counts" ADD COLUMN IF NOT EXISTS last_viewed_at TIMESTAMP`,
	`CREATE TABLE IF NOT EXISTS "resource_view_daily" (
	resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
	day DATE NOT NULL,
	view_count INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (resource_id, day)
)`,
	`CREATE INDEX IF NOT EXISTS resource_view_daily_day_idx ON resource_view_daily(day)`,
	`CREATE TABLE IF NOT EXISTS "account_removals" (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL,
	requested_at TIMESTAMP NOT NULL DEFAULT NOW(),
	purged_at TIMESTAMP,
	origin VARCHAR(20) NOT NULL,
	case_reference TEXT,
	resources_choice VARCHAR(20),
	attribution_withdrawal_requested BOOLEAN NOT NULL DEFAULT false,
	purge_after TIMESTAMP NOT NULL,
	CONSTRAINT account_removals_origin_check CHECK (origin IN ('self', 'admin', 'sede', 'maintenance')),
	CONSTRAINT account_removals_resources_choice_check CHECK (resources_choice IS NULL OR resources_choice IN ('keep', 'delete'))
)`,
	`CREATE INDEX IF NOT EXISTS account_removals_requested_at_idx ON account_removals(requested_at)`,
	`CREATE INDEX IF NOT EXISTS account_removals_purge_after_idx ON account_removals(purge_after)`,
];

/**
 * DDL de la migración 0046_maintenance_policy (#664): marcas de retirada y
 * aviso en los recursos, ejecuciones del mantenimiento y avisos de baja de
 * cuenta. `published_at` nulo distingue un borrador que nunca se publicó.
 */
export const MAINTENANCE_POLICY_SCHEMA = [
	`ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS published_at TIMESTAMP`,
	`ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS auto_withdrawn_at TIMESTAMP`,
	`ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS auto_withdrawal_reason VARCHAR(30)`,
	`ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS auto_withdrawal_notified_at TIMESTAMP`,
	`UPDATE "resources" SET published_at = curated_at WHERE published_at IS NULL AND curated_at IS NOT NULL`,
	`CREATE INDEX IF NOT EXISTS resources_published_at_idx ON resources(published_at)`,
	`CREATE INDEX IF NOT EXISTS resources_auto_withdrawn_at_idx ON resources(auto_withdrawn_at)`,
	`CREATE TABLE IF NOT EXISTS "maintenance_runs" (
		id TEXT PRIMARY KEY,
		started_at TIMESTAMP NOT NULL DEFAULT NOW(),
		heartbeat_at TIMESTAMP,
		finished_at TIMESTAMP,
		dry_run BOOLEAN NOT NULL DEFAULT false,
		status VARCHAR(20) NOT NULL DEFAULT 'running',
		counts JSONB NOT NULL DEFAULT '{}'::jsonb,
		CONSTRAINT maintenance_runs_status_check CHECK (status IN ('running', 'completed', 'failed', 'abandoned'))
	)`,
	`CREATE UNIQUE INDEX IF NOT EXISTS maintenance_runs_single_running_idx ON maintenance_runs(status) WHERE status = 'running'`,
	`CREATE INDEX IF NOT EXISTS maintenance_runs_started_at_idx ON maintenance_runs(started_at)`,
	`CREATE TABLE IF NOT EXISTS "maintenance_account_notices" (
		user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
		notified_at TIMESTAMP NOT NULL,
		remove_after TIMESTAMP NOT NULL,
		completed_at TIMESTAMP
	)`,
	`CREATE INDEX IF NOT EXISTS maintenance_account_notices_remove_after_idx ON maintenance_account_notices(remove_after)`,
	`CREATE TABLE IF NOT EXISTS "maintenance_resource_purges" (
		id TEXT PRIMARY KEY,
		resource_id TEXT NOT NULL,
		reason VARCHAR(30) NOT NULL,
		requested_at TIMESTAMP NOT NULL DEFAULT NOW(),
		storage_refs JSONB NOT NULL DEFAULT '{}'::jsonb,
		attempts INTEGER NOT NULL DEFAULT 0,
		last_error TEXT,
		files_purged_at TIMESTAMP,
		completed_at TIMESTAMP,
		CONSTRAINT maintenance_resource_purges_reason_check CHECK (reason IN ('auto-withdrawn', 'never-published', 'account-removal'))
	)`,
	`CREATE INDEX IF NOT EXISTS maintenance_resource_purges_requested_at_idx ON maintenance_resource_purges(requested_at)`,
	`CREATE INDEX IF NOT EXISTS maintenance_resource_purges_pending_idx ON maintenance_resource_purges(completed_at) WHERE completed_at IS NULL`,
];

/** DDL de la migración 0032_collection_views (#608). */ export const COLLECTION_VIEWS_SCHEMA =
	[
		`ALTER TABLE "collections" ADD COLUMN IF NOT EXISTS view_count INTEGER NOT NULL DEFAULT 0`,
		`CREATE TABLE IF NOT EXISTS "collection_view_sessions" (
		collection_id TEXT NOT NULL REFERENCES "collections"(id) ON DELETE CASCADE,
		session_hash VARCHAR(64) NOT NULL,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		PRIMARY KEY (collection_id, session_hash)
	)`,
		`CREATE INDEX IF NOT EXISTS collection_view_sessions_collection_created_at_idx ON collection_view_sessions (collection_id, created_at)`,
	];

/** DDL de la migración 0034_collection_metadata (#611). */
export const COLLECTION_METADATA_SCHEMA = [
	`ALTER TABLE "collections" ADD COLUMN IF NOT EXISTS language VARCHAR(10)`,
	`ALTER TABLE "collections" ADD COLUMN IF NOT EXISTS educational_areas JSONB NOT NULL DEFAULT '[]'::jsonb`,
	`CREATE TABLE IF NOT EXISTS "collection_keywords" (
		collection_id TEXT NOT NULL REFERENCES "collections"(id) ON DELETE CASCADE,
		tag_id TEXT NOT NULL REFERENCES "tags"(id) ON DELETE CASCADE,
		PRIMARY KEY (collection_id, tag_id)
	)`,
	`CREATE TABLE IF NOT EXISTS "collection_knowledge_areas" (
		collection_id TEXT NOT NULL REFERENCES "collections"(id) ON DELETE CASCADE,
		area_id TEXT NOT NULL REFERENCES "knowledge_areas"(id) ON DELETE CASCADE,
		PRIMARY KEY (collection_id, area_id)
	)`,
];

/** DDL de la migración 0036_collection_legacy_imported_metadata (#615). */
export const COLLECTION_LEGACY_IMPORTED_METADATA_SCHEMA = [
	`ALTER TABLE "collections" ADD COLUMN IF NOT EXISTS legacy_imported_metadata JSONB`,
];

/**
 * DDL de la migración 0038_collection_visibility (#613). Lo que ya existía
 * pasa a `public` una sola vez: la columna se crea con ese valor por defecto
 * y en el mismo bloque pasa a `private`, que es como nace lo nuevo. Si la
 * columna ya existe no se toca nada.
 */
export const COLLECTION_VISIBILITY_SCHEMA = [
	`DO $$ BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM information_schema.columns
		WHERE table_schema = current_schema()
			AND table_name = 'collections' AND column_name = 'visibility'
	) THEN
		ALTER TABLE "collections" ADD COLUMN visibility VARCHAR(20) NOT NULL DEFAULT 'public';
		ALTER TABLE "collections" ALTER COLUMN visibility SET DEFAULT 'private';
		ALTER TABLE "collections" ADD CONSTRAINT collections_visibility_check CHECK (visibility IN ('private', 'public'));
	END IF;
END $$`,
];

/**
 * DDL de la migración 0039_collection_legacy_view_count (#574): visitas del
 * itinerario en el Procomún antiguo, aparte de las contadas en `view_count`.
 */
export const COLLECTION_LEGACY_VIEW_COUNT_SCHEMA = [
	`ALTER TABLE "collections" ADD COLUMN IF NOT EXISTS legacy_view_count INTEGER`,
];

/**
 * Flujo de revisión editorial (#496, ADR-0049 y adenda 2026-12-14). La
 * migración 0045_editorial_review contiene estas mismas sentencias; un test
 * comprueba que coinciden.
 */
export const EDITORIAL_REVIEW_SCHEMA = [
	`CREATE TABLE IF NOT EXISTS "resource_editorial_events" (
	id TEXT PRIMARY KEY,
	resource_id TEXT NOT NULL REFERENCES "resources"(id) ON DELETE CASCADE,
	action VARCHAR(40) NOT NULL,
	from_status VARCHAR(50) NOT NULL,
	to_status VARCHAR(50) NOT NULL,
	actor_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
	actor_role VARCHAR(20),
	reason TEXT,
	details JSONB,
	created_at TIMESTAMP NOT NULL DEFAULT NOW()
)`,
	`CREATE INDEX IF NOT EXISTS "resource_editorial_events_resource_created_idx" ON "resource_editorial_events" ("resource_id", "created_at")`,
	`CREATE TABLE IF NOT EXISTS "resource_review_comments" (
	id TEXT PRIMARY KEY,
	resource_id TEXT NOT NULL REFERENCES "resources"(id) ON DELETE CASCADE,
	author_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
	author_role VARCHAR(20),
	aspect VARCHAR(30),
	body TEXT NOT NULL,
	status_at_time VARCHAR(50),
	created_at TIMESTAMP NOT NULL DEFAULT NOW()
)`,
	`CREATE INDEX IF NOT EXISTS "resource_review_comments_resource_created_idx" ON "resource_review_comments" ("resource_id", "created_at")`,
	`DO $$ BEGIN
	ALTER TABLE "resource_editorial_events" ADD CONSTRAINT "resource_editorial_events_reason_length_check"
		CHECK ("reason" IS NULL OR char_length("reason") <= 5000);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$`,
	`DO $$ BEGIN
	ALTER TABLE "resource_review_comments" ADD CONSTRAINT "resource_review_comments_body_length_check"
		CHECK (char_length("body") BETWEEN 1 AND 5000);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$`,
	`DO $$ BEGIN
	ALTER TABLE "resource_review_comments" ADD CONSTRAINT "resource_review_comments_aspect_check"
		CHECK ("aspect" IS NULL OR "aspect" IN ('content', 'accessibility', 'license', 'metadata', 'sources', 'other'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$`,
];

/**
 * Relaciones del importador de comunidades y sus resoluciones manuales (#495,
 * `design.md` R-1, R-5 y R-7). La migración 0041_community_legacy_relations
 * contiene estas mismas sentencias; un test comprueba que coinciden. Ninguna
 * de las dos tablas guarda correos: la nota de una resolución lo impide con un
 * CHECK.
 */
export const COMMUNITY_LEGACY_SCHEMA = [
	`CREATE TABLE IF NOT EXISTS "community_legacy_resolutions" (
		id TEXT PRIMARY KEY,
		community_id TEXT NOT NULL REFERENCES "communities"(id) ON DELETE CASCADE,
		kind VARCHAR(20) NOT NULL,
		legacy_id TEXT NOT NULL,
		user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
		resolved_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
		resolved_at TIMESTAMP NOT NULL DEFAULT NOW(),
		note TEXT,
		revoked_at TIMESTAMP,
		revoked_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
		CONSTRAINT community_legacy_resolutions_kind_check CHECK (kind IN ('member', 'admin')),
		CONSTRAINT community_legacy_resolutions_note_check CHECK (note IS NULL OR (char_length(note) <= 500 AND note !~ '[^[:space:]@]+@[^[:space:]@]+'))
	)`,
	`CREATE UNIQUE INDEX IF NOT EXISTS community_legacy_resolutions_current_uidx ON community_legacy_resolutions (community_id, kind, legacy_id) WHERE revoked_at IS NULL`,
	`CREATE TABLE IF NOT EXISTS "community_legacy_relations" (
		id TEXT PRIMARY KEY,
		community_id TEXT NOT NULL REFERENCES "communities"(id) ON DELETE CASCADE,
		kind VARCHAR(20) NOT NULL,
		legacy_id TEXT NOT NULL,
		legacy_search_id TEXT,
		status VARCHAR(20) NOT NULL DEFAULT 'pending',
		reason VARCHAR(40),
		target_id TEXT,
		resolution_id TEXT REFERENCES "community_legacy_resolutions"(id) ON DELETE SET NULL,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
		applied_at TIMESTAMP,
		CONSTRAINT community_legacy_relations_key UNIQUE (community_id, kind, legacy_id),
		CONSTRAINT community_legacy_relations_kind_check CHECK (kind IN ('member', 'admin', 'ode', 'post')),
		CONSTRAINT community_legacy_relations_status_check CHECK (status IN ('pending', 'applied')),
		CONSTRAINT community_legacy_relations_reason_check CHECK ((status = 'pending') = (reason IS NOT NULL))
	)`,
	`CREATE INDEX IF NOT EXISTS community_legacy_relations_status_reason_idx ON community_legacy_relations (status, reason)`,
];

/**
 * Comunidades (#493, ADR-0050). La migración 0040_communities contiene estas
 * mismas sentencias; un test comprueba que coinciden.
 */
export const COMMUNITIES_SCHEMA = [
	`CREATE TABLE IF NOT EXISTS "communities" (
		id TEXT PRIMARY KEY,
		slug VARCHAR(512) NOT NULL UNIQUE,
		title TEXT NOT NULL,
		description TEXT NOT NULL,
		cover_image_url TEXT,
		educational_areas JSONB NOT NULL DEFAULT '[]'::jsonb,
		visibility VARCHAR(20) NOT NULL DEFAULT 'public',
		status VARCHAR(20) NOT NULL DEFAULT 'pending',
		created_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
		published_at TIMESTAMP,
		reviewed_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
		reviewed_at TIMESTAMP,
		rejection_reason TEXT,
		view_count INTEGER NOT NULL DEFAULT 0,
		import_source TEXT,
		external_id TEXT,
		legacy_search_id TEXT,
		legacy_urls TEXT[],
		CONSTRAINT communities_visibility_check CHECK (visibility IN ('public', 'private')),
		CONSTRAINT communities_status_check CHECK (status IN ('pending', 'rejected', 'draft', 'published'))
	)`,
	`CREATE UNIQUE INDEX IF NOT EXISTS communities_import_source_external_id_idx ON communities (import_source, external_id) WHERE external_id IS NOT NULL`,
	`CREATE INDEX IF NOT EXISTS communities_status_created_at_idx ON communities (status, created_at)`,
	`CREATE TABLE IF NOT EXISTS "community_members" (
		community_id TEXT NOT NULL REFERENCES "communities"(id) ON DELETE CASCADE,
		user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
		role VARCHAR(20) NOT NULL DEFAULT 'member',
		joined_at TIMESTAMP NOT NULL DEFAULT NOW(),
		added_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
		PRIMARY KEY (community_id, user_id),
		CONSTRAINT community_members_role_check CHECK (role IN ('admin', 'member'))
	)`,
	`CREATE INDEX IF NOT EXISTS community_members_user_idx ON community_members (user_id)`,
	`CREATE TABLE IF NOT EXISTS "community_join_requests" (
		id TEXT PRIMARY KEY,
		community_id TEXT NOT NULL REFERENCES "communities"(id) ON DELETE CASCADE,
		user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
		message TEXT,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		CONSTRAINT community_join_requests_community_user UNIQUE (community_id, user_id)
	)`,
	`CREATE TABLE IF NOT EXISTS "community_invitations" (
		id TEXT PRIMARY KEY,
		community_id TEXT NOT NULL REFERENCES "communities"(id) ON DELETE CASCADE,
		email TEXT,
		token_hash VARCHAR(64),
		role VARCHAR(20) NOT NULL DEFAULT 'member',
		status VARCHAR(20) NOT NULL DEFAULT 'pending',
		invited_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
		expires_at TIMESTAMP NOT NULL,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		decided_at TIMESTAMP,
		CONSTRAINT community_invitations_role_check CHECK (role = 'member'),
		CONSTRAINT community_invitations_status_check CHECK (status IN ('pending', 'accepted', 'declined', 'revoked', 'expired')),
		CONSTRAINT community_invitations_closed_without_email CHECK (status = 'pending' OR (email IS NULL AND token_hash IS NULL)),
		CONSTRAINT community_invitations_pending_with_email CHECK (status <> 'pending' OR (email IS NOT NULL AND token_hash IS NOT NULL))
	)`,
	`CREATE UNIQUE INDEX IF NOT EXISTS community_invitations_token_hash_uidx ON community_invitations (token_hash) WHERE token_hash IS NOT NULL`,
	`CREATE UNIQUE INDEX IF NOT EXISTS community_invitations_pending_email_uidx ON community_invitations (community_id, email) WHERE status = 'pending'`,
	`CREATE TABLE IF NOT EXISTS "community_resources" (
		community_id TEXT NOT NULL REFERENCES "communities"(id) ON DELETE CASCADE,
		resource_id TEXT NOT NULL REFERENCES "resources"(id) ON DELETE CASCADE,
		added_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
		added_at TIMESTAMP NOT NULL DEFAULT NOW(),
		PRIMARY KEY (community_id, resource_id)
	)`,
	`CREATE INDEX IF NOT EXISTS community_resources_resource_idx ON community_resources (resource_id)`,
	`CREATE TABLE IF NOT EXISTS "community_tags" (
		community_id TEXT NOT NULL REFERENCES "communities"(id) ON DELETE CASCADE,
		tag_id TEXT NOT NULL REFERENCES "tags"(id) ON DELETE CASCADE,
		PRIMARY KEY (community_id, tag_id)
	)`,
	`CREATE TABLE IF NOT EXISTS "community_knowledge_areas" (
		community_id TEXT NOT NULL REFERENCES "communities"(id) ON DELETE CASCADE,
		area_id TEXT NOT NULL REFERENCES "knowledge_areas"(id) ON DELETE CASCADE,
		PRIMARY KEY (community_id, area_id)
	)`,
	`CREATE TABLE IF NOT EXISTS "community_view_sessions" (
		community_id TEXT NOT NULL REFERENCES "communities"(id) ON DELETE CASCADE,
		session_hash VARCHAR(64) NOT NULL,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		PRIMARY KEY (community_id, session_hash)
	)`,
	`CREATE INDEX IF NOT EXISTS community_view_sessions_community_created_at_idx ON community_view_sessions (community_id, created_at)`,
];

/**
 * Cola de miniaturas generadas en el servidor (#470, ADR-0046). La migración
 * 0020_elpx_thumbnail_queue contiene estas mismas sentencias; un test
 * comprueba que coinciden.
 */
export const ELPX_THUMBNAIL_QUEUE_SCHEMA = [
	`ALTER TABLE "elpx_projects" ADD COLUMN IF NOT EXISTS "thumbnail_status" TEXT`,
	`ALTER TABLE "elpx_projects" ADD COLUMN IF NOT EXISTS "thumbnail_file" TEXT`,
	`ALTER TABLE "elpx_projects" ADD COLUMN IF NOT EXISTS "thumbnail_attempts" INTEGER NOT NULL DEFAULT 0`,
	`ALTER TABLE "elpx_projects" ADD COLUMN IF NOT EXISTS "thumbnail_error" TEXT`,
	`ALTER TABLE "elpx_projects" ADD COLUMN IF NOT EXISTS "thumbnail_updated_at" TIMESTAMPTZ`,
	`ALTER TABLE "elpx_projects" ADD COLUMN IF NOT EXISTS "thumbnail_next_attempt_at" TIMESTAMPTZ`,
	`DO $$ BEGIN
		ALTER TABLE "elpx_projects" ADD CONSTRAINT "elpx_projects_thumbnail_status_check"
			CHECK (thumbnail_status IS NULL OR thumbnail_status IN ('pending', 'processing', 'done', 'empty', 'failed', 'skipped'));
	EXCEPTION WHEN duplicate_object THEN NULL;
	END $$`,
	`CREATE INDEX IF NOT EXISTS "idx_elpx_projects_thumbnail_queue" ON "elpx_projects" ("thumbnail_next_attempt_at") WHERE thumbnail_status IN ('pending', 'processing')`,
] as const;

/**
 * Índices para buscar el dueño de una miniatura en cada petición (revisión de
 * #481, adenda 2026-11-03 de ADR-0046). Mismas sentencias que la migración
 * 0021_thumbnail_owner_indexes; un test comprueba que coinciden.
 */
export const THUMBNAIL_OWNER_INDEXES_SCHEMA = [
	`CREATE INDEX IF NOT EXISTS "idx_resources_thumbnail_url" ON "resources" ("thumbnail_url") WHERE thumbnail_url IS NOT NULL`,
	`CREATE INDEX IF NOT EXISTS "idx_elpx_projects_thumbnail_file" ON "elpx_projects" ("thumbnail_file") WHERE thumbnail_file IS NOT NULL`,
] as const;

/**
 * #533: el «Sobre mí» queda solo en `user_profile.about`, privado como el resto
 * del perfil (ADR-0037). Le pasa el `user.bio` escrito en la plataforma nueva
 * (prevalece sobre el importado) y borra esa columna. `about_edited_at` marca
 * lo escrito en la plataforma nueva: lo importado sin editar no lo ve la
 * administración (revisión de #586). La migración 0029_user_bio_to_profile
 * contiene esta misma sentencia.
 */
export const USER_BIO_TO_PROFILE = `DO $$ BEGIN
	ALTER TABLE "user_profile" ADD COLUMN IF NOT EXISTS about_edited_at TIMESTAMP;
	IF EXISTS (
		SELECT 1 FROM information_schema.columns
		WHERE table_schema = current_schema()
			AND table_name = 'user' AND column_name = 'bio'
	) THEN
		INSERT INTO "user_profile" (user_id, about, about_edited_at)
		SELECT id, bio, now() FROM "user" WHERE bio ~ '\\S'
		ON CONFLICT (user_id) DO UPDATE SET about = EXCLUDED.about,
			about_edited_at = EXCLUDED.about_edited_at, updated_at = now();
		ALTER TABLE "user" DROP COLUMN "bio";
	END IF;
END $$`;

/**
 * #570: idioma preferido de los correos, uno de es, en, ca, gl, eu. Las
 * cuentas que ya existen (importadas del Procomún antiguo) se quedan en
 * español. La migración 0044_user_language contiene estas mismas sentencias.
 */
export const USER_LANGUAGE_SCHEMA = [
	`ALTER TABLE "user" ADD COLUMN IF NOT EXISTS language VARCHAR(5) NOT NULL DEFAULT 'es'`,
	`DO $$ BEGIN
		ALTER TABLE "user" ADD CONSTRAINT user_language_check CHECK (language IN ('es', 'en', 'ca', 'gl', 'eu'));
	EXCEPTION WHEN duplicate_object THEN NULL;
	END $$`,
] as const;
/**
 * Catálogo inicial de palabras clave (issue #384, ADR-0042). Solo inserta si
 * aún no hay ningún término de catálogo: no reescribe etiquetas existentes ni
 * recupera términos o alias borrados después. Si el slug ya lo usa una
 * etiqueta libre, el término toma `<slug>-catalogo` y la etiqueta no cambia.
 * La migración 0011_keyword_catalog contiene este mismo bloque.
 */
export const KEYWORD_CATALOG_SEED = `DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM tags WHERE catalog) THEN
		INSERT INTO tags (id, slug, label, catalog)
		SELECT v.id,
			CASE WHEN EXISTS (SELECT 1 FROM tags t WHERE t.slug = v.id)
				THEN v.id || '-catalogo' ELSE v.id END,
			v.label, true
		FROM (VALUES
			('lengua-y-literatura', 'Lengua y literatura'),
			('lenguas-extranjeras', 'Lenguas extranjeras'),
			('lectura-y-escritura', 'Lectura y escritura'),
			('comunicacion-oral', 'Comunicación oral'),
			('alfabetizacion-mediatica', 'Alfabetización mediática'),
			('matematicas', 'Matemáticas'),
			('calculo-y-resolucion-de-problemas', 'Cálculo y resolución de problemas'),
			('geometria', 'Geometría'),
			('estadistica-y-probabilidad', 'Estadística y probabilidad'),
			('biologia', 'Biología'),
			('geologia', 'Geología'),
			('fisica', 'Física'),
			('quimica', 'Química'),
			('astronomia', 'Astronomía'),
			('medio-ambiente-y-sostenibilidad', 'Medio ambiente y sostenibilidad'),
			('historia', 'Historia'),
			('geografia', 'Geografía'),
			('arte-y-patrimonio', 'Arte y patrimonio'),
			('filosofia-y-etica', 'Filosofía y ética'),
			('economia-y-emprendimiento', 'Economía y emprendimiento'),
			('ciudadania-y-derechos-humanos', 'Ciudadanía y derechos humanos'),
			('musica', 'Música'),
			('artes-plasticas-y-visuales', 'Artes plásticas y visuales'),
			('artes-escenicas', 'Artes escénicas'),
			('tecnologia', 'Tecnología'),
			('informatica', 'Informática'),
			('programacion-y-pensamiento-computacional', 'Programación y pensamiento computacional'),
			('robotica', 'Robótica'),
			('inteligencia-artificial', 'Inteligencia artificial'),
			('seguridad-y-bienestar-digital', 'Seguridad y bienestar digital'),
			('educacion-fisica-y-deporte', 'Educación física y deporte'),
			('salud-y-habitos-saludables', 'Salud y hábitos saludables'),
			('educacion-emocional', 'Educación emocional'),
			('inclusion-y-atencion-a-la-diversidad', 'Inclusión y atención a la diversidad'),
			('accesibilidad-y-diseno-universal-para-el-aprendizaje', 'Accesibilidad y diseño universal para el aprendizaje'),
			('convivencia-y-prevencion-del-acoso', 'Convivencia y prevención del acoso'),
			('igualdad-y-coeducacion', 'Igualdad y coeducación'),
			('interculturalidad', 'Interculturalidad'),
			('aprendizaje-basado-en-proyectos', 'Aprendizaje basado en proyectos'),
			('aprendizaje-basado-en-problemas', 'Aprendizaje basado en problemas'),
			('aprendizaje-cooperativo', 'Aprendizaje cooperativo'),
			('gamificacion-y-aprendizaje-basado-en-juegos', 'Gamificación y aprendizaje basado en juegos'),
			('investigacion-y-experimentacion', 'Investigación y experimentación'),
			('evaluacion-y-autoevaluacion', 'Evaluación y autoevaluación'),
			('competencia-digital', 'Competencia digital'),
			('competencia-digital-docente', 'Competencia digital docente'),
			('orientacion-academica-y-profesional', 'Orientación académica y profesional'),
			('desarrollo-profesional-docente', 'Desarrollo profesional docente'),
			('industria-y-procesos-tecnicos', 'Industria y procesos técnicos'),
			('servicios-socioculturales-y-a-la-comunidad', 'Servicios socioculturales y a la comunidad')
		) AS v(id, label)
		ON CONFLICT (id) DO NOTHING;
		INSERT INTO tag_aliases (id, tag_id, alias, normalized)
		SELECT v.tag_id || ':' || v.normalized, v.tag_id, v.alias, v.normalized
		FROM (VALUES
			('lectura-y-escritura', 'conciencia fonológica', 'conciencia fonologica'),
			('lectura-y-escritura', 'lectoescritura infantil', 'lectoescritura infantil'),
			('calculo-y-resolucion-de-problemas', 'fracciones', 'fracciones'),
			('calculo-y-resolucion-de-problemas', 'potencias', 'potencias'),
			('calculo-y-resolucion-de-problemas', 'suma', 'suma'),
			('calculo-y-resolucion-de-problemas', 'sumar', 'sumar'),
			('calculo-y-resolucion-de-problemas', 'resta', 'resta'),
			('calculo-y-resolucion-de-problemas', 'números decimales', 'numeros decimales'),
			('geometria', 'ángulos', 'angulos'),
			('geometria', 'rectas', 'rectas'),
			('geometria', 'figuras planas', 'figuras planas'),
			('geometria', 'perímetros', 'perimetros'),
			('estadistica-y-probabilidad', 'Estadística', 'estadistica'),
			('biologia', 'célula', 'celula'),
			('biologia', 'genes', 'genes'),
			('biologia', 'gametos', 'gametos'),
			('biologia', 'leyes de Mendel', 'leyes de mendel'),
			('astronomia', 'sistema solar', 'sistema solar'),
			('astronomia', 'el sistema solar', 'el sistema solar'),
			('astronomia', 'planetas', 'planetas'),
			('astronomia', 'universo', 'universo'),
			('medio-ambiente-y-sostenibilidad', 'reciclaje', 'reciclaje'),
			('medio-ambiente-y-sostenibilidad', 'sostenibilidad ambiental', 'sostenibilidad ambiental'),
			('medio-ambiente-y-sostenibilidad', 'economía circular', 'economia circular'),
			('programacion-y-pensamiento-computacional', 'programación creativa', 'programacion creativa'),
			('programacion-y-pensamiento-computacional', 'pensamiento computacional', 'pensamiento computacional'),
			('inteligencia-artificial', 'IA', 'ia'),
			('salud-y-habitos-saludables', 'hábitos saludables', 'habitos saludables'),
			('salud-y-habitos-saludables', 'nutrición', 'nutricion'),
			('accesibilidad-y-diseno-universal-para-el-aprendizaje', 'DUA', 'dua'),
			('convivencia-y-prevencion-del-acoso', 'bullying', 'bullying'),
			('convivencia-y-prevencion-del-acoso', 'acoso escolar', 'acoso escolar'),
			('convivencia-y-prevencion-del-acoso', 'resolución de conflictos', 'resolucion de conflictos'),
			('aprendizaje-basado-en-proyectos', 'ABP', 'abp'),
			('aprendizaje-basado-en-problemas', 'ABP', 'abp'),
			('gamificacion-y-aprendizaje-basado-en-juegos', 'escape room', 'escape room'),
			('gamificacion-y-aprendizaje-basado-en-juegos', 'escaperoom', 'escaperoom'),
			('gamificacion-y-aprendizaje-basado-en-juegos', 'scape room', 'scape room'),
			('gamificacion-y-aprendizaje-basado-en-juegos', 'Breakout', 'breakout'),
			('gamificacion-y-aprendizaje-basado-en-juegos', 'BreakOut Digital', 'breakout digital'),
			('gamificacion-y-aprendizaje-basado-en-juegos', 'BreakOut Edu', 'breakout edu'),
			('gamificacion-y-aprendizaje-basado-en-juegos', 'juegos educativos', 'juegos educativos'),
			('evaluacion-y-autoevaluacion', 'autoevaluación', 'autoevaluacion'),
			('competencia-digital', 'Competenciadigital', 'competenciadigital')
		) AS v(tag_id, alias, normalized)
		ON CONFLICT DO NOTHING;
	END IF;
END $$`;

/**
 * FAQ entries of the help page (#807), same block as migration
 * 0051_faq_entries. The initial questions are inserted only when this block
 * creates the table, so later starts never bring back deleted questions nor
 * overwrite edited ones.
 */
export const FAQ_ENTRIES_SCHEMA = `DO $$ BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM information_schema.tables
		WHERE table_schema = current_schema() AND table_name = 'faq_entries'
	) THEN
		CREATE TABLE "faq_entries" (
			id TEXT PRIMARY KEY,
			question VARCHAR(200) NOT NULL,
			answer TEXT NOT NULL,
			position INTEGER NOT NULL,
			published BOOLEAN NOT NULL DEFAULT true,
			created_at TIMESTAMP NOT NULL DEFAULT NOW(),
			updated_at TIMESTAMP NOT NULL DEFAULT NOW()
		);
		INSERT INTO "faq_entries" (id, question, answer, position) VALUES
			('faq-cuenta', '¿Necesito cuenta para descargar materiales?', 'No. La consulta pública del catálogo está abierta; la cuenta se pide para publicar y gestionar espacios personales.', 1),
			('faq-sin-resultados', '¿Qué hago si no encuentro resultados?', 'Prueba con menos filtros, términos más generales o cambia la licencia y el idioma para ampliar el rango.', 2),
			('faq-quien-publica', '¿Quién publica definitivamente un recurso?', 'Un perfil curador o administrador debe validarlo cuando sale de revisión.', 3);
	END IF;
END $$`;

// Van en SCHEMA_STATEMENTS para que lleguen a cualquier instalación nueva, no
// solo a PGlite (#845).
const SEED_TAXONOMIES = `
INSERT INTO taxonomies (id, slug, name, type, created_at, updated_at) VALUES
  ('rt-documento', 'documento', 'Documento', 'resource-type', NOW(), NOW()),
  ('rt-presentacion', 'presentacion', 'Presentación', 'resource-type', NOW(), NOW()),
  ('rt-video', 'video', 'Vídeo', 'resource-type', NOW(), NOW()),
  ('rt-audio', 'audio', 'Audio', 'resource-type', NOW(), NOW()),
  ('rt-imagen', 'imagen', 'Imagen', 'resource-type', NOW(), NOW()),
  ('rt-actividad-interactiva', 'actividad-interactiva', 'Actividad interactiva', 'resource-type', NOW(), NOW()),
  ('rt-secuencia-didactica', 'secuencia-didactica', 'Secuencia didáctica', 'resource-type', NOW(), NOW()),
  ('rt-ejercicio', 'ejercicio', 'Ejercicio', 'resource-type', NOW(), NOW()),
  ('rt-evaluacion', 'evaluacion', 'Recurso de evaluación', 'resource-type', NOW(), NOW()),
  ('rt-proyecto', 'proyecto', 'Proyecto', 'resource-type', NOW(), NOW()),
  ('rt-articulo', 'articulo', 'Artículo', 'resource-type', NOW(), NOW()),
  ('rt-situacion-de-aprendizaje', 'situacion-de-aprendizaje', 'Situación de aprendizaje', 'resource-type', NOW(), NOW()),
  ('rt-propuesta-didactica', 'propuesta-didactica', 'Propuesta didáctica', 'resource-type', NOW(), NOW()),
  ('rt-actividad-didactica', 'actividad-didactica', 'Actividad didáctica', 'resource-type', NOW(), NOW()),
  ('rt-guia-docente', 'guia-docente', 'Guía docente', 'resource-type', NOW(), NOW()),
  ('rt-material-de-consulta', 'material-de-consulta', 'Material de consulta', 'resource-type', NOW(), NOW()),
  ('lang-es', 'es', 'Español', 'language', NOW(), NOW()),
  ('lang-en', 'en', 'Inglés', 'language', NOW(), NOW()),
  ('lang-ca', 'ca', 'Catalán', 'language', NOW(), NOW()),
  ('lang-eu', 'eu', 'Euskera', 'language', NOW(), NOW()),
  ('lang-gl', 'gl', 'Gallego', 'language', NOW(), NOW()),
  ('lang-fr', 'fr', 'Francés', 'language', NOW(), NOW()),
  ('lang-pt', 'pt', 'Portugués', 'language', NOW(), NOW()),
  ('lang-de', 'de', 'Alemán', 'language', NOW(), NOW()),
  ('lang-it', 'it', 'Italiano', 'language', NOW(), NOW()),
  ('lic-cc-by', 'cc-by', 'CC BY', 'license', NOW(), NOW()),
  ('lic-cc-by-sa', 'cc-by-sa', 'CC BY-SA', 'license', NOW(), NOW()),
  ('lic-cc-by-nc', 'cc-by-nc', 'CC BY-NC', 'license', NOW(), NOW()),
  ('lic-cc-by-nc-sa', 'cc-by-nc-sa', 'CC BY-NC-SA', 'license', NOW(), NOW()),
  ('lic-cc-by-nc-nd', 'cc-by-nc-nd', 'CC BY-NC-ND', 'license', NOW(), NOW()),
  ('lic-cc-by-nd', 'cc-by-nd', 'CC BY-ND', 'license', NOW(), NOW()),
  ('lic-cc0', 'cc0', 'CC0 (Dominio público)', 'license', NOW(), NOW())
ON CONFLICT DO NOTHING
`;

const SEED_SETTINGS = `
INSERT INTO platform_settings (key, value, updated_at) VALUES
  ('badge_novedad_days', '30', NOW()),
  ('badge_destacado_min_ratings', '3', NOW()),
  ('badge_destacado_min_avg', '4.0', NOW()),
  ('badge_destacado_min_favorites', '3', NOW())
ON CONFLICT (key) DO NOTHING
`;

export const SCHEMA_STATEMENTS = [
	// Extensions for Full Text Search (may not be available in PGlite)
	`DO $$ BEGIN
		CREATE EXTENSION IF NOT EXISTS unaccent;
	EXCEPTION WHEN OTHERS THEN
		RAISE NOTICE 'unaccent extension not available, skipping';
	END $$`,
	`CREATE TABLE IF NOT EXISTS "user" (
		id TEXT PRIMARY KEY,
		email VARCHAR(255) NOT NULL UNIQUE,
		email_verified BOOLEAN NOT NULL DEFAULT false,
		name TEXT,
		image TEXT,
		role VARCHAR(50) NOT NULL DEFAULT 'reader',
		language VARCHAR(5) NOT NULL DEFAULT 'es',
		is_active BOOLEAN NOT NULL DEFAULT true,
		banned BOOLEAN DEFAULT false,
		ban_reason TEXT,
		ban_expires TIMESTAMP,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
		last_login_at TIMESTAMP,
		deleted_at TIMESTAMP
	)`,
	`CREATE TABLE IF NOT EXISTS "session" (
		id TEXT PRIMARY KEY,
		user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
		expires_at TIMESTAMP NOT NULL,
		token TEXT NOT NULL UNIQUE,
		ip_address TEXT,
		user_agent TEXT,
		impersonated_by TEXT,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMP NOT NULL DEFAULT NOW()
	)`,
	`CREATE TABLE IF NOT EXISTS "account" (
		id TEXT PRIMARY KEY,
		user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
		account_id TEXT NOT NULL,
		provider_id TEXT NOT NULL,
		access_token TEXT,
		refresh_token TEXT,
		access_token_expires_at TIMESTAMP,
		refresh_token_expires_at TIMESTAMP,
		scope TEXT,
		id_token TEXT,
		password TEXT,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMP NOT NULL DEFAULT NOW()
	)`,
	`CREATE TABLE IF NOT EXISTS "verification" (
		id TEXT PRIMARY KEY,
		identifier TEXT NOT NULL,
		value TEXT NOT NULL,
		expires_at TIMESTAMP NOT NULL,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMP NOT NULL DEFAULT NOW()
	)`,
	`CREATE TABLE IF NOT EXISTS "resources" (
		id TEXT PRIMARY KEY,
		slug VARCHAR(512) NOT NULL UNIQUE,
		external_id TEXT,
		source_uri TEXT,
		title TEXT NOT NULL,
		description TEXT NOT NULL,
		language VARCHAR(10),
		license VARCHAR(50) NOT NULL,
		resource_type VARCHAR(100) NOT NULL,
		keywords TEXT,
		author TEXT,
		other_authors TEXT,
		publisher TEXT,
		thumbnail_url TEXT,
		duration INTEGER,
		accessibility_features TEXT,
		accessibility_hazards TEXT,
		access_mode TEXT,
		created_by TEXT REFERENCES "user"(id),
		editorial_status VARCHAR(50) NOT NULL DEFAULT 'draft',
		assigned_curator_id TEXT REFERENCES "user"(id),
		curated_at TIMESTAMP,
		featured_at TIMESTAMP,
		imported_at TIMESTAMP,
		import_source TEXT,
		deleted_at TIMESTAMP,
		extracted_text TEXT,
		search_vector TSVECTOR,
		extraction_status VARCHAR(20) NOT NULL DEFAULT 'pending',
		extracted_at TIMESTAMP,
		extraction_error TEXT,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMP NOT NULL DEFAULT NOW()
	)`,
	`CREATE TABLE IF NOT EXISTS "media_items" (
		id TEXT PRIMARY KEY,
		resource_id TEXT NOT NULL REFERENCES "resources"(id) ON DELETE CASCADE,
		type VARCHAR(50) NOT NULL,
		mime_type VARCHAR(255),
		url TEXT NOT NULL,
		file_size INTEGER,
		filename TEXT,
		is_primary BOOLEAN NOT NULL DEFAULT false
	)`,
	`CREATE TABLE IF NOT EXISTS "upload_sessions" (
		id TEXT PRIMARY KEY,
		resource_id TEXT NOT NULL REFERENCES "resources"(id) ON DELETE CASCADE,
		owner_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
		media_item_id TEXT REFERENCES "media_items"(id) ON DELETE SET NULL,
		status VARCHAR(50) NOT NULL DEFAULT 'created',
		original_filename TEXT NOT NULL,
		mime_type VARCHAR(255),
		storage_key TEXT NOT NULL,
		public_url TEXT,
		checksum_algorithm VARCHAR(32),
		final_checksum TEXT,
		error_code VARCHAR(100),
		error_message TEXT,
		declared_size BIGINT,
		received_bytes BIGINT NOT NULL DEFAULT 0,
		expires_at TIMESTAMP,
		completed_at TIMESTAMP,
		cancelled_at TIMESTAMP,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMP NOT NULL DEFAULT NOW()
	)`,
	`CREATE TABLE IF NOT EXISTS "elpx_projects" (
		id TEXT PRIMARY KEY,
		resource_id TEXT NOT NULL REFERENCES "resources"(id) ON DELETE CASCADE,
		hash VARCHAR(64) NOT NULL UNIQUE,
		extract_path TEXT NOT NULL,
		original_filename TEXT NOT NULL,
		upload_session_id TEXT,
		version INTEGER NOT NULL DEFAULT 3,
		has_preview BOOLEAN NOT NULL DEFAULT false,
		has_screenshot BOOLEAN NOT NULL DEFAULT false,
		elpx_metadata JSONB,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMP NOT NULL DEFAULT NOW()
	)`,
	`CREATE TABLE IF NOT EXISTS "resource_subjects" (
		resource_id TEXT NOT NULL REFERENCES "resources"(id) ON DELETE CASCADE,
		subject VARCHAR(255) NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS "resource_levels" (
		resource_id TEXT NOT NULL REFERENCES "resources"(id) ON DELETE CASCADE,
		level VARCHAR(100) NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS "resource_educational_areas" (
		resource_id TEXT NOT NULL REFERENCES "resources"(id) ON DELETE CASCADE,
		category_id VARCHAR(64) NOT NULL,
		option_id VARCHAR(64)
	)`,
	`CREATE UNIQUE INDEX IF NOT EXISTS resource_educational_areas_category_only_uidx ON resource_educational_areas (resource_id, category_id) WHERE option_id IS NULL`,
	`CREATE UNIQUE INDEX IF NOT EXISTS resource_educational_areas_option_uidx ON resource_educational_areas (resource_id, category_id, option_id) WHERE option_id IS NOT NULL`,
	`CREATE INDEX IF NOT EXISTS resource_educational_areas_lookup_idx ON resource_educational_areas (category_id, option_id)`,
	// Atomized tags (ADR-0034 / issue #76)
	`CREATE TABLE IF NOT EXISTS "tags" (
		id TEXT PRIMARY KEY,
		slug VARCHAR(255) NOT NULL UNIQUE,
		label TEXT NOT NULL,
		description TEXT,
		usage_count INTEGER NOT NULL DEFAULT 0,
		canonical_tag_id TEXT REFERENCES tags(id) ON DELETE SET NULL,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMP NOT NULL DEFAULT NOW()
	)`,
	`CREATE TABLE IF NOT EXISTS "resource_tags" (
		resource_id TEXT NOT NULL REFERENCES "resources"(id) ON DELETE CASCADE,
		tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		PRIMARY KEY (resource_id, tag_id)
	)`,
	// Catálogo controlado de palabras clave (ADR-0042 / issue #384)
	`ALTER TABLE "tags" ADD COLUMN IF NOT EXISTS catalog BOOLEAN NOT NULL DEFAULT false`,
	`ALTER TABLE "tags" ADD COLUMN IF NOT EXISTS created_by TEXT REFERENCES "user"(id) ON DELETE SET NULL`,
	`CREATE UNIQUE INDEX IF NOT EXISTS tags_catalog_label_unique ON tags (lower(translate(label, 'áéíóúÁÉÍÓÚäëïöüÄËÏÖÜñÑ', 'aeiouAEIOUaeiouAEIOUnN'))) WHERE catalog`,
	`CREATE TABLE IF NOT EXISTS "tag_aliases" (
		id TEXT PRIMARY KEY,
		tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
		alias TEXT NOT NULL,
		normalized TEXT NOT NULL,
		created_at TIMESTAMP NOT NULL DEFAULT NOW()
	)`,
	`CREATE UNIQUE INDEX IF NOT EXISTS tag_aliases_tag_normalized_unique ON tag_aliases (tag_id, normalized)`,
	KEYWORD_CATALOG_SEED,
	// Áreas de conocimiento y familias profesionales (ADR-0045 / issue #448).
	// La migración 0014_knowledge_areas contiene lo mismo.
	`ALTER TABLE "tags" ADD COLUMN IF NOT EXISTS retired_at TIMESTAMP`,
	`CREATE TABLE IF NOT EXISTS "knowledge_areas" (
		id TEXT PRIMARY KEY,
		label TEXT NOT NULL,
		description TEXT,
		block_id VARCHAR(64) NOT NULL,
		position INTEGER NOT NULL DEFAULT 0,
		active BOOLEAN NOT NULL DEFAULT true,
		created_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMP NOT NULL DEFAULT NOW()
	)`,
	`CREATE UNIQUE INDEX IF NOT EXISTS knowledge_areas_label_unique ON knowledge_areas (lower(translate(label, 'áéíóúÁÉÍÓÚäëïöüÄËÏÖÜñÑ', 'aeiouAEIOUaeiouAEIOUnN')))`,
	`CREATE INDEX IF NOT EXISTS knowledge_areas_block_idx ON knowledge_areas (block_id)`,
	`CREATE TABLE IF NOT EXISTS "resource_knowledge_areas" (
		resource_id TEXT NOT NULL REFERENCES "resources"(id) ON DELETE CASCADE,
		area_id TEXT NOT NULL REFERENCES knowledge_areas(id),
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		PRIMARY KEY (resource_id, area_id)
	)`,
	`CREATE INDEX IF NOT EXISTS resource_knowledge_areas_area_idx ON resource_knowledge_areas (area_id)`,
	`CREATE TABLE IF NOT EXISTS "resource_professional_families" (
		resource_id TEXT NOT NULL REFERENCES "resources"(id) ON DELETE CASCADE,
		family_id VARCHAR(64) NOT NULL,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		PRIMARY KEY (resource_id, family_id)
	)`,
	`CREATE INDEX IF NOT EXISTS resource_professional_families_family_idx ON resource_professional_families (family_id)`,
	`CREATE TABLE IF NOT EXISTS legacy_area_reviews (
 resource_id text PRIMARY KEY REFERENCES resources(id) ON DELETE CASCADE,
 source text[] NOT NULL,
 area_ids text[] NOT NULL,
 reason text,
 reviewer text REFERENCES "user"(id) ON DELETE SET NULL,
 reviewed_at timestamp
);`,
	KNOWLEDGE_AREA_SEED_SQL,
	`CREATE TABLE IF NOT EXISTS "collections" (
		id TEXT PRIMARY KEY,
		slug VARCHAR(512) NOT NULL UNIQUE,
		title TEXT NOT NULL,
		description TEXT NOT NULL,
		cover_image_url TEXT,
		is_ordered BOOLEAN NOT NULL DEFAULT false,
		editorial_status VARCHAR(50) NOT NULL DEFAULT 'draft',
		curator_id TEXT NOT NULL REFERENCES "user"(id),
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMP NOT NULL DEFAULT NOW()
	)`,
	// #432: colecciones importadas de los itinerarios del Procomún antiguo
	// (migración 0028_collections_legacy_import).
	`ALTER TABLE "collections" ADD COLUMN IF NOT EXISTS import_source TEXT`,
	`ALTER TABLE "collections" ADD COLUMN IF NOT EXISTS external_id TEXT`,
	`ALTER TABLE "collections" ADD COLUMN IF NOT EXISTS published_at TIMESTAMP`,
	`CREATE UNIQUE INDEX IF NOT EXISTS collections_import_source_external_id_idx ON "collections" (import_source, external_id) WHERE external_id IS NOT NULL`,
	...COLLECTION_VIEWS_SCHEMA,
	...COLLECTION_METADATA_SCHEMA,
	...COLLECTION_LEGACY_IMPORTED_METADATA_SCHEMA,
	...COLLECTION_VISIBILITY_SCHEMA,
	...COLLECTION_LEGACY_VIEW_COUNT_SCHEMA,
	...COMMUNITIES_SCHEMA,
	...COMMUNITY_LEGACY_SCHEMA,
	...EDITORIAL_REVIEW_SCHEMA,
	`CREATE TABLE IF NOT EXISTS "collection_resources" (
		collection_id TEXT NOT NULL REFERENCES "collections"(id) ON DELETE CASCADE,
		resource_id TEXT NOT NULL REFERENCES "resources"(id) ON DELETE CASCADE,
		position INTEGER NOT NULL DEFAULT 0
	)`,
	`CREATE TABLE IF NOT EXISTS "taxonomies" (
		id TEXT PRIMARY KEY,
		slug VARCHAR(255) NOT NULL UNIQUE,
		name TEXT NOT NULL,
		type VARCHAR(100) NOT NULL DEFAULT 'category',
		parent_id TEXT REFERENCES taxonomies(id) ON DELETE SET NULL,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMP NOT NULL DEFAULT NOW()
	)`,
	// Social tables
	`CREATE TABLE IF NOT EXISTS "ratings" (
		id TEXT PRIMARY KEY,
		resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
		user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
		score INTEGER NOT NULL,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
		UNIQUE(resource_id, user_id)
	)`,
	`CREATE TABLE IF NOT EXISTS "collection_ratings" (
		collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
		user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
		score INTEGER NOT NULL CONSTRAINT collection_ratings_score_check CHECK (score BETWEEN 1 AND 5),
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
		PRIMARY KEY (collection_id, user_id)
	)`,
	`CREATE TABLE IF NOT EXISTS "favorites" (
		id TEXT PRIMARY KEY,
		resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
		user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		UNIQUE(resource_id, user_id)
	)`,
	`CREATE TABLE IF NOT EXISTS "downloads" (
		id TEXT PRIMARY KEY,
		resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
		user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
		format VARCHAR(20) NOT NULL DEFAULT 'direct',
		created_at TIMESTAMP NOT NULL DEFAULT NOW()
	)`,
	...RESOURCE_VIEWS_SCHEMA,
	...ADMIN_REPORTS_ACTIVITY_SCHEMA,
	...MAINTENANCE_POLICY_SCHEMA,
	// Indexes
	`CREATE TABLE IF NOT EXISTS "activity_events" (
		id TEXT PRIMARY KEY,
		user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
		type VARCHAR(50) NOT NULL,
		resource_id TEXT REFERENCES resources(id) ON DELETE SET NULL,
		resource_title TEXT,
		resource_slug VARCHAR(512),
		description TEXT NOT NULL,
		metadata JSONB,
		created_at TIMESTAMP NOT NULL DEFAULT NOW()
	)`,
	`CREATE INDEX IF NOT EXISTS idx_ratings_resource_id ON ratings(resource_id)`,
	`CREATE INDEX IF NOT EXISTS idx_favorites_resource_id ON favorites(resource_id)`,
	`CREATE INDEX IF NOT EXISTS idx_favorites_user_id ON favorites(user_id)`,
	`CREATE INDEX IF NOT EXISTS idx_downloads_resource_id ON downloads(resource_id)`,
	`CREATE INDEX IF NOT EXISTS idx_activity_events_user_created ON activity_events(user_id, created_at DESC)`,
	`CREATE TABLE IF NOT EXISTS "api_access_logs" (
		id TEXT PRIMARY KEY,
		user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
		method VARCHAR(10) NOT NULL,
		path TEXT NOT NULL,
		status INTEGER NOT NULL,
		ip_address TEXT,
		user_agent TEXT,
		latency_ms INTEGER,
		created_at TIMESTAMP NOT NULL DEFAULT NOW()
	)`,
	`CREATE INDEX IF NOT EXISTS idx_resources_slug ON resources(slug)`,
	`CREATE INDEX IF NOT EXISTS idx_resources_status ON resources(editorial_status)`,
	`CREATE INDEX IF NOT EXISTS idx_resources_type ON resources(resource_type)`,
	`CREATE UNIQUE INDEX IF NOT EXISTS user_email_lower_unique ON "user" (lower(email))`,
	`CREATE UNIQUE INDEX IF NOT EXISTS resources_import_source_external_id_idx ON resources(import_source, external_id) WHERE external_id IS NOT NULL`,
	`CREATE INDEX IF NOT EXISTS idx_upload_sessions_resource_id ON upload_sessions(resource_id)`,
	`CREATE INDEX IF NOT EXISTS idx_upload_sessions_owner_id ON upload_sessions(owner_id)`,
	`CREATE INDEX IF NOT EXISTS idx_upload_sessions_status ON upload_sessions(status)`,
	`CREATE INDEX IF NOT EXISTS idx_elpx_projects_hash ON elpx_projects(hash)`,
	`CREATE INDEX IF NOT EXISTS idx_elpx_projects_resource_id ON elpx_projects(resource_id)`,
	`CREATE INDEX IF NOT EXISTS idx_taxonomies_type ON taxonomies(type)`,
	`CREATE INDEX IF NOT EXISTS tags_label_idx ON tags(label)`,
	`CREATE INDEX IF NOT EXISTS tags_usage_count_idx ON tags(usage_count)`,
	`CREATE INDEX IF NOT EXISTS tags_canonical_tag_id_idx ON tags(canonical_tag_id)`,
	`CREATE INDEX IF NOT EXISTS resource_tags_tag_id_idx ON resource_tags(tag_id)`,
	`CREATE TABLE IF NOT EXISTS "api_tokens" (
		id TEXT PRIMARY KEY,
		user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
		name VARCHAR(255) NOT NULL,
		token_hash VARCHAR(64) NOT NULL UNIQUE,
		token_prefix VARCHAR(8) NOT NULL,
		last_used_at TIMESTAMP,
		expires_at TIMESTAMP,
		revoked_at TIMESTAMP,
		request_count INTEGER NOT NULL DEFAULT 0,
		created_at TIMESTAMP NOT NULL DEFAULT NOW()
	)`,
	`CREATE INDEX IF NOT EXISTS idx_api_tokens_user_id ON api_tokens(user_id)`,
	`CREATE INDEX IF NOT EXISTS idx_api_tokens_hash ON api_tokens(token_hash)`,
	`DO $$ BEGIN
		CREATE INDEX idx_resources_search_vector ON resources USING GIN (search_vector);
	EXCEPTION WHEN OTHERS THEN NULL;
	END $$`,
	`DO $$ BEGIN
		ALTER TABLE "resources" ADD COLUMN created_by TEXT REFERENCES "user"(id);
	EXCEPTION WHEN duplicate_column THEN NULL;
	END $$`,
	`DO $$ BEGIN
		ALTER TABLE "user" ADD COLUMN deleted_at TIMESTAMP;
	EXCEPTION WHEN duplicate_column THEN NULL;
	END $$`,
	`DO $$ BEGIN
		ALTER TABLE "session" ADD COLUMN impersonated_by TEXT;
	EXCEPTION WHEN duplicate_column THEN NULL;
	END $$`,
	`DO $$ BEGIN
		ALTER TABLE "resources" ADD COLUMN extracted_text TEXT;
	EXCEPTION WHEN duplicate_column THEN NULL;
	END $$`,
	`DO $$ BEGIN
		ALTER TABLE "resources" ADD COLUMN search_vector TSVECTOR;
	EXCEPTION WHEN duplicate_column THEN NULL;
	END $$`,
	`DO $$ BEGIN
		ALTER TABLE "resources" ADD COLUMN extraction_status VARCHAR(20) NOT NULL DEFAULT 'pending';
	EXCEPTION WHEN duplicate_column THEN NULL;
	END $$`,
	`DO $$ BEGIN
		ALTER TABLE "resources" ADD COLUMN extracted_at TIMESTAMP;
	EXCEPTION WHEN duplicate_column THEN NULL;
	END $$`,
	`DO $$ BEGIN
		ALTER TABLE "resources" ADD COLUMN extraction_error TEXT;
	EXCEPTION WHEN duplicate_column THEN NULL;
	END $$`,
	`CREATE TABLE IF NOT EXISTS "platform_settings" (
		key VARCHAR(100) PRIMARY KEY,
		value TEXT NOT NULL,
		updated_at TIMESTAMP NOT NULL DEFAULT NOW()
	)`,
	`CREATE TABLE IF NOT EXISTS "reports" (
		id TEXT PRIMARY KEY,
		resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
		reporter_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
		reason VARCHAR(50) NOT NULL,
		description TEXT,
		status VARCHAR(20) NOT NULL DEFAULT 'pending',
		moderator_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
		resolution TEXT,
		action_taken VARCHAR(50),
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
		resolved_at TIMESTAMP
	)`,
	`CREATE INDEX IF NOT EXISTS idx_reports_resource_id ON reports(resource_id)`,
	`CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status)`,
	`CREATE INDEX IF NOT EXISTS idx_reports_reporter_id ON reports(reporter_id)`,
	// Denuncias de colecciones (issue #539, migración 0025): un recurso o una
	// colección, exactamente uno de los dos.
	`ALTER TABLE "reports" ALTER COLUMN resource_id DROP NOT NULL`,
	`ALTER TABLE "reports" ADD COLUMN IF NOT EXISTS collection_id TEXT REFERENCES "collections"(id) ON DELETE CASCADE`,
	`DO $$ BEGIN
		ALTER TABLE "reports" ADD CONSTRAINT reports_target_check
			CHECK ((resource_id IS NULL) <> (collection_id IS NULL));
	EXCEPTION WHEN duplicate_object THEN NULL;
	END $$`,
	`CREATE INDEX IF NOT EXISTS idx_reports_collection_id ON "reports"(collection_id)`,
	// Versionado de recursos (issue #31 / ADR-0039)
	// Un recurso puede tener varios proyectos elpx (historial): se elimina la
	// unicidad de resource_id en BDs creadas antes de este cambio.
	`ALTER TABLE "elpx_projects" DROP CONSTRAINT IF EXISTS "elpx_projects_resource_id_key"`,
	`ALTER TABLE "elpx_projects" DROP CONSTRAINT IF EXISTS "elpx_projects_resource_id_unique"`,
	`CREATE TABLE IF NOT EXISTS "resource_versions" (
		id TEXT PRIMARY KEY,
		resource_id TEXT NOT NULL REFERENCES "resources"(id) ON DELETE CASCADE,
		version_number INTEGER NOT NULL,
		elpx_project_id TEXT NOT NULL REFERENCES "elpx_projects"(id) ON DELETE RESTRICT,
		file_sha256 VARCHAR(64) NOT NULL,
		metadata_snapshot JSONB NOT NULL,
		created_by TEXT REFERENCES "user"(id),
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		UNIQUE(resource_id, version_number)
	)`,
	`CREATE INDEX IF NOT EXISTS idx_resource_versions_resource_id ON resource_versions(resource_id)`,
	`CREATE INDEX IF NOT EXISTS idx_resource_versions_elpx_project_id ON resource_versions(elpx_project_id)`,
	`DO $$ BEGIN
		ALTER TABLE "resources" ADD COLUMN current_version_id TEXT;
	EXCEPTION WHEN duplicate_column THEN NULL;
	END $$`,
	`DO $$ BEGIN
		ALTER TABLE "resources" ADD COLUMN thumbnail_url TEXT;
	EXCEPTION WHEN duplicate_column THEN NULL;
	END $$`,
	// #473: sin idioma en origen no se asume "es" (migración 0016).
	`ALTER TABLE "resources" ALTER COLUMN language DROP NOT NULL`,
	// Perfil migrado del Procomún anterior (issue #456, migración 0019)
	`CREATE TABLE IF NOT EXISTS "user_profile" (
		user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
		country_code VARCHAR(2),
		locality TEXT,
		educational_center TEXT,
		educational_center_url TEXT,
		about TEXT,
		about_edited_at TIMESTAMP,
		website TEXT,
		facebook TEXT,
		linkedin TEXT,
		twitter TEXT,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMP NOT NULL DEFAULT NOW()
	)`,
	// #533: bases PGlite creadas con user.bio (migración 0023).
	USER_BIO_TO_PROFILE,
	`DO $$ BEGIN
		ALTER TABLE "resources" ADD COLUMN other_authors TEXT;
	EXCEPTION WHEN duplicate_column THEN NULL;
	END $$`,
	`DO $$ BEGIN
		ALTER TABLE "elpx_projects" ADD COLUMN has_screenshot BOOLEAN NOT NULL DEFAULT false;
	EXCEPTION WHEN duplicate_column THEN NULL;
	END $$`,
	// Sello «Validado» (issue #420, ADR-0049, migración 0037). La clave ajena
	// lleva el mismo nombre que en la 0037 para no duplicarla.
	`ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS validated_at TIMESTAMP`,
	`ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS validated_by TEXT`,
	`DO $$ BEGIN
		ALTER TABLE "resources" ADD CONSTRAINT resources_validated_by_user_id_fk
			FOREIGN KEY (validated_by) REFERENCES "user"(id) ON DELETE SET NULL;
	EXCEPTION WHEN duplicate_object THEN NULL;
	END $$`,
	`ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS validation_source VARCHAR(20)`,
	`ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS content_changed_at TIMESTAMP`,
	`DO $$ BEGIN
		ALTER TABLE "resources" ADD CONSTRAINT resources_validation_source_check
			CHECK (validation_source IS NULL OR validation_source IN ('review', 'legacy'));
	EXCEPTION WHEN duplicate_object THEN NULL;
	END $$`,
	...ELPX_THUMBNAIL_QUEUE_SCHEMA,
	...THUMBNAIL_OWNER_INDEXES_SCHEMA,
	...USER_LANGUAGE_SCHEMA,
	`DO $$ BEGIN
		ALTER TABLE "resources" ADD CONSTRAINT resources_current_version_id_fk
			FOREIGN KEY (current_version_id) REFERENCES resource_versions(id) ON DELETE SET NULL;
	EXCEPTION WHEN duplicate_object THEN NULL;
	END $$`,
	FAQ_ENTRIES_SCHEMA,
	SEED_TAXONOMIES,
	SEED_SETTINGS,
] as const;

export async function createTables(executor: {
	exec: (sql: string) => Promise<unknown>;
}) {
	for (const statement of SCHEMA_STATEMENTS) {
		await executor.exec(statement);
	}
}
