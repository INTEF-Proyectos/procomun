/**
 * Contador de visitas por recurso (ADR-0044, #421).
 *
 * Una visita por sesión: el navegador manda un UUID aleatorio de la pestaña
 * (sessionStorage) y aquí solo se guarda su SHA-256, sin usuario ni IP. Si el
 * par recurso + sesión ya existe dentro de la ventana, no suma.
 */
import { createHash } from "node:crypto";
import { type DrizzleDB, publicCollectionWhere } from "@procomun/db/repository";
import {
	collections,
	collectionViewSessions,
	resourceViewCounts,
	resourceViewDaily,
	resourceViewSessions,
} from "@procomun/db/schema";
import { and, eq, lt, sql } from "drizzle-orm";
import { getDb } from "../db.ts";

/** Pasada la ventana se purgan las sesiones: una pestaña abierta más de un día vuelve a contar. */
export const VIEW_SESSION_WINDOW_MS = 24 * 60 * 60 * 1000;

const UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidViewSessionId(value: unknown): value is string {
	return typeof value === "string" && UUID_RE.test(value);
}

export function hashViewSession(sessionId: string): string {
	return createHash("sha256").update(sessionId.toLowerCase()).digest("hex");
}

export async function getResourceViewCount(
	resourceId: string,
	connection: DrizzleDB = getDb().db,
) {
	const rows = await connection
		.select({
			// #667: en bigint, porque dos `integer` cerca del máximo desbordan.
			total: sql<string>`${resourceViewCounts.viewCount}::bigint + coalesce(${resourceViewCounts.legacyViewCount}, 0)`,
		})
		.from(resourceViewCounts)
		.where(eq(resourceViewCounts.resourceId, resourceId))
		.limit(1);
	return Number(rows[0]?.total ?? 0);
}

export async function recordResourceView(
	resourceId: string,
	sessionId: string,
	options: { now?: Date; windowMs?: number; db?: DrizzleDB } = {},
) {
	// #717: la conexión se puede inyectar para probar la carrera entre dos
	// sesiones contra PostgreSQL real; en producción es la compartida.
	const db = options.db ?? getDb().db;
	const now = options.now ?? new Date();
	const windowMs = options.windowMs ?? VIEW_SESSION_WINDOW_MS;
	const sessionHash = hashViewSession(sessionId);

	await db.transaction(async (tx: typeof db) => {
		await tx
			.delete(resourceViewSessions)
			.where(
				and(
					eq(resourceViewSessions.resourceId, resourceId),
					lt(
						resourceViewSessions.createdAt,
						new Date(now.getTime() - windowMs),
					),
				),
			);
		const inserted = await tx
			.insert(resourceViewSessions)
			.values({ resourceId, sessionHash, createdAt: now })
			.onConflictDoNothing()
			.returning({ resourceId: resourceViewSessions.resourceId });
		if (!inserted[0]) return;

		await tx
			.insert(resourceViewCounts)
			.values({ resourceId, viewCount: 1, lastViewedAt: now, updatedAt: now })
			.onConflictDoUpdate({
				target: resourceViewCounts.resourceId,
				set: {
					viewCount: sql`${resourceViewCounts.viewCount} + 1`,
					// #717: atómico en la base de datos; una visita confirmada
					// tarde no puede retrasar la última visita ya guardada.
					lastViewedAt: sql`greatest(${resourceViewCounts.lastViewedAt}, excluded.last_viewed_at)`,
					updatedAt: now,
				},
			});

		// #717: agregación diaria (UTC) para los informes y para el
		// mantenimiento de #664. Las visitas históricas no se reparten en días.
		const day = now.toISOString().slice(0, 10);
		await tx
			.insert(resourceViewDaily)
			.values({ resourceId, day, viewCount: 1 })
			.onConflictDoUpdate({
				target: [resourceViewDaily.resourceId, resourceViewDaily.day],
				set: { viewCount: sql`${resourceViewDaily.viewCount} + 1` },
			});
	});

	return getResourceViewCount(resourceId, db);
}

/**
 * Bloquea la colección mientras registra la visita y actualiza el contador.
 * Devuelve el total: las visitas del Procomún antiguo (#574) más las contadas.
 */
export async function recordCollectionView(slug: string, sessionId: string) {
	const db = getDb().db;
	const now = new Date();
	const sessionHash = hashViewSession(`collection:${sessionId}`);
	return db.transaction(async (tx: typeof db) => {
		const [collection] = await tx
			.select({
				id: collections.id,
				viewCount: collections.viewCount,
				legacyViewCount: collections.legacyViewCount,
			})
			.from(collections)
			// #613: solo cuentan las visitas a una colección pública.
			.where(and(eq(collections.slug, slug), publicCollectionWhere()))
			.for("update");
		if (!collection) return null;
		await tx
			.delete(collectionViewSessions)
			.where(
				and(
					eq(collectionViewSessions.collectionId, collection.id),
					lt(
						collectionViewSessions.createdAt,
						new Date(now.getTime() - VIEW_SESSION_WINDOW_MS),
					),
				),
			);
		const [inserted] = await tx
			.insert(collectionViewSessions)
			.values({ collectionId: collection.id, sessionHash, createdAt: now })
			.onConflictDoNothing()
			.returning({ collectionId: collectionViewSessions.collectionId });
		const legacy = collection.legacyViewCount ?? 0;
		if (!inserted) return collection.viewCount + legacy;
		const viewCount = collection.viewCount + 1;
		await tx
			.update(collections)
			.set({ viewCount })
			.where(eq(collections.id, collection.id));
		return viewCount + legacy;
	});
}
