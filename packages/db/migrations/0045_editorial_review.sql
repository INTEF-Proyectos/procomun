-- Issue #496, ADR-0049 (adenda 2026-12-14): flujo de revisión editorial.
-- Historial append-only de decisiones y hilo privado entre el autor y el
-- equipo editorial. Ambos se sirven solo bajo /api/admin/.
CREATE TABLE IF NOT EXISTS "resource_editorial_events" (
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
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resource_editorial_events_resource_created_idx" ON "resource_editorial_events" ("resource_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "resource_review_comments" (
	id TEXT PRIMARY KEY,
	resource_id TEXT NOT NULL REFERENCES "resources"(id) ON DELETE CASCADE,
	author_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
	author_role VARCHAR(20),
	aspect VARCHAR(30),
	body TEXT NOT NULL,
	status_at_time VARCHAR(50),
	created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resource_review_comments_resource_created_idx" ON "resource_review_comments" ("resource_id", "created_at");
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "resource_editorial_events" ADD CONSTRAINT "resource_editorial_events_reason_length_check"
		CHECK ("reason" IS NULL OR char_length("reason") <= 5000);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "resource_review_comments" ADD CONSTRAINT "resource_review_comments_body_length_check"
		CHECK (char_length("body") BETWEEN 1 AND 5000);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "resource_review_comments" ADD CONSTRAINT "resource_review_comments_aspect_check"
		CHECK ("aspect" IS NULL OR "aspect" IN ('content', 'accessibility', 'license', 'metadata', 'sources', 'other'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
