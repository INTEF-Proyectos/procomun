-- #807: FAQ entries of the help page. The table and its initial content are created in the same block: if the table already exists nothing is seeded, so deleted questions do not come back and edited ones are not overwritten.
DO $$ BEGIN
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
END $$;
