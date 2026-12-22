# Qué hacer si se filtra un secreto

Vale para cualquier contraseña, token o clave que acabe en un commit, una PR, una issue, un registro o una captura. El repositorio es público, así que un secreto publicado se da por comprometido aunque se borre enseguida: sigue en el historial y en las copias que otros hayan hecho.

## Si GitHub bloquea un envío

El secreto no ha llegado a GitHub con ese envío. Hay que quitarlo de todos los commits donde aparezca:

- **Está en el último commit:** borrarlo del fichero, `git commit --amend --all` y volver a enviar.
- **Está en commits anteriores:** el aviso indica cuáles. Se corrigen con `git rebase -i <commit>~1`, empezando por el más antiguo.

No uses la opción de permitir el envío. Si crees que es un falso positivo, consúltalo antes con quien coordina estos incidentes (paso 2 de abajo). Si el secreto ya se había publicado por otra vía, sigue el procedimiento de abajo.

Que un envío pase no significa que esté limpio. Los patrones que no son de un proveedor concreto están desactivados, y secretos propios como `BETTER_AUTH_SECRET` o la contraseña de la base de datos no tienen un formato de proveedor reconocible. Hay que seguir revisando el diff.

## Si el secreto ya se ha publicado

1. **Avisar en privado.** En el repositorio, Security → [Report a vulnerability](https://github.com/INTEF-Proyectos/procomun/security/advisories/new). Nunca en una issue, una PR o un comentario. Se indica dónde está y de qué servicio es, sin copiar el valor.
2. **Coordinar.** Lo lleva el jefe de servicio de Sistemas. Localiza a quien sea titular de la credencial y sigue el caso hasta el cierre.
3. **Revocar o rotar.** Lo hace el titular autorizado, en el servicio que emitió la credencial. Es lo primero después del aviso: borrar el secreto del repositorio no lo invalida.
4. **Actualizar los servicios que la usan**, según la tabla siguiente.
5. **Verificar** que la credencial antigua ya no funciona, que la aplicación sí y que no hay accesos extraños en los registros del servicio afectado.
6. **Retirar el secreto** del código y, solo entonces, cerrar la alerta de GitHub como revocada.
7. **Registrar el incidente.** Lo hace el jefe de servicio de Sistemas en la infraestructura interna de Sistemas, nunca en GitHub: las issues, las PR y los comentarios son públicos. Se anota, sin el valor del secreto ni datos personales: fecha y hora, tipo de credencial, servicio, cuándo se revocó, comprobaciones hechas y medidas para que no se repita. Falta decidir si procede notificarlo a otras autoridades y quién lo hace.

## Qué cambiar en cada caso

Las variables se cambian donde las defina cada despliegue y se aplican con `docker compose up -d`, que recrea el contenedor; `docker compose restart` conserva las antiguas. **En un entorno de pruebas con `reset-on-update.sh` activado, recrear `app` borra la base de datos y las subidas.**

| Secreto | Qué hay que hacer | Efecto |
|---|---|---|
| `BETTER_AUTH_SECRET` | Generar otro con `openssl rand -base64 32` y recrear `app`. | Se cierran todas las sesiones. Dejan de valer los enlaces de verificación de correo y los enlaces firmados a paquetes y miniaturas no publicados. Las contraseñas de los usuarios no cambian. |
| Contraseña de PostgreSQL (`DATABASE_URL`) | Cambiarla en la base de datos (`\password procomun` en `psql`), actualizar `POSTGRES_PASSWORD` y `DATABASE_URL` y recrear `app`. | `POSTGRES_PASSWORD` solo se aplica al crear el volumen: cambiarla en el compose no cambia la contraseña de una base existente. `app` no conecta hasta tener la nueva. |
| `OIDC_CLIENT_SECRET` | Pedir otro al proveedor de identidad y recrear `app`. | El acceso institucional falla si el valor no coincide con el del proveedor. |
| `SMTP_PASS` | Cambiarla en el servidor de correo y recrear `app`. | No salen correos hasta que coincida. |
| Contraseña de una cuenta de la plataforma | Restablecerla desde el enlace de recuperación. | Se cierran todas las sesiones de esa cuenta. |
| Token personal de GitHub | Revocarlo en la cuenta que lo creó. | Deja de funcionar todo lo que lo use. |

El `thumbnailer` no usa secretos. El CI solo usa el `GITHUB_TOKEN` que GitHub crea para cada ejecución. Los valores del `docker-compose.yml` de la raíz son públicos y solo sirven en local; un servidor debe tener los suyos.

## Configuración en GitHub

Desde el 2026-12-22 están activas la detección de secretos y la protección de envíos. Para revertirlo, en Settings → Advanced Security → Secret Protection se pone Push protection en Off y se pulsa Disable; esto baja la protección del repositorio y debe quedar registrado con su motivo.
