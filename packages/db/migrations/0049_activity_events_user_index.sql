-- #719: la ficha de usuario y el informe de usuarios más activos filtran y
-- ordenan la actividad por cuenta y fecha. El índice ya existía en setup.ts
-- (PGlite); sin esta migración, PostgreSQL real no lo tenía.
CREATE INDEX IF NOT EXISTS idx_activity_events_user_created ON activity_events(user_id, created_at DESC);
