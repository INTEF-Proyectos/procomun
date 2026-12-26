import { createApp } from "./app.ts";
import { warmOidcEndSessionUrl } from "./auth/oidc-discovery.ts";
import { startMaintenanceSchedulerFromEnv } from "./maintenance/scheduler.ts";
import { startThumbnailWorkerFromEnv } from "./thumbnails/start.ts";

const app = createApp();

// #470: miniaturas generadas en el servidor. Sin THUMBNAILER_URL (y siempre
// con NODE_ENV=test) no arranca nada.
startThumbnailWorkerFromEnv();

// #664: pasada diaria del mantenimiento. Apagada por defecto
// (MAINTENANCE_SCHEDULER_ENABLED); varias réplicas se coordinan por el bloqueo
// de `maintenance_runs`. El apagado del proceso es seguro: la pasada que quede
// a medias se recupera por latido y todas las operaciones son idempotentes.
const maintenanceScheduler = startMaintenanceSchedulerFromEnv();
process.once("beforeExit", () => maintenanceScheduler?.stop());

// #542: se consulta el documento de descubrimiento una vez al arrancar, para
// que /api/v1/config nunca espere a la red. Si falla, no impide arrancar: el
// endpoint sirve null y se reintenta en la siguiente petición.
if (import.meta.main) {
	void warmOidcEndSessionUrl().catch(() => {
		// Ya se reintentará: getCachedOidcEndSessionUrl relanza el calentado.
	});
}

// El guardado del editor envía el ELPX entero en una petición multipart.
export function resolveMaxRequestBodySize(value: string | undefined) {
	const bytes = Number(value);
	return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : undefined;
}

export default {
	maxRequestBodySize: resolveMaxRequestBodySize(
		process.env.API_MAX_REQUEST_BODY_BYTES,
	),
	port: Number(process.env.PORT ?? 3000),
	fetch: app.fetch,
};

export { app };
