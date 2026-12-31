import { sql } from "drizzle-orm";
import {
	index,
	integer,
	pgTable,
	primaryKey,
	text,
	timestamp,
	unique,
	uniqueIndex,
	varchar,
} from "drizzle-orm/pg-core";
import type { EducationalAssignment } from "../educational-areas.ts";
import { user } from "./auth.ts";
import { knowledgeAreas } from "./knowledge-areas.ts";
import { resources } from "./resources.ts";
import { tags } from "./tags.ts";
import { jsonb } from "./jsonb.ts";

/**
 * Comunidades (#493, ADR-0050, migración 0040). La modalidad (`visibility`) y
 * el estado (`status`) son independientes: «privada» no es «no publicada».
 */
export const communities = pgTable(
	"communities",
	{
		id: text("id").primaryKey(),
		slug: varchar("slug", { length: 512 }).notNull().unique(),
		title: text("title").notNull(),
		description: text("description").notNull(),
		coverImageUrl: text("cover_image_url"),
		educationalAreas: jsonb("educational_areas")
			.$type<EducationalAssignment[]>()
			.notNull()
			.default([]),
		visibility: varchar("visibility", { length: 20 })
			.notNull()
			.default("public"),
		status: varchar("status", { length: 20 }).notNull().default("pending"),
		createdBy: text("created_by").references(() => user.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at").notNull().defaultNow(),
		updatedAt: timestamp("updated_at").notNull().defaultNow(),
		publishedAt: timestamp("published_at"),
		reviewedBy: text("reviewed_by").references(() => user.id, {
			onDelete: "set null",
		}),
		reviewedAt: timestamp("reviewed_at"),
		rejectionReason: text("rejection_reason"),
		viewCount: integer("view_count").notNull().default(0),
		importSource: text("import_source"),
		externalId: text("external_id"),
		legacySearchId: text("legacy_search_id"),
		legacyUrls: text("legacy_urls").array(),
	},
	(table) => [
		uniqueIndex("communities_import_source_external_id_idx")
			.on(table.importSource, table.externalId)
			.where(sql`${table.externalId} IS NOT NULL`),
		index("communities_status_created_at_idx").on(
			table.status,
			table.createdAt,
		),
	],
);

export const communityMembers = pgTable(
	"community_members",
	{
		communityId: text("community_id")
			.notNull()
			.references(() => communities.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		role: varchar("role", { length: 20 }).notNull().default("member"),
		joinedAt: timestamp("joined_at").notNull().defaultNow(),
		addedBy: text("added_by").references(() => user.id, {
			onDelete: "set null",
		}),
	},
	(table) => [
		primaryKey({ columns: [table.communityId, table.userId] }),
		index("community_members_user_idx").on(table.userId),
	],
);

/** Solo guarda solicitudes pendientes: al cerrarse se borran (R-3). */
export const communityJoinRequests = pgTable(
	"community_join_requests",
	{
		id: text("id").primaryKey(),
		communityId: text("community_id")
			.notNull()
			.references(() => communities.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		message: text("message"),
		createdAt: timestamp("created_at").notNull().defaultNow(),
	},
	(table) => [
		unique("community_join_requests_community_user").on(
			table.communityId,
			table.userId,
		),
	],
);

/** Al cerrarse una invitación se borran el correo y el hash del token (R-3). */
export const communityInvitations = pgTable(
	"community_invitations",
	{
		id: text("id").primaryKey(),
		communityId: text("community_id")
			.notNull()
			.references(() => communities.id, { onDelete: "cascade" }),
		email: text("email"),
		tokenHash: varchar("token_hash", { length: 64 }),
		role: varchar("role", { length: 20 }).notNull().default("member"),
		status: varchar("status", { length: 20 }).notNull().default("pending"),
		invitedBy: text("invited_by").references(() => user.id, {
			onDelete: "set null",
		}),
		expiresAt: timestamp("expires_at").notNull(),
		createdAt: timestamp("created_at").notNull().defaultNow(),
		decidedAt: timestamp("decided_at"),
	},
	(table) => [
		uniqueIndex("community_invitations_token_hash_uidx")
			.on(table.tokenHash)
			.where(sql`${table.tokenHash} IS NOT NULL`),
		uniqueIndex("community_invitations_pending_email_uidx")
			.on(table.communityId, table.email)
			.where(sql`${table.status} = 'pending'`),
	],
);

export const communityResources = pgTable(
	"community_resources",
	{
		communityId: text("community_id")
			.notNull()
			.references(() => communities.id, { onDelete: "cascade" }),
		resourceId: text("resource_id")
			.notNull()
			.references(() => resources.id, { onDelete: "cascade" }),
		addedBy: text("added_by").references(() => user.id, {
			onDelete: "set null",
		}),
		addedAt: timestamp("added_at").notNull().defaultNow(),
	},
	(table) => [
		primaryKey({ columns: [table.communityId, table.resourceId] }),
		index("community_resources_resource_idx").on(table.resourceId),
	],
);

export const communityTags = pgTable(
	"community_tags",
	{
		communityId: text("community_id")
			.notNull()
			.references(() => communities.id, { onDelete: "cascade" }),
		tagId: text("tag_id")
			.notNull()
			.references(() => tags.id, { onDelete: "cascade" }),
	},
	(table) => [primaryKey({ columns: [table.communityId, table.tagId] })],
);

export const communityKnowledgeAreas = pgTable(
	"community_knowledge_areas",
	{
		communityId: text("community_id")
			.notNull()
			.references(() => communities.id, { onDelete: "cascade" }),
		areaId: text("area_id")
			.notNull()
			.references(() => knowledgeAreas.id, { onDelete: "cascade" }),
	},
	(table) => [primaryKey({ columns: [table.communityId, table.areaId] })],
);

export const communityViewSessions = pgTable(
	"community_view_sessions",
	{
		communityId: text("community_id")
			.notNull()
			.references(() => communities.id, { onDelete: "cascade" }),
		sessionHash: varchar("session_hash", { length: 64 }).notNull(),
		createdAt: timestamp("created_at").notNull().defaultNow(),
	},
	(table) => [
		primaryKey({ columns: [table.communityId, table.sessionHash] }),
		index("community_view_sessions_community_created_at_idx").on(
			table.communityId,
			table.createdAt,
		),
	],
);

/**
 * Resolución manual de una relación del importador en `identity_conflict`
 * (#495, `design.md` R-7, migración 0041). Una sola vigente por relación. No
 * guarda el correo del JSON, tampoco en la nota.
 */
export const communityLegacyResolutions = pgTable(
	"community_legacy_resolutions",
	{
		id: text("id").primaryKey(),
		communityId: text("community_id")
			.notNull()
			.references(() => communities.id, { onDelete: "cascade" }),
		/** `member` o `admin`. */
		kind: varchar("kind", { length: 20 }).notNull(),
		/** `legacy-procomun:user:<uid>`. */
		legacyId: text("legacy_id").notNull(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		resolvedBy: text("resolved_by").references(() => user.id, {
			onDelete: "set null",
		}),
		resolvedAt: timestamp("resolved_at").notNull().defaultNow(),
		note: text("note"),
		revokedAt: timestamp("revoked_at"),
		revokedBy: text("revoked_by").references(() => user.id, {
			onDelete: "set null",
		}),
	},
	(table) => [
		uniqueIndex("community_legacy_resolutions_current_uidx")
			.on(table.communityId, table.kind, table.legacyId)
			.where(sql`${table.revokedAt} IS NULL`),
	],
);

/**
 * Cada relación del JSON del importador de comunidades (#495, `design.md`
 * R-1): `pending` (no se pudo aplicar; `reason` dice por qué) o `applied` (se
 * aplicó una vez y no se vuelve a aplicar). Solo IDs legacy e internos.
 */
export const communityLegacyRelations = pgTable(
	"community_legacy_relations",
	{
		id: text("id").primaryKey(),
		communityId: text("community_id")
			.notNull()
			.references(() => communities.id, { onDelete: "cascade" }),
		/** `member`, `admin`, `ode` o `post`. */
		kind: varchar("kind", { length: 20 }).notNull(),
		/** `legacy-procomun:user:<uid>` o el ID de Drupal del ODE o artículo. */
		legacyId: text("legacy_id").notNull(),
		legacySearchId: text("legacy_search_id"),
		status: varchar("status", { length: 20 }).notNull().default("pending"),
		reason: varchar("reason", { length: 40 }),
		/** Cuenta o recurso al que se aplicó. */
		targetId: text("target_id"),
		resolutionId: text("resolution_id").references(
			() => communityLegacyResolutions.id,
			{ onDelete: "set null" },
		),
		createdAt: timestamp("created_at").notNull().defaultNow(),
		updatedAt: timestamp("updated_at").notNull().defaultNow(),
		appliedAt: timestamp("applied_at"),
	},
	(table) => [
		unique("community_legacy_relations_key").on(
			table.communityId,
			table.kind,
			table.legacyId,
		),
		index("community_legacy_relations_status_reason_idx").on(
			table.status,
			table.reason,
		),
	],
);
