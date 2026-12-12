#!/bin/sh
set -e

echo "==> Running seed..."
bun run apps/cli/src/index.ts seed || echo "Seed failed or already applied, continuing..."

# R-3: limpiar también invitaciones que nadie vuelve a consultar.
while true; do
  bun run apps/cli/src/index.ts communities:expire-invitations || echo "Error al caducar invitaciones" >&2
  sleep 86400
done &

echo "==> Starting API server..."
exec bun run apps/api/src/index.ts
