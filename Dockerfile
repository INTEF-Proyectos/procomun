# Versión fijada, la misma que setup-bun en los workflows: con 1.3.x en Linux
# importar PGlite deja la API en ~4 GB de RSS (#489).
FROM oven/bun:1.5.0 AS base
RUN apt-get update && apt-get install -y unzip curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# Install system tools required at runtime
RUN apt-get update && apt-get install -y --no-install-recommends unzip zip && rm -rf /var/lib/apt/lists/*

# --- Dependencias ---
FROM base AS install

# Copiar todos los package.json del monorepo para resolver workspaces
COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/package.json
COPY apps/cli/package.json apps/cli/package.json
COPY apps/frontend/package.json apps/frontend/package.json
COPY apps/thumbnailer/package.json apps/thumbnailer/package.json
COPY packages/db/package.json packages/db/package.json

RUN bun install --frozen-lockfile

# --- Descargar editor eXeLearning ---
FROM base AS exelearning-editor
RUN RELEASE_URL=$(curl -s "https://api.github.com/repos/exelearning/exelearning/releases/latest" \
      | grep -o '"browser_download_url": *"[^"]*exelearning-static[^"]*\.zip"' \
      | head -1 | cut -d'"' -f4) && \
    if [ -z "$RELEASE_URL" ]; then \
      RELEASE_URL=$(curl -s "https://api.github.com/repos/exelearning/exelearning/releases/latest" \
        | grep -o '"browser_download_url": *"[^"]*\.zip"' \
        | head -1 | cut -d'"' -f4); \
    fi && \
    curl -L -o /tmp/exelearning-static.zip "$RELEASE_URL" && \
    mkdir -p /exelearning-editor && \
    unzip -o -q /tmp/exelearning-static.zip -d /exelearning-editor && \
    rm /tmp/exelearning-static.zip

COPY apps/api/scripts/check-editor.sh apps/api/scripts/
COPY apps/api/static/elpx/exe_external_media/verify.mjs apps/api/static/elpx/exe_external_media/
COPY apps/frontend/vendor/exelearning/EmbeddingClient.js apps/frontend/vendor/exelearning/
RUN sh apps/api/scripts/check-editor.sh /exelearning-editor/static

# --- Build frontend (Vite SPA) ---
FROM base AS frontend-build

COPY package.json tsconfig.json ./
COPY apps/frontend/ apps/frontend/
COPY packages/db/ packages/db/
COPY --from=install /app/node_modules ./node_modules
COPY --from=install /app/apps/frontend/node_modules ./apps/frontend/node_modules
COPY --from=install /app/packages/db/node_modules ./packages/db/node_modules

ENV NODE_ENV=production
RUN cd apps/frontend && bun run build

# TODO: Quitar al salir a producción — copia docs y datos del repo para
# que el dashboard de desarrollo (/dev/) pueda cargar los .md y YAML.
# El dashboard carga docs desde /dev/docs/* y datos desde /dev/data/*.
COPY docs/ /tmp/repo-docs/docs/
COPY .agents/ /tmp/repo-docs/.agents/
COPY status.yaml README.md AGENTS.md /tmp/repo-docs/
RUN mkdir -p /app/apps/frontend/dist/dev/data \
             /app/apps/frontend/dist/dev/docs && \
    cp /tmp/repo-docs/status.yaml /app/apps/frontend/dist/dev/data/status.yaml && \
    cp /tmp/repo-docs/docs/negocio/decisiones/decision-log.yaml /app/apps/frontend/dist/dev/data/decision-log.yaml && \
    cp -r /tmp/repo-docs/docs /app/apps/frontend/dist/dev/docs/docs && \
    cp -r /tmp/repo-docs/.agents /app/apps/frontend/dist/dev/docs/.agents && \
    cp /tmp/repo-docs/README.md /app/apps/frontend/dist/dev/docs/README.md && \
    cp /tmp/repo-docs/AGENTS.md /app/apps/frontend/dist/dev/docs/AGENTS.md && \
    cp /tmp/repo-docs/status.yaml /app/apps/frontend/dist/dev/docs/status.yaml && \
    rm -rf /tmp/repo-docs

# --- API (produccion) ---
FROM base AS api

COPY package.json tsconfig.json ./
COPY apps/api/ apps/api/
COPY apps/cli/ apps/cli/
COPY packages/db/ packages/db/
COPY --from=install /app/node_modules ./node_modules

# Bun usa linker aislado: las dependencias reales estan en node_modules/.bun y
# cada workspace tiene su granja de symlinks. Sin estos COPY faltan hono,
# better-auth, drizzle-orm y el enlace @procomun/db en runtime.
COPY --from=install /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=install /app/apps/cli/node_modules ./apps/cli/node_modules
COPY --from=install /app/packages/db/node_modules ./packages/db/node_modules
COPY --from=exelearning-editor /exelearning-editor ./apps/api/static/exelearning-editor

# Mensajes de los correos (#570): apps/api/src/paraglide es generado y no está
# en git. Sin este paso la API no arranca (importa las plantillas).
RUN bun run paraglide:compile:api

ENV NODE_ENV=production
EXPOSE 3000/tcp

CMD ["bun", "run", "apps/api/src/index.ts"]

# --- Seed (one-shot) ---
FROM base AS seed

COPY package.json tsconfig.json ./
COPY apps/api/ apps/api/
COPY apps/cli/ apps/cli/
COPY packages/db/ packages/db/
COPY --from=install /app/node_modules ./node_modules

# Bun usa linker aislado: las dependencias reales estan en node_modules/.bun y
# cada workspace tiene su granja de symlinks. Sin estos COPY faltan hono,
# better-auth, drizzle-orm y el enlace @procomun/db en runtime.
COPY --from=install /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=install /app/apps/cli/node_modules ./apps/cli/node_modules
COPY --from=install /app/packages/db/node_modules ./packages/db/node_modules

ENV NODE_ENV=production

CMD ["bun", "run", "apps/cli/src/index.ts", "seed"]

# --- Frontend (nginx) ---
FROM nginx:alpine AS frontend

COPY --from=frontend-build /app/apps/frontend/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80/tcp

# --- Miniaturas (#470, ADR-0046) ---
# Servicio aparte con Chromium sin interfaz: sin red de salida, sin secretos y
# con el almacenamiento en solo lectura (ver docker-compose.yml). Va antes de
# `app` para que la imagen por defecto, la última etapa, siga siendo la todo
# en uno. Solo instala playwright-core y chromium-headless-shell.
FROM oven/bun:1.5.0 AS thumbnailer
WORKDIR /app
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/package.json
COPY apps/cli/package.json apps/cli/package.json
COPY apps/frontend/package.json apps/frontend/package.json
COPY apps/thumbnailer/package.json apps/thumbnailer/package.json
COPY packages/db/package.json packages/db/package.json
RUN bun install --frozen-lockfile --production --filter @procomun/thumbnailer

# Chromium y sus bibliotecas del sistema, con la versión que fija playwright-core.
RUN bun apps/thumbnailer/node_modules/playwright-core/cli.js install --with-deps --only-shell chromium \
    && rm -rf /var/lib/apt/lists/*

COPY apps/thumbnailer/src/ apps/thumbnailer/src/

# Usuario sin privilegios: el sandbox de Chromium sigue activo. HOME en /tmp
# porque el sistema de ficheros raíz se monta en solo lectura.
ENV NODE_ENV=production
ENV HOME=/tmp
ENV THUMBNAILER_PORT=3100
ENV THUMBNAILER_STORAGE_DIR=/data/uploads
USER bun
EXPOSE 3100/tcp

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD ["bun", "-e", "fetch('http://127.0.0.1:' + (process.env.THUMBNAILER_PORT || 3100) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

CMD ["bun", "run", "apps/thumbnailer/src/index.ts"]

# --- All-in-one (API + frontend + seed) ---
FROM base AS app

COPY package.json tsconfig.json ./
COPY apps/api/ apps/api/
COPY apps/cli/ apps/cli/
COPY packages/db/ packages/db/
COPY --from=install /app/node_modules ./node_modules

# Bun usa linker aislado: las dependencias reales estan en node_modules/.bun y
# cada workspace tiene su granja de symlinks. Sin estos COPY faltan hono,
# better-auth, drizzle-orm y el enlace @procomun/db en runtime.
COPY --from=install /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=install /app/apps/cli/node_modules ./apps/cli/node_modules
COPY --from=install /app/packages/db/node_modules ./packages/db/node_modules
COPY --from=exelearning-editor /exelearning-editor ./apps/api/static/exelearning-editor
COPY --from=frontend-build /app/apps/frontend/dist ./frontend-dist
COPY docker-entrypoint.sh ./

# Mensajes de los correos (#570): la API los importa desde
# apps/api/src/paraglide, que es generado y no está en git.
RUN bun run paraglide:compile:api

ENV NODE_ENV=production
ENV SERVE_FRONTEND=./frontend-dist
EXPOSE 3000/tcp

ENTRYPOINT ["./docker-entrypoint.sh"]
