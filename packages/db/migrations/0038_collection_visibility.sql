DO $$ BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM information_schema.columns
		WHERE table_schema = current_schema()
			AND table_name = 'collections' AND column_name = 'visibility'
	) THEN
		ALTER TABLE "collections" ADD COLUMN visibility VARCHAR(20) NOT NULL DEFAULT 'public';
		ALTER TABLE "collections" ALTER COLUMN visibility SET DEFAULT 'private';
		ALTER TABLE "collections" ADD CONSTRAINT collections_visibility_check CHECK (visibility IN ('private', 'public'));
	END IF;
END $$;
