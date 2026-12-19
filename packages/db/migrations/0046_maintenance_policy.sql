-- #664: política de mantenimiento de recursos y cuentas inactivas (ADR-0051, ADR-0044)
-- Marcas de mantenimiento en los recursos: última publicación (reinicia el plazo
-- de inactividad y distingue los que nunca se publicaron), retirada automática,
-- motivo y aviso enviado (notificaciones idempotentes).
ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS published_at TIMESTAMP;--> statement-breakpoint
ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS auto_withdrawn_at TIMESTAMP;--> statement-breakpoint
ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS auto_withdrawal_reason VARCHAR(30);--> statement-breakpoint
ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS auto_withdrawal_notified_at TIMESTAMP;--> statement-breakpoint
-- Lo ya publicado alguna vez conserva su fecha conocida; el resto se queda sin
-- fecha y cuenta desde la puesta en producción. La columna puede no existir en
-- una base antigua a la que se le aplica la migración por partes.
DO $$ BEGIN
	IF EXISTS (
		SELECT 1 FROM information_schema.columns
		WHERE table_schema = current_schema()
			AND table_name = 'resources' AND column_name = 'curated_at'
	) THEN
		UPDATE "resources" SET published_at = curated_at
		WHERE published_at IS NULL AND curated_at IS NOT NULL;
	END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS resources_published_at_idx ON resources(published_at);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS resources_auto_withdrawn_at_idx ON resources(auto_withdrawn_at);--> statement-breakpoint
-- Registro mínimo de ejecuciones (sin nombres ni correos, ADR-0051). El índice
-- único parcial impide dos pasadas a la vez.
CREATE TABLE IF NOT EXISTS "maintenance_runs" (
	id TEXT PRIMARY KEY,
	started_at TIMESTAMP NOT NULL DEFAULT NOW(),
	heartbeat_at TIMESTAMP,
	finished_at TIMESTAMP,
	dry_run BOOLEAN NOT NULL DEFAULT false,
	status VARCHAR(20) NOT NULL DEFAULT 'running',
	counts JSONB NOT NULL DEFAULT '{}'::jsonb,
	CONSTRAINT maintenance_runs_status_check CHECK (status IN ('running', 'completed', 'failed', 'abandoned'))
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS maintenance_runs_single_running_idx ON maintenance_runs(status) WHERE status = 'running';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS maintenance_runs_started_at_idx ON maintenance_runs(started_at);--> statement-breakpoint
-- Avisos de baja de cuenta: el plazo de 30 días se cuenta desde el aviso.
CREATE TABLE IF NOT EXISTS "maintenance_account_notices" (
	user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
	notified_at TIMESTAMP NOT NULL,
	remove_after TIMESTAMP NOT NULL,
	completed_at TIMESTAMP
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS maintenance_account_notices_remove_after_idx ON maintenance_account_notices(remove_after);
