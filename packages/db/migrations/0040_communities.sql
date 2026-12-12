-- Issue #493, ADR-0050: comunidades (F1, modelo de datos).
-- Modalidad (visibility) y estado (status) son independientes: una privada
-- puede estar publicada y una pública en borrador. Las solicitudes de ingreso
-- solo existen mientras están pendientes y las invitaciones cerradas no
-- guardan ni el correo ni el hash del token (design.md R-3).
CREATE TABLE IF NOT EXISTS "communities" (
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
	);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS communities_import_source_external_id_idx ON communities (import_source, external_id) WHERE external_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS communities_status_created_at_idx ON communities (status, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "community_members" (
		community_id TEXT NOT NULL REFERENCES "communities"(id) ON DELETE CASCADE,
		user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
		role VARCHAR(20) NOT NULL DEFAULT 'member',
		joined_at TIMESTAMP NOT NULL DEFAULT NOW(),
		added_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
		PRIMARY KEY (community_id, user_id),
		CONSTRAINT community_members_role_check CHECK (role IN ('admin', 'member'))
	);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS community_members_user_idx ON community_members (user_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "community_join_requests" (
		id TEXT PRIMARY KEY,
		community_id TEXT NOT NULL REFERENCES "communities"(id) ON DELETE CASCADE,
		user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
		message TEXT,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		CONSTRAINT community_join_requests_community_user UNIQUE (community_id, user_id)
	);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "community_invitations" (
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
	);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS community_invitations_token_hash_uidx ON community_invitations (token_hash) WHERE token_hash IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS community_invitations_pending_email_uidx ON community_invitations (community_id, email) WHERE status = 'pending';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "community_resources" (
		community_id TEXT NOT NULL REFERENCES "communities"(id) ON DELETE CASCADE,
		resource_id TEXT NOT NULL REFERENCES "resources"(id) ON DELETE CASCADE,
		added_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
		added_at TIMESTAMP NOT NULL DEFAULT NOW(),
		PRIMARY KEY (community_id, resource_id)
	);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS community_resources_resource_idx ON community_resources (resource_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "community_tags" (
		community_id TEXT NOT NULL REFERENCES "communities"(id) ON DELETE CASCADE,
		tag_id TEXT NOT NULL REFERENCES "tags"(id) ON DELETE CASCADE,
		PRIMARY KEY (community_id, tag_id)
	);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "community_knowledge_areas" (
		community_id TEXT NOT NULL REFERENCES "communities"(id) ON DELETE CASCADE,
		area_id TEXT NOT NULL REFERENCES "knowledge_areas"(id) ON DELETE CASCADE,
		PRIMARY KEY (community_id, area_id)
	);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "community_view_sessions" (
		community_id TEXT NOT NULL REFERENCES "communities"(id) ON DELETE CASCADE,
		session_hash VARCHAR(64) NOT NULL,
		created_at TIMESTAMP NOT NULL DEFAULT NOW(),
		PRIMARY KEY (community_id, session_hash)
	);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS community_view_sessions_community_created_at_idx ON community_view_sessions (community_id, created_at);
