import { Hono } from "hono";
import {
	type AuthEnv,
	requireAuth,
	requireRole,
} from "../../auth/middleware.ts";
import { analyticsRoutes } from "./analytics.ts";
import { adminApiTokensRoutes } from "./api-tokens.ts";
import { collectionRoutes } from "./collections.ts";
import { communityAdminRoutes } from "./communities.ts";
import { elpxAdminRoutes } from "./elpx.ts";
import { faqAdminRoutes } from "./faq.ts";
import { ftsRoutes } from "./fts.ts";
import { keywordAdminRoutes } from "./keywords.ts";
import { knowledgeAreaAdminRoutes } from "./knowledge-areas.ts";
import { reportRoutes } from "./reports.ts";
import { adminUploadRoutes, resourceRoutes } from "./resources.ts";
import { settingsRoutes } from "./settings.ts";
import { tagAdminRoutes } from "./tags.ts";
import { taxonomyRoutes } from "./taxonomies.ts";
import { userRoutes } from "./users.ts";

const adminRoutes = new Hono<AuthEnv>();

/** `/api/admin/collections` y sus subrutas (#613). */
export function isCollectionsPath(path: string) {
	return /^\/api\/admin\/collections(?:\/|$)/.test(path);
}

adminRoutes.use("*", requireAuth);
// Piso mínimo del backoffice: creadores de contenido (author+). Bloquea a reader.
// Las secciones de recursos/subidas/elpx se sirven a author+ (DEF-221); el resto
// eleva el requisito a curator o admin con gates explícitos por sección, como
// defensa adicional al control de acceso interno de cada sub-router.
//
// #613: la única excepción son las colecciones, que crea cualquier usuario
// autenticado (reader incluido). Su puerta va justo debajo.
const backofficeFloor = requireRole("author");
adminRoutes.use("*", (c, next) =>
	isCollectionsPath(c.req.path) ? next() : backofficeFloor(c, next),
);

// #613: cualquier usuario autenticado. collectionRoutes decide el resto:
// canManageCollection (las suyas; el curator, las públicas ajenas),
// collectionDeleteError y la visibilidad solo para curator y admin.
adminRoutes.use("/collections", requireRole("reader"));
adminRoutes.use("/collections/*", requireRole("reader"));
// #493: revisar solicitudes de comunidad, asignar administradores y borrar.
adminRoutes.use("/communities", requireRole("admin"));
adminRoutes.use("/communities/*", requireRole("admin"));
adminRoutes.use("/taxonomies", requireRole("curator"));
adminRoutes.use("/taxonomies/*", requireRole("curator"));
// Alta en el catálogo de palabras clave (ADR-0042)
adminRoutes.use("/keywords", requireRole("curator"));
adminRoutes.use("/keywords/*", requireRole("curator"));
// Catálogo de áreas de conocimiento (ADR-0045)
adminRoutes.use("/knowledge-areas", requireRole("curator"));
adminRoutes.use("/knowledge-areas/*", requireRole("curator"));
// Tag management (merge/edit/delete) is curator+; resource tag attach is author+
// and enforced inside tagAdminRoutes for /resources/:id
adminRoutes.use("/tags", requireRole("author"));
adminRoutes.use("/tags/*", requireRole("author"));
adminRoutes.use("/reports", requireRole("curator"));
adminRoutes.use("/reports/*", requireRole("curator"));
// #717: informes de actividad y exportaciones, solo administración.
adminRoutes.use("/analytics", requireRole("admin"));
adminRoutes.use("/analytics/*", requireRole("admin"));
adminRoutes.use("/users", requireRole("curator"));
adminRoutes.use("/users/*", requireRole("curator"));
adminRoutes.use("/settings", requireRole("admin"));
adminRoutes.use("/settings/*", requireRole("admin"));
// #807: frequently asked questions of the help page.
adminRoutes.use("/faq", requireRole("admin"));
adminRoutes.use("/faq/*", requireRole("admin"));
adminRoutes.use("/fts", requireRole("admin"));
adminRoutes.use("/fts/*", requireRole("admin"));
adminRoutes.use("/api-tokens", requireRole("admin"));
adminRoutes.use("/api-tokens/*", requireRole("admin"));

adminRoutes.route("/resources", resourceRoutes);
adminRoutes.route("/users", userRoutes);
adminRoutes.route("/collections", collectionRoutes);
adminRoutes.route("/communities", communityAdminRoutes);
adminRoutes.route("/taxonomies", taxonomyRoutes);
adminRoutes.route("/tags", tagAdminRoutes);
adminRoutes.route("/keywords", keywordAdminRoutes);
adminRoutes.route("/knowledge-areas", knowledgeAreaAdminRoutes);
adminRoutes.route("/uploads", adminUploadRoutes);
adminRoutes.route("/elpx", elpxAdminRoutes);
adminRoutes.route("/settings", settingsRoutes);
adminRoutes.route("/reports", reportRoutes);
adminRoutes.route("/analytics", analyticsRoutes);
adminRoutes.route("/faq", faqAdminRoutes);
adminRoutes.route("/fts", ftsRoutes);
adminRoutes.route("/api-tokens", adminApiTokensRoutes);

export { adminRoutes };
