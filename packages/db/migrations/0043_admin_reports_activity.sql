-- #717: informes de administración, última visita, agregación diaria y registro de bajas (ADR-0051)
CREATE INDEX IF NOT EXISTS idx_user_last_login_at ON "user"(last_login_at);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_user_created_at ON "user"(created_at);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_user_deleted_at ON "user"(deleted_at) WHERE deleted_at IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_resources_created_at ON resources(created_at);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_resources_license ON resources(license);--> statement-breakpoint
ALTER TABLE "resource_view_counts" ADD COLUMN IF NOT EXISTS last_viewed_at TIMESTAMP;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "resource_view_daily" (
	resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
	day DATE NOT NULL,
	view_count INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (resource_id, day)
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS resource_view_daily_day_idx ON resource_view_daily(day);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "account_removals" (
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
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS account_removals_requested_at_idx ON account_removals(requested_at);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS account_removals_purge_after_idx ON account_removals(purge_after);
