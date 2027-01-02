#!/bin/sh
set -eu

# Las versiones anteriores aún aportan recursos para generar paquetes.
if [ ! -f "$1/app/embedding/manifest.json" ]; then
    echo "Editor anterior. La edición y la exportación quedan desactivadas." >&2
    exit 0
fi
bun apps/api/static/elpx/exe_external_media/verify.mjs --editor "$1" --build-hash 797e815cd079971364f6abc810fac7025c7245cd9bf35432b5a7e53b072dc231
cmp apps/frontend/vendor/exelearning/EmbeddingClient.js "$1/app/embedding/EmbeddingClient.js"
