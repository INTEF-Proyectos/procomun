-- #664: purga física de recursos eliminados por la política de mantenimiento.
-- Diario recuperable entre el borrado en base de datos y el de ficheros: cada
-- fila guarda las referencias de almacenamiento que hay que retirar después.
-- Al completarse queda solo el registro mínimo aprobado en #664 (identificador,
-- motivo y fecha), sin datos personales.
CREATE TABLE IF NOT EXISTS "maintenance_resource_purges" (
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
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS maintenance_resource_purges_requested_at_idx ON maintenance_resource_purges(requested_at);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS maintenance_resource_purges_pending_idx ON maintenance_resource_purges(completed_at) WHERE completed_at IS NULL;
