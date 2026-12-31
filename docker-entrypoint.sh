#!/bin/sh
set -e

# La aplicación no es root (#859): las subidas de una instalación anterior sí lo
# son. Mejor no arrancar que fallar al subir el primer fichero.
UPLOADS="${UPLOAD_STORAGE_DIR:-/app/local-data/uploads}"
if [ ! -w "$UPLOADS" ]; then
	echo "No se puede escribir en $UPLOADS. Ver «Pasar a la imagen sin root» en docs/operaciones/versiones-y-actualizacion.md" >&2
	exit 1
fi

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
