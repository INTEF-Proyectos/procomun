---
name: mutation-testing
description: Lanza a mano las pruebas de mutación de Procomún (StrykerJS, ADR-0053) y convierte los supervivientes en tests. Úsalo para «pasa mutation testing», «mira si los tests de este módulo detectan cambios», «mutación de lo que he cambiado», o antes de mezclar un cambio en autenticación, permisos, extracción de .elpx, validación o importadores.
metadata:
  author: procomeka
  version: "1.0"
---

# Skill: Pruebas de mutación

Última actualización: 2026-12-09

No hay workflow de CI (#699). Una campaña se lanza a mano y lo que vale es revisar los supervivientes, no la cifra. Referencia completa: `docs/operaciones/mutation-testing.md`.

## 1. Preparar

* Necesita Node 22 o posterior y `make mutation-deps`.
* **Lánzala en un worktree desechable**, no en la copia en la que trabajas: tarda de minutos a horas, y no se deben instalar paquetes mientras corre.

  ```bash
  git worktree add --detach ../procomun-mutacion HEAD
  cd ../procomun-mutacion && bun install && bun run paraglide:compile && make mutation-deps
  ```

  En el worktree, los cambios sin commit de la copia original no están: haz commit antes o mide la rama.
* **Nunca** uses `inPlace` (ADR-0055).

## 2. Elegir el alcance

Del más barato al más caro:

| Caso | Orden | Duración aproximada |
|---|---|---|
| Lo cambiado en la rama | `make test-mutation-changed` (`BASE=<rama>` si no es `main`) | 1–10 min |
| Un módulo tras reforzar sus tests | `MUTATION_MUTATE=<fichero> make test-mutation-<componente>` | 1–12 min |
| Un módulo cuyos mutantes salen como `Ignored` en masa | Añade `MUTATION_TEST_FILES=<sus tests>` (runner#10) | — |
| Un componente entero | `make test-mutation-<componente>` | 2–35 min con 4 procesos; `db`, de 1 a 2 h |

* Componentes: `api`, `db`, `frontend`, `cli` y `thumbnailer`.
* Con la máquina libre, `MUTATION_CONCURRENCY=4`. Con carga, deja 2: si no, salen `Timeout` falsos.

## 3. Leer el resultado

Abre `.mutation/reports/<componente>/summary.md` y `mutation.html`.

* **Fallo de infraestructura** (código de salida 1): no mide nada. Revisa Node, `make mutation-deps` y la prueba en seco.
* **«Resultados poco fiables»**, o «Solo Killed» muy por debajo de la puntuación: demasiados `Timeout` o errores. Repite con menos procesos antes de sacar conclusiones.
* **Puntuación sobre cubierto mucho más alta que la puntuación:** el problema es código que ningún test ejecuta (`NoCoverage`).

## 4. Tratar cada superviviente

Para cada uno, del fichero más crítico al menos crítico:

1. Lee el cambio exacto en el HTML.
2. Clasifícalo:
   * **Falta una aserción, o la aserción es débil, o falta un caso límite** → escribe el test.
   * **Equivalente** (mismo comportamiento observable, texto de progreso, contenido de demostración) → no fuerces un test. Anótalo.
   * **Ruidoso** (depende del tiempo o del recolector de basura, como un `close()` en un `finally`) → anótalo como tal.
3. Para cada test nuevo, haz TDD: el test falla con el mutante aplicado a mano y pasa sin él. Comprueba un comportamiento que importe, no la forma del código.
4. Vuelve a medir solo ese fichero (`MUTATION_MUTATE`) y comprueba que el mutante muere.

No excluyas código ni desactives mutadores para subir la cifra. No persigas el 100 % en código de baja prioridad: generación de demos o mensajes de la CLI.

## 5. Dejar constancia

* Añade una sección fechada al final de `docs/casos/mutation-testing/validation.md`, con:
  * la orden;
  * la puntuación antes y después;
  * los supervivientes que quedan, con su clasificación.
* Añade una entrada en `status.yaml` con `bun run new-status-key`.
* Si encuentras un fallo del runner, compruébalo con un caso mínimo antes de abrir un issue en hughescr/stryker-bun-runner.
* Al terminar, borra el worktree: `git worktree remove --force ../procomun-mutacion`.
