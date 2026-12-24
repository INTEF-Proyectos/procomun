/**
 * Funciones de repositorio reutilizables.
 * Aceptan una instancia Drizzle como parámetro para funcionar
 * tanto en el servidor (API) como en el navegador (preview).
 */

export * from "./repository/analytics.ts";
export * from "./repository/api-tokens.ts";
export * from "./repository/collection-resources.ts";
export * from "./repository/collections.ts";
export * from "./repository/communities.ts";
export * from "./repository/community-invitations.ts";
export * from "./repository/community-join-requests.ts";
export * from "./repository/community-members.ts";
export * from "./repository/community-report.ts";
export * from "./repository/editorial.ts";
export * from "./repository/elpx-projects.ts";
export * from "./repository/elpx-thumbnails.ts";
export * from "./repository/faq.ts";
export * from "./repository/keyword-catalog.ts";
export * from "./repository/knowledge-areas.ts";
export * from "./repository/legacy-authors.ts";
export * from "./repository/legacy-collections.ts";
export * from "./repository/legacy-communities.ts";
export * from "./repository/legacy-import.ts";
export * from "./repository/legacy-users-import.ts";
export * from "./repository/maintenance.ts";
export * from "./repository/public-authors.ts";
export * from "./repository/reports.ts";
export * from "./repository/resource-count-reports.ts";
export * from "./repository/resource-purge.ts";
export * from "./repository/resource-versions.ts";
export * from "./repository/resources.ts";
export * from "./repository/settings.ts";
export { PAGE_LIMIT_MAX } from "./repository/shared/filters.ts";
export type { AppSchema, DrizzleDB, DrizzleTX } from "./repository/shared.ts";
export * from "./repository/tags.ts";
export * from "./repository/taxonomies.ts";
export * from "./repository/uploads.ts";
export * from "./repository/user-profile.ts";
export * from "./repository/users.ts";
