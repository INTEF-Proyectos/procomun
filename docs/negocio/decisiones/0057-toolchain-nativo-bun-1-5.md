# ADR-0057 Toolchain de desarrollo nativo de Bun 1.5

* Estado: Aceptado
* Fecha: 2026-12-15
* Agentes Implicados: [@.agents/skills/devops-sre], [@.agents/skills/backend-api-servicios], [@.agents/skills/frontend-ux-accesibilidad]

## Contexto y Problema

El proyecto ya usa Bun como runtime y gestor de paquetes, pero el resto del
toolchain venía de fuera: Biome para lint, formato y organización de imports, y
el compilador de TypeScript (`tsc --noEmit`) para la comprobación de tipos.
Bun 1.5 incorpora `bun lint`, y `bun fmt` y `bun check` ya existían en 1.4.5.
Mantener herramientas externas duplica configuración, dependencias y versiones
que hay que alinear con el runtime.

La 1.5 aún no tiene release estable: la última estable es la 1.4.5
(2026-11-19), y el entorno local de validación usa una canary 1.5.0.

## Opciones Consideradas

* Mantener Biome y `tsc` hasta que Bun 1.5 sea estable.
* Migrar lint y formato a `bun lint`/`bun fmt`, y tipos a `bun check`.
* Sustituir Biome por ESLint, Prettier, Oxlint u Oxfmt.

## Decisión

Migrar a las herramientas nativas de Bun:

* `bun lint` (con `jsx-a11y` incorporado) sustituye a `biome check`. Cargar el
  plugin no activa sus reglas, así que `bunfig.toml` declara el conjunto
  recomendado de `eslint-plugin-jsx-a11y` en `error`. El script se ejecuta con
  `--max-warnings=0`, porque `bun lint` sale con 0 ante avisos y Biome sí
  fallaba con sus reglas recomendadas.
* `bun fmt` / `bun fmt --check` sustituyen al formateador de Biome.
* `bun check` sustituye a `tsc --noEmit` y al script `scripts/check-types.ts`
  (la línea base de errores era 0; ahora cualquier error rompe CI).
* Vite se mantiene (ejecutado con el runtime de Bun) porque Bun no ofrece hoy un
  equivalente con HMR, React Fast Refresh, plugins y la integración de
  Paraglide sin infraestructura propia.
* Playwright se ejecuta con `bunx --bun`; solo el modo `--ui` sigue en Node por
  la limitación de watch bajo Bun.
* StrykerJS se lanza con el mismo runtime que el orquestador (Bun).

La configuración de lint y formato vive en `bunfig.toml`.

## Consecuencias

### Positivas

* Se eliminan `@biomejs/biome`, `biome.json`, `typescript` (raíz y frontend) y
  `scripts/check-types.ts` con sus tests.
* Una sola herramienta y una sola configuración para runtime, lint, formato y
  tipos.
* `bun check` comprueba los mismos errores que `tsc` en menos tiempo.

### Negativas / Riesgos

* `bun lint` solo existe en Bun 1.5: hasta el release estable, el job de calidad
  de CI usa `canary`, que no se puede fijar. El resto de workflows y la imagen
  Docker siguen en la 1.4.5 exacta. La excepción se retira cuando salga la 1.5.
* Biome también linteaba CSS y JSON. `bun lint` solo cubre JavaScript y
  TypeScript; `bun fmt --check` sigue validando la sintaxis de CSS y JSON, pero
  se pierden las reglas de lint de CSS (los únicos hallazgos eran avisos
  orientativos de especificidad descendente).
* `bun fmt` no activa `sortImports`: el orden de imports de Bun difiere del de
  Biome en cientos de ficheros. La organización de imports pasa a ser manual.
* El formateador de Bun reescribió 25 ficheros TypeScript con su estilo
  (Prettier), aunque se mantienen tabulaciones y comillas dobles.
* `tools/mutation` conserva su propio TypeScript porque Stryker lo necesita
  para leer `tsconfig.json`.
* El modo `--ui` de Playwright sigue necesitando Node para el watch.

## Notas de Implementación

* Versión fijada actual: 1.4.5 en workflows de runtime y Dockerfile;
  `canary` solo en el job `quality` de `ci.yml`.
* `scripts/check-ci-bun-version.unit.test.ts` mantiene la protección de PGlite
  (#489): todos los pines exactos deben coincidir con la imagen Docker y ser
  >= 1.4; canary solo se admite una vez y en `ci.yml`.
* Al salir Bun 1.5 estable: cambiar `bun-version: canary` por la 1.5.x en
  `ci.yml`, subir los pines exactos y la imagen `oven/bun` a la misma 1.5.x, y
  eliminar la excepción canary del test.
* Comandos: `bun run lint:check`, `bun run format`, `bun run format:check`,
  `bun run check-types` (o `make lint` para lint y formato juntos).
* El script de lint no se llama `lint` a propósito: en Bun 1.4.5, sin el
  comando nativo, `bun lint` ejecuta el script `lint`, y si este llama a
  `bun lint` se relanza a sí mismo sin fin. Con otro nombre, en 1.4.5 falla al
  momento.
* `apps/api/static/` no se excluye entero: `elpx/embed-shim.js` es código
  propio (ADR-0027). Solo se excluye `exelearning-editor/`, que es de terceros.

## Actualización 2026-12-19: Bun 1.5.0 estable

Bun 1.5.0 salió el 2026-12-18 y se retira la excepción temporal:

* `ci.yml` (incluido el job `quality`), `e2e.yml` y las dos etapas del
  `Dockerfile` quedan fijados a la 1.5.0 exacta. Ya no hay `canary`.
* `scripts/check-ci-bun-version.unit.test.ts` vuelve a exigir una versión
  exacta y común en todos los workflows y en la imagen Docker.
* `@types/bun` pasa a la 1.5.0.
