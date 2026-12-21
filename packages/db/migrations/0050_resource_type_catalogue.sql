-- #793: los tipos del catálogo de #594 que faltaban en la taxonomía resource-type (la que usa el filtro del catálogo). Solo cambia la taxonomía: ningún recurso cambia de tipo. Idempotente: no pisa filas existentes ni un nombre ya editado.
INSERT INTO "taxonomies" ("id", "slug", "name", "type", "created_at", "updated_at") VALUES
  ('rt-situacion-de-aprendizaje', 'situacion-de-aprendizaje', 'Situación de aprendizaje', 'resource-type', NOW(), NOW()),
  ('rt-propuesta-didactica', 'propuesta-didactica', 'Propuesta didáctica', 'resource-type', NOW(), NOW()),
  ('rt-actividad-didactica', 'actividad-didactica', 'Actividad didáctica', 'resource-type', NOW(), NOW()),
  ('rt-guia-docente', 'guia-docente', 'Guía docente', 'resource-type', NOW(), NOW()),
  ('rt-material-de-consulta', 'material-de-consulta', 'Material de consulta', 'resource-type', NOW(), NOW())
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE "taxonomies" SET "name" = 'Recurso de evaluación', "updated_at" = NOW()
WHERE "id" = 'rt-evaluacion' AND "name" = 'Evaluacion';
