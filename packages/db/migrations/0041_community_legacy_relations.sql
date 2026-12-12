-- Issue #495, ADR-0050: relaciones del importador de comunidades (F4).
-- community_legacy_relations registra cada relación del JSON (miembro,
-- administrador, ODE o artículo) como pendiente o aplicada, para no volver a
-- aplicar lo ya aplicado (design.md R-1). community_legacy_resolutions guarda
-- las resoluciones manuales de un identity_conflict (R-7). Ninguna guarda
-- correos.
CREATE TABLE IF NOT EXISTS "community_legacy_resolutions" (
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
	);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS community_legacy_resolutions_current_uidx ON community_legacy_resolutions (community_id, kind, legacy_id) WHERE revoked_at IS NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "community_legacy_relations" (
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
	);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS community_legacy_relations_status_reason_idx ON community_legacy_relations (status, reason);
