# Cómo contribuir

## Antes de empezar

- **Un fallo o una propuesta:** abre una [issue](https://github.com/INTEF-Proyectos/procomun/issues/new/choose) y coméntalo ahí antes de escribir código. Los cambios de funcionamiento necesitan el visto bueno de Producto.
- **Un problema de seguridad:** no abras una issue. Sigue [SECURITY.md](SECURITY.md).

## Preparar el entorno

El [README](README.md#desarrollo-local) explica los requisitos y el arranque. En resumen: Bun, `cp .env.example .env` y `make up`.

## Hacer el cambio

1. Crea una rama desde `main` actualizada: `fix/issue-123-descripcion`, `feat/…`, `docs/…` o `ci/…`. Quien no tenga permiso de escritura trabaja en un fork.
2. Haz un cambio por PR. Lo que no tenga que ver, en otra.
3. Acompaña el código con tests. Todo fichero `.ts` nuevo lleva el suyo.
4. Actualiza la documentación afectada. Las decisiones técnicas se registran como ADR en `docs/negocio/decisiones/`.
5. Comprueba en local:

   ```bash
   make lint
   make check-types
   make test
   ```

   Si cambias una pantalla o un recorrido, también `make test-e2e`.

Los textos públicos (commits, PR, issues y documentación) van en español.

[AGENTS.md](AGENTS.md) tiene las reglas técnicas detalladas: trazabilidad, `status.yaml`, plantillas de ADR y estructura del código. Está escrito para agentes de IA, pero vale para cualquiera.

## Abrir la pull request

- Enlaza la issue: `Fixes #123` si la resuelve entera, `Refs #123` si queda algo pendiente.
- Rellena la plantilla. Quien revisa tiene que entender el cambio sin preguntarte.
- No subas contraseñas, tokens ni datos personales reales, tampoco en capturas o registros.
- Si la PR viene de un fork, alguien del equipo tiene que autorizar la ejecución del CI.

## Revisión y fusión

- `main` solo admite cambios por PR.
- Puede revisar cualquier persona del equipo de desarrollo distinta de quien la abre, y deja su aprobación en GitHub. Para que la aprobación cuente necesita permiso de escritura en el repositorio; con los permisos de lectura o de *triage* se puede comentar, pero no basta. Si después hay commits nuevos, vuelve a revisar.
- La PR se fusiona con la aprobación y con el check `summary` en verde; si falta alguna de las dos cosas, GitHub no deja fusionar, salvo a las cuatro cuentas con excepción que indica [AGENTS.md](AGENTS.md). Puede hacerlo cualquiera con permiso de escritura.

## Licencia

El proyecto usa la [AGPL-3.0](LICENSE) (`AGPL-3.0-only`). Lo que aportes se publica con esa misma licencia. Si incluyes código o ficheros de otra procedencia, indica de dónde salen, comprueba que su licencia es compatible y conserva sus avisos.
