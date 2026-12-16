-- Issue #570: idioma preferido de los correos en la cuenta.
-- Las cuentas existentes (importadas del Procomún antiguo) empiezan en español,
-- el idioma base de la plataforma. Solo se admiten los idiomas de la interfaz.
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS language VARCHAR(5) NOT NULL DEFAULT 'es';
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "user" ADD CONSTRAINT user_language_check CHECK (language IN ('es', 'en', 'ca', 'gl', 'eu'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
