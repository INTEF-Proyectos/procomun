export {
	buildLegacyArticleDescription,
	isLegacyArticle,
	LEGACY_ARTICLE_RESOURCE_TYPE,
} from "./article.ts";
export { isLegacyCertified } from "./certified.ts";
export type {
	LegacyCommunityContentRef,
	LegacyCommunityJson,
	LegacyDrupalIdIndex,
	LegacyCommunityMappingResult,
	LegacyCommunityUserRef,
	MappedLegacyCommunity,
} from "./community.ts";
export {
	buildLegacyDrupalIdIndex,
	mapLegacyCommunity,
	parseLegacyCommunityContent,
	parseLegacyCommunityUsers,
	resolveLegacyCommunityId,
} from "./community.ts";
export type {
	CategorizacionEducativaInforme,
	EducationalImportResourceNote,
	LegacyEducationalCategoryMapping,
	LegacyEducationalCategoryRule,
} from "./educational-category-map.ts";
export {
	assertLegacyCategoryDestinations,
	LEGACY_EDUCATIONAL_CATEGORY_RULES,
	mapLegacyEducationalCategories,
	normalizeLegacyEducationalCategory,
	summarizeLegacyEducationalImport,
} from "./educational-category-map.ts";
export {
	DEFAULT_LEGACY_PROCOMUN_BASE_URL,
	IMPORT_SOURCE,
	type MapLegacyRecordOptions,
	mapLegacyRecord,
	resolveLegacyExternalId,
} from "./field-mapper.ts";
export type {
	LegacyItineraryJson,
	LegacyItineraryMappingResult,
	LegacyItineraryMetadata,
	LegacyItineraryResourceRef,
	MappedLegacyItinerary,
} from "./itinerary.ts";
export {
	cleanLegacyItineraryDescription,
	mapLegacyItinerary,
	resolveLegacyItineraryId,
} from "./itinerary.ts";
export { normalizeLanguage } from "./normalize-language.ts";
export type {
	LicenseCode,
	LicenseNormalizationResult,
} from "./normalize-license.ts";
export { normalizeLicense } from "./normalize-license.ts";
export type {
	LegacyEditorialStatus,
	LegacyPublicationStatus,
} from "./publication-status.ts";
export { resolveLegacyPublicationStatus } from "./publication-status.ts";
export { normalizeLegacyPublicatorEmail } from "./publicator-email.ts";
export type {
	ClassificationRule,
	LegacyResourceTypeClassification,
	LegacyResourceTypeInput,
	PendingReason,
} from "./resource-type-classifier.ts";
export {
	classifyLegacyResourceType,
	LEGACY_RESOURCE_TYPE_RULES,
	normalizeLegacyResourceTypeValue,
	repairMojibake,
} from "./resource-type-classifier.ts";
export type { ResourceTypeMappingResult } from "./resource-type-map.ts";
export { mapResourceType } from "./resource-type-map.ts";
export {
	ensureLegacyImportSystemUser,
	LEGACY_IMPORT_SYSTEM_USER_EMAIL,
	LEGACY_IMPORT_SYSTEM_USER_ID,
} from "./system-user.ts";
export type {
	LegacyOdeJson,
	LegacyRecordKind,
	MappedLegacyResource,
	MappingResult,
	MappingWarning,
} from "./types.ts";
export type {
	LegacyUserJson,
	LegacyUserProfile,
	LegacyUserRole,
	MappedLegacyUser,
} from "./users.ts";
export {
	LEGACY_USER_ID_PREFIX,
	mapLegacyRoles,
	mapLegacyUser,
} from "./users.ts";
