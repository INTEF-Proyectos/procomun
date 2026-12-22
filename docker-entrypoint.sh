#!/bin/sh
set -e

# En producción no se cargan los datos de ejemplo: se aplican las migraciones
# pendientes y, si fallan, la API no arranca (#787).
if [ "${LOAD_SAMPLE_DATA:-true}" = "false" ]; then
	echo "==> Applying migrations..."
	(cd packages/db && bun run db:migrate)
else
	echo "==> Running seed..."
	bun run apps/cli/src/index.ts seed || echo "Seed failed or already applied, continuing..."
fi

# R-3: limpiar también invitaciones que nadie vuelve a consultar, al arrancar
# y cada 24 horas. La cadencia vive en el comando (--loop), compartida con el
# entorno de pruebas (reset-on-update.sh, #716).
bun run apps/cli/src/index.ts communities:expire-invitations --loop &

echo "==> Starting API server..."
exec bun run apps/api/src/index.ts
