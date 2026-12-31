/**
 * Interfaz estable para todas las operaciones de datos del frontend.
 * Implementación actual: HttpApiClient (contra la API del servidor).
 */

import type {
	CollectionVisibility,
	EditorialStatus,
} from "@procomun/db/validation";
import type { RatingSummary } from "./types/social.ts";

export type { CollectionVisibility };

/**
 * Previsualización del .elpx que la API adjunta a cada recurso. El visor y la
 * miniatura son independientes (revisión de #471): un objeto no nulo no
 * implica que haya visor. El iframe de la ficha y «Ponlo en tu web» dependen
 * de `previewUrl`; la miniatura de la tarjeta, de `screenshotUrl` o
 * `thumbnailUrl`.
 */
export interface ElpxCardPreview {
	hash: string;
	/** Visor HTML del paquete (index.html). `null` si el paquete no lo trae. */
	previewUrl: string | null;
	/** Miniatura screenshot.png de eXeLearning 4 (#409), si el paquete la trae. */
	screenshotUrl?: string | null;
	/** Miniatura generada en el servidor (#470) para los paquetes sin imagen. */
	thumbnailUrl?: string | null;
}

export interface Resource {
	id: string;
	slug: string;
	title: string;
	description: string;
	language: string | null;
	license: string;
	resourceType: string;
	keywords: string | null;
	/** Palabras clave del catálogo (ADR-0042). */
	catalogKeywords?: CatalogKeyword[];
	author: string | null;
	otherAuthors?: string | null;
	publisher: string | null;
	thumbnailUrl?: string | null;
	editorialStatus: string;
	createdBy: string | null;
	createdByName: string | null;
	/** La cuenta creadora existe y no está dada de baja (#541). */
	createdByActive?: boolean;
	assignedCuratorId?: string | null;
	/** Sello «Validado» (#420): fecha y origen («review» o «legacy»). */
	validatedAt?: string | null;
	validationSource?: string | null;
	createdAt: string | number | Date | null;
	updatedAt: string | number | Date | null;
	deletedAt: unknown;
	subjects?: string[];
	levels?: string[];
	educationalAreas?: { categoryId: string; optionId: string | null }[];
	/** Áreas de conocimiento (#448), también las desactivadas que conserva. */
	knowledgeAreas?: ResourceKnowledgeArea[];
	/** Familias profesionales (#448); solo en recursos de FP. */
	professionalFamilies?: { id: string; label: string }[];
	mediaItems?: MediaItemRecord[];
	elpxPreview?: ElpxCardPreview | null;
	elpxFileUrl?: string | null;
	rating?: { average: number; count: number };
	favoriteCount?: number;
	featuredAt?: string | null;
	userScore?: number;
}

export interface ResourceListResult {
	data: Resource[];
	total: number;
	limit: number;
	offset: number;
}

/** Recursos propios por estado editorial (#530). */
export interface ResourceStatusCounts {
	draft: number;
	review: number;
	changes_requested: number;
	rejected: number;
	published: number;
	archived: number;
	total: number;
}

/** Filtros de «Mis recursos» (#530): los del buscador público más el estado. */
export interface MyResourcesOptions {
	status?: string;
	q?: string;
	limit?: number;
	offset?: number;
	resourceType?: string;
	tag?: string;
	educationalCategory?: string;
	educationalOption?: string;
	knowledgeAreas?: string[];
	professionalFamilies?: string[];
}

export interface MyResourcesResult extends ResourceListResult {
	statusCounts: ResourceStatusCounts;
}

/** Compact card used by related / same-author recommendation strips (ADR-0036). */
export interface RelatedResource {
	id: string;
	slug: string;
	title: string;
	description: string;
	resourceType: string;
	language: string | null;
	license: string;
	author: string | null;
	editorialStatus?: string;
	/** Sello «Validado» (#420). */
	validatedAt?: string | null;
	validationSource?: string | null;
	score: number;
	elpxPreview?: ElpxCardPreview | null;
	signals?: {
		sharedSubjects: number;
		sharedLevels: number;
		sameResourceType: boolean;
		sameLanguage: boolean;
		sharedKeywords: number;
		sameAuthor: boolean;
		collectionCooccurrence: number;
		ftsRank: number;
	};
}

export interface RelatedResourcesResult {
	data: RelatedResource[];
	sameAuthor: RelatedResource[];
	limit: number;
}

export interface UserRecord {
	id: string;
	email: string;
	name: string | null;
	bio: string | null;
	role: string;
	isActive: boolean;
	/** Último acceso autenticado (#717, #719). */
	lastLoginAt?: string | number | Date | null;
	createdAt?: string | number | Date | null;
	updatedAt?: string | number | Date | null;
}

/** Evento de actividad de una cuenta, en su ficha de administración (#719). */
export interface UserActivityRecord {
	id: string;
	type: string;
	description: string;
	resourceId: string | null;
	resourceTitle: string | null;
	resourceSlug: string | null;
	createdAt: string | number | Date;
}

/** Recurso asociado a una cuenta (creado por ella), para su ficha (#719). */
export interface UserResourceRecord {
	id: string;
	slug: string;
	title: string;
	resourceType: string;
	editorialStatus: string;
	createdAt: string | number | Date;
	updatedAt: string | number | Date;
}

/** Centro, localidad y redes del perfil propio (#533). Privados hasta #504. */
export type UserProfileDetails =
	import("@procomun/db/user-profile").ProfileDetails;

/** Perfil propio: la cuenta y sus datos ampliados. */
export interface MyProfile extends UserRecord {
	profile?: UserProfileDetails;
}

export interface MyProfileUpdate {
	name?: string;
	bio?: string | null;
	profile?: Partial<UserProfileDetails>;
}

/** Error de validación de un campo, como lo devuelve la API. */
export interface ProfileFieldError {
	field: string;
	code: string;
}

export interface CollectionRecord {
	language?: string | null;
	catalogKeywords?: CatalogKeyword[];
	knowledgeAreas?: ResourceKnowledgeArea[];
	educationalAreas?: Resource["educationalAreas"];
	id: string;
	slug: string;
	title: string;
	description: string;
	coverImageUrl?: string | null;
	editorialStatus: string;
	/** #613: solo `public` y `published` sale al público. */
	visibility?: CollectionVisibility;
	curatorId: string;
	curatorName?: string | null;
	/** #646: la cuenta tiene ficha pública (`/autor/…`); si no, sin enlace. */
	curatorHasProfile?: boolean;
	resourceCount?: number;
	isOrdered?: number;
	createdAt?: string | number | Date | null;
	updatedAt?: string | number | Date | null;
}

export interface CollectionResourceRecord {
	resourceId: string;
	position: number;
	title: string;
	slug: string;
	description: string;
	resourceType: string;
	language: string | null;
	license: string;
	author: string | null;
	createdBy?: string | null;
	createdByName?: string | null;
	/** La cuenta creadora existe y no está dada de baja (#541). */
	createdByActive?: boolean;
	editorialStatus: string;
	/** Sello «Validado» (#420). */
	validatedAt?: string | null;
	validationSource?: string | null;
	thumbnailUrl?: string | null;
	elpxPreview?: ElpxCardPreview | null;
}

export interface CollectionDetailRecord extends CollectionRecord {
	viewCount: number;
	resources: CollectionResourceRecord[];
}

/** Tarjeta de colección relacionada (#610). */
export interface RelatedCollection extends CollectionRecord {
	viewCount?: number;
	/** Parecida a la actual o relleno con las más visitadas. */
	reason: "similar" | "popular";
}

export interface RelatedCollectionsResult {
	data: RelatedCollection[];
	sameAuthor: RelatedCollection[];
	limit: number;
}

export interface TaxonomyRecord {
	id: string;
	slug: string;
	name: string;
	type: string;
	parentId?: string | null;
	createdAt?: string | number | Date | null;
	updatedAt?: string | number | Date | null;
}

/** Palabra clave del catálogo controlado (ADR-0042 / #384). */
export interface CatalogKeyword {
	id: string;
	slug: string;
	label: string;
}

export interface KeywordSuggestion extends CatalogKeyword {
	/** `tag`: etiqueta libre anterior (solo en el filtro del buscador). */
	match: "label" | "alias" | "tag";
}

/** Palabra clave en la pantalla de gestión del catálogo (#721). */
export interface AdminCatalogKeyword {
	id: string;
	slug: string;
	label: string;
	aliases: string[];
	retired: boolean;
	resources: number;
	collections: number;
	communities: number;
	synonyms: number;
}

export interface CatalogKeywordUpdate {
	label?: string;
	aliases?: string[];
	retired?: boolean;
}

/** Área de conocimiento del catálogo (#448, ADR-0045). */
export interface KnowledgeAreaRecord {
	id: string;
	label: string;
	description: string | null;
	blockId: string;
	position: number;
	active: boolean;
	usageCount: number;
}

/** Catálogo completo para el panel: bloques y familias son listas cerradas. */
export interface KnowledgeAreaCatalog {
	blocks: Array<{ id: string; label: string }>;
	areas: KnowledgeAreaRecord[];
	professionalFamilies: Array<{ id: string; label: string }>;
}

export interface KnowledgeAreaInput {
	label?: string;
	description?: string | null;
	blockId?: string;
	active?: boolean;
}

/** Área asociada a un recurso. `active: false` = desactivada en el catálogo. */
export interface ResourceKnowledgeArea {
	id: string;
	label: string;
	blockId: string;
	active: boolean;
}

/**
 * Catálogo público (`GET /api/v1/knowledge-areas`) para los formularios y el
 * buscador: incluye las áreas desactivadas, marcadas con `active: false`.
 */
export interface PublicKnowledgeAreaCatalog {
	blocks: Array<{ id: string; label: string }>;
	areas: ResourceKnowledgeArea[];
	professionalFamilies: Array<{ id: string; label: string }>;
}

/** Atomized educational tag (ADR-0034 / #76 / #310). */
/** Datos públicos de la cuenta que publica (#458): sin correo ni rol. */
export interface PublicAuthor {
	id: string;
	name: string | null;
	image: string | null;
}

export interface TagRecord {
	id: string;
	slug: string;
	label: string;
	description: string | null;
	usageCount: number;
	/** Colecciones que la usan; solo lo devuelve el listado del panel (#623). */
	collectionCount?: number;
	canonicalTagId: string | null;
	createdAt?: string | number | Date | null;
	updatedAt?: string | number | Date | null;
}

export interface PaginatedResult<T> {
	data: T[];
	total: number;
	limit: number;
	offset: number;
}

export interface ReportRecord {
	id: string;
	/** Una denuncia apunta a un recurso o a una colección (#539). */
	resourceId: string | null;
	resourceTitle?: string | null;
	resourceSlug?: string | null;
	collectionId?: string | null;
	collectionTitle?: string | null;
	collectionSlug?: string | null;
	/** Estado editorial de la colección: solo la publicada tiene ficha pública. */
	collectionStatus?: string | null;
	reporterId?: string | null;
	reporterName?: string | null;
	reason: string;
	description?: string | null;
	status: string;
	moderatorId?: string | null;
	resolution?: string | null;
	actionTaken?: string | null;
	createdAt: string;
	updatedAt: string;
	resolvedAt?: string | null;
}

/** Informes de administración (#717). */
export interface ResourceReportRow {
	id: string;
	slug: string;
	title: string;
	license: string;
	resourceType: string;
	editorialStatus: string;
	createdAt: string;
	viewCount: number;
	lastViewedAt: string | null;
	visitsInRange: number | null;
}

export interface UserRegistrationReportRow {
	id: string;
	name: string | null;
	role: string;
	createdAt: string;
	lastLoginAt: string | null;
}

export interface UserLastAccessReportRow {
	id: string;
	name: string | null;
	role: string;
	lastLoginAt: string;
}

export interface MostActiveUserReportRow {
	id: string;
	name: string | null;
	role: string;
	activityCount: number;
	lastActivityAt: string;
}

export interface AccountRemovalReportRow {
	id: string;
	userId: string;
	requestedAt: string;
	purgedAt: string | null;
	origin: string;
	caseReference: string | null;
	resourcesChoice: string | null;
	attributionWithdrawalRequested: boolean;
}

/** Resource counts (#774): all editorial states, total and per state. */
export interface ResourceCounts {
	total: number;
	byStatus: Record<EditorialStatus, number>;
}

export interface TagResourceCountRow extends ResourceCounts {
	id: string;
	slug: string;
	label: string;
}

export interface CollectionResourceCountRow extends ResourceCounts {
	id: string;
	slug: string;
	title: string;
	visibility: string;
	editorialStatus: string;
}

/** Community report (#773): published resources linked in the period. */
export interface CommunityReportRow {
	id: string;
	slug: string;
	title: string;
	visibility: string;
	status: string;
	publishedResources: number;
}

export interface ResourceTypeCountRow extends ResourceCounts {
	/** Stored type; `null` for resources without one. */
	resourceType: string | null;
}

export type ResourceCountSort = "total" | "published" | "name";

export type AnalyticsReportKind =
	| "resources"
	| "registrations"
	| "last-access"
	| "most-active"
	| "removals"
	| "communities"
	| "tag-counts"
	| "collection-counts"
	| "type-counts";

export interface AnalyticsFilters {
	from?: string;
	to?: string;
	/** Only the tag and collection count reports sort (#774). */
	sort?: ResourceCountSort;
	limit?: number;
	offset?: number;
}

export interface ResourceReportFilters extends AnalyticsFilters {
	license?: string;
	tag?: string;
	collectionId?: string;
	resourceType?: string;
}

export interface MediaItemRecord {
	id: string;
	resourceId: string;
	type: string;
	mimeType?: string | null;
	url: string;
	fileSize?: number | null;
	filename?: string | null;
	isPrimary: number;
}

export interface UploadSessionRecord {
	id: string;
	resourceId: string;
	ownerId: string;
	mediaItemId?: string | null;
	status: string;
	originalFilename: string;
	mimeType?: string | null;
	storageKey: string;
	publicUrl?: string | null;
	checksumAlgorithm?: string | null;
	finalChecksum?: string | null;
	errorCode?: string | null;
	errorMessage?: string | null;
	declaredSize?: number | null;
	receivedBytes: number;
	expiresAt?: string | number | Date | null;
	completedAt?: string | number | Date | null;
	cancelledAt?: string | number | Date | null;
	createdAt?: string | number | Date | null;
	updatedAt?: string | number | Date | null;
}

export interface ElpxProjectInfo {
	id: string;
	hash: string;
	hasPreview: boolean;
	previewUrl: string | null;
	elpxFileUrl: string | null;
	metadata: {
		title: string;
		description: string;
		author: string;
		license: string;
		language: string;
		learningResourceType: string;
		/** Estilo de eXeLearning del paquete (#653); vacío en paquetes antiguos. */
		theme?: string;
	} | null;
	originalFilename: string;
	version: number;
	createdAt: string | number | Date | null;
}

export interface UploadConfig {
	maxFileSizeBytes: number;
	maxFilesPerBatch: number;
	maxConcurrentPerUser: number;
	chunkSizeBytes: number;
	sessionTtlMs: number;
	allowedMimeTypes: string[];
	allowedExtensions: string[];
	/** Solo servidor: no se expone al cliente vía /api/admin/uploads/config. */
	storageDir?: string;
}

export interface SessionUser {
	id: string;
	email: string;
	name: string;
	role: string;
	/** Idioma de los correos de la cuenta (#570), uno de es, en, ca, gl, eu. */
	language?: string;
}

export interface SessionData {
	user: SessionUser;
}

export interface ApiTokenRecord {
	id: string;
	name: string;
	tokenPrefix: string;
	lastUsedAt: string | null;
	expiresAt: string | null;
	revokedAt: string | null;
	requestCount: number;
	createdAt: string;
	token?: string;
	user?: {
		id: string;
		name: string | null;
		email: string;
	};
}

export interface ApiTokenStats {
	activeCount: number;
	revokedCount: number;
	totalRequests: number;
}

export interface AppConfig {
	exelearningEditorAvailable?: boolean;
	oidcEnabled: boolean;
	oidcEndSessionUrl: string | null;
	emailVerificationRequired: boolean;
	/** URL del banco multimedia externo (#569); `null` si no está configurada. */
	mediaBankUrl?: string | null;
	/** Hay transporte de correo; sin él se esconde la recuperación (#551). */
	emailDeliveryEnabled: boolean;
}

export interface BadgeConfig {
	novedadDays: number;
	destacadoMinRatings: number;
	destacadoMinAvg: number;
	destacadoMinFavorites: number;
}

export type AnnouncementVariant = "info" | "warning" | "maintenance";

/** Aviso configurable de la portada (#720). */
export interface AnnouncementConfig {
	enabled: boolean;
	title: string;
	message: string;
	variant: AnnouncementVariant;
}

/** Published question of the help page (#807). Plain text. */
export interface FaqEntry {
	id: string;
	question: string;
	answer: string;
}

export interface AdminFaqEntry extends FaqEntry {
	published: boolean;
}

export interface SignInResult {
	ok: boolean;
	error?: string;
	/** Código de better-auth, p. ej. `BANNED_USER` para una cuenta bloqueada. */
	code?: string;
	redirectUrl?: string;
}

/** #570: resultado de guardar el idioma de los correos en la cuenta. */
export interface UpdateLanguageResult {
	ok: boolean;
	error?: string;
}

export interface CreateResourceInput {
	title: string;
	description: string;
	language: string;
	license: string;
	resourceType: string;
	author?: string;
	otherAuthors?: string;
	keywords?: string;
	publisher?: string;
	subjects?: string[];
	levels?: string[];
	/** Ids del catálogo; van en el mismo alta o edición (guardado atómico). */
	keywordIds?: string[];
	educationalAreas?: { categoryId: string; optionId: string | null }[];
	/** Áreas de conocimiento (#448): como máximo 3. */
	knowledgeAreaIds?: string[];
	/** Familias profesionales (#448): solo con Formación Profesional. */
	professionalFamilyIds?: string[];
}

export type UpdateResourceInput = Partial<CreateResourceInput>;

/** Entrada del historial editorial o comentario del hilo privado (#496). */
export interface EditorialTimelineEntry {
	type: "event" | "comment";
	id: string;
	actorId: string | null;
	actorRole: string | null;
	createdAt: string;
	// Evento
	action?: string;
	fromStatus?: string;
	toStatus?: string;
	reason?: string | null;
	details?: unknown;
	// Comentario
	aspect?: string | null;
	body?: string;
	statusAtTime?: string | null;
}

/** Vista del flujo de revisión de un recurso (#496). */
export interface EditorialReview {
	status: string;
	assignedCuratorId: string | null;
	validated: boolean;
	validatedAt: string | null;
	allowedActions: Array<{
		action: string;
		to: string;
		reason: "required" | "optional" | "none";
		checklist: boolean;
	}>;
	timeline: EditorialTimelineEntry[];
}

/** Comentario del hilo privado de revisión (#496). */
export interface ReviewCommentRecord {
	id: string;
	resourceId: string;
	authorId: string | null;
	authorRole: string | null;
	aspect: string | null;
	body: string;
	statusAtTime: string | null;
	createdAt: string;
}

/** Filtros del listado de recursos del panel (#718). */
export interface AdminResourceListOptions {
	q?: string;
	limit?: number;
	offset?: number;
	status?: string;
	/** Published with the «Validado» seal, or everything else (#806). */
	validation?: "validated" | "not_validated";
	resourceType?: string;
	language?: string;
	license?: string;
	authorEmail?: string;
	createdFrom?: string;
	createdTo?: string;
}

/** Lista de comprobación de la aprobación editorial (#496). */
export interface ReviewChecklistInput {
	metadata: boolean;
	license: boolean;
	accessibility: boolean;
}

/** Resultado por recurso de un cambio de estado masivo (#718). */
export interface BulkStatusResultItem {
	id: string;
	ok: boolean;
	status?: string;
	error?: string;
	details?: { field: string; message: string }[];
}

export interface BulkStatusResult {
	results: BulkStatusResultItem[];
	succeeded: number;
	failed: number;
}

/** Resultado por recurso de un borrado masivo (#718). */
export interface BulkDeleteResultItem {
	id: string;
	ok: boolean;
	error?: string;
}

export interface BulkDeleteResult {
	results: BulkDeleteResultItem[];
	succeeded: number;
	failed: number;
}

export interface ApiClient {
	// Public
	listResources(opts?: {
		q?: string;
		limit?: number;
		offset?: number;
		resourceType?: string;
		language?: string;
		license?: string;
		tag?: string;
		educationalCategory?: string;
		educationalOption?: string;
		knowledgeAreas?: string[];
		professionalFamilies?: string[];
		/** Orden de una búsqueda (#851): por fecha si no se indica. */
		sort?: "relevance" | "recent";
	}): Promise<ResourceListResult>;
	getKnowledgeAreaCatalog(): Promise<PublicKnowledgeAreaCatalog>;
	getResourceBySlug(slug: string): Promise<Resource | null>;
	getRelatedResources(
		slug: string,
		opts?: { limit?: number },
	): Promise<RelatedResourcesResult>;
	listPublicTags(opts?: {
		q?: string;
		limit?: number;
		offset?: number;
	}): Promise<PaginatedResult<TagRecord>>;
	listPopularTags(limit?: number): Promise<TagRecord[]>;
	searchKeywords(
		query: string,
		includeTags?: boolean,
	): Promise<KeywordSuggestion[]>;
	createCatalogKeyword(input: { label: string; aliases: string[] }): Promise<{
		status: number;
		error?: string;
		keyword?: CatalogKeyword;
	}>;
	// Gestión del catálogo en el panel (#721). Modificar, fusionar, retirar y
	// borrar es solo de administración; la API lo comprueba.
	listAdminCatalogKeywords(): Promise<AdminCatalogKeyword[]>;
	updateAdminCatalogKeyword(
		id: string,
		input: CatalogKeywordUpdate,
	): Promise<AdminCatalogKeyword>;
	mergeAdminCatalogKeywords(
		sourceId: string,
		targetId: string,
	): Promise<{ target: AdminCatalogKeyword; reassigned: number }>;
	deleteAdminCatalogKeyword(id: string): Promise<void>;
	/** Ficha pública de quien publica (#458); null si no existe. */
	getPublicAuthor(
		id: string,
		opts?: { limit?: number; offset?: number },
	): Promise<(PaginatedResult<Resource> & { author: PublicAuthor }) | null>;
	/** Colecciones publicadas de las que la cuenta es propietaria (#605). */
	listPublicAuthorCollections(
		id: string,
		opts?: { limit?: number; offset?: number },
	): Promise<PaginatedResult<CollectionRecord>>;
	getPublicTagBySlug(slug: string): Promise<TagRecord | null>;
	listPublicTagResources(
		slug: string,
		opts?: { limit?: number; offset?: number },
	): Promise<PaginatedResult<Resource> & { tag: TagRecord }>;
	listPublicCollections(opts?: {
		q?: string;
		limit?: number;
		offset?: number;
		language?: string;
		tag?: string;
		knowledgeAreas?: string[];
		educationalCategory?: string;
		educationalOption?: string;
	}): Promise<PaginatedResult<CollectionRecord>>;
	getPublicCollectionBySlug(
		slug: string,
	): Promise<CollectionDetailRecord | null>;
	/** Colecciones relacionadas de la ficha de colección (#610). */
	getRelatedCollections(slug: string): Promise<RelatedCollectionsResult>;
	getConfig(): Promise<AppConfig>;
	getPlatformStats(): Promise<{ users: number }>;

	// Auth
	getSession(): Promise<SessionData | null>;
	signUp(
		name: string,
		email: string,
		password: string,
		callbackURL?: string,
		language?: string,
	): Promise<SignInResult>;
	signIn(email: string, password: string): Promise<SignInResult>;
	/** #531: respuesta genérica, exista o no una cuenta con ese correo. */
	requestPasswordReset(email: string): Promise<SignInResult>;
	resetPassword(token: string, newPassword: string): Promise<SignInResult>;
	/** #532: cierra las demás sesiones al cambiarla. */
	changePassword(
		currentPassword: string,
		newPassword: string,
	): Promise<SignInResult>;
	/** #532: no cambia al momento; hay que verificar el correo nuevo. */
	changeEmail(newEmail: string): Promise<SignInResult>;
	/** #532: false en las cuentas solo de acceso institucional (OIDC). */
	hasPasswordAccount(): Promise<boolean>;
	signInOidc(returnPath?: string, language?: string): Promise<SignInResult>;
	/** #570: guarda en la cuenta el idioma de la interfaz. */
	updateLanguage(language: string): Promise<UpdateLanguageResult>;
	signOut(): Promise<void>;

	// Admin
	listAdminResources(
		opts?: AdminResourceListOptions,
	): Promise<ResourceListResult>;
	getResourceById(id: string): Promise<Resource | null>;
	listResourceMediaItems(id: string): Promise<MediaItemRecord[]>;
	listResourceUploads(id: string): Promise<UploadSessionRecord[]>;
	createDraftResource(): Promise<{ id: string; slug: string }>;
	createResource(
		data: CreateResourceInput,
	): Promise<{ id: string; slug: string }>;
	updateResource(
		id: string,
		data: UpdateResourceInput,
	): Promise<{
		ok: boolean;
		error?: string;
		details?: { field: string; message: string }[];
	}>;
	updateResourceStatus(
		id: string,
		status: string,
		options?: {
			reason?: string;
			checklist?: ReviewChecklistInput;
		},
	): Promise<{ id: string; status: string }>;
	/** Cambio de estado en lote (#718): mismo ciclo de vida, permiso por recurso. */
	bulkUpdateResourceStatus(input: {
		ids: string[];
		status: string;
		reason?: string;
		checklist?: ReviewChecklistInput;
	}): Promise<BulkStatusResult>;
	/** Borrado en lote (#718): reporta cada recurso y no aborta el resto. */
	bulkDeleteResources(ids: string[]): Promise<BulkDeleteResult>;
	/** Hilo editorial privado del recurso (#496). */
	getEditorialReview(id: string): Promise<EditorialReview>;
	addReviewComment(
		id: string,
		input: { body: string; aspect?: string },
	): Promise<ReviewCommentRecord>;
	deleteResource(id: string): Promise<void>;
	getUploadConfig(): Promise<UploadConfig>;
	cancelUpload(id: string): Promise<{ id: string; cancelled: boolean }>;
	deleteMediaItem(
		resourceId: string,
		mediaItemId: string,
	): Promise<{ id: string; deleted: boolean }>;
	getElpxProject(resourceId: string): Promise<ElpxProjectInfo | null>;
	/** Estilos de eXeLearning aplicables al paquete generado (#653). */
	getElpxThemes(): Promise<{ name: string; title: string }[]>;
	generateElpx(
		resourceId: string,
		theme?: string,
	): Promise<{
		ok: boolean;
		elpxHash: string;
		hasPreview: boolean;
		previewUrl: string | null;
		elpxFileUrl: string | null;
	}>;

	listUsers(opts?: {
		q?: string;
		role?: string;
		/** #719: cuenta activa o bloqueada. */
		status?: "active" | "blocked";
		limit?: number;
		offset?: number;
	}): Promise<PaginatedResult<UserRecord>>;
	getUserById(id: string): Promise<UserRecord | null>;
	listUserActivity(
		id: string,
		opts?: { limit?: number; offset?: number },
	): Promise<PaginatedResult<UserActivityRecord>>;
	listUserResources(
		id: string,
		opts?: { limit?: number; offset?: number },
	): Promise<PaginatedResult<UserResourceRecord>>;
	createUser(data: {
		name?: string;
		email: string;
		password: string;
		role?: string;
	}): Promise<{
		ok: boolean;
		id?: string;
		error?: string;
		details?: { field: string; message: string }[];
	}>;
	updateUser(
		id: string,
		data: Partial<Pick<UserRecord, "name" | "bio" | "role" | "isActive">>,
	): Promise<{ ok: boolean; error?: string }>;
	deleteUser(id: string): Promise<{ ok: boolean; error?: string }>;

	listCollections(opts?: {
		q?: string;
		limit?: number;
		offset?: number;
	}): Promise<PaginatedResult<CollectionRecord>>;
	getCollectionById(id: string): Promise<CollectionRecord | null>;
	listCollectionResources(
		collectionId: string,
	): Promise<CollectionResourceRecord[]>;
	createCollection(data: {
		title: string;
		description: string;
		coverImageUrl?: string | null;
		editorialStatus?: string;
		visibility?: CollectionVisibility;
		isOrdered?: boolean;
		language?: string | null;
		educationalAreas?: { categoryId: string; optionId: string | null }[];
		keywordIds?: string[];
		knowledgeAreaIds?: string[];
	}): Promise<{ id: string; slug: string }>;
	updateCollection(
		id: string,
		data: Partial<{
			title: string;
			description: string;
			coverImageUrl: string | null;
			editorialStatus: string;
			visibility: CollectionVisibility;
			isOrdered: boolean;
			language: string | null;
			keywordIds: string[];
			knowledgeAreaIds: string[];
			educationalAreas: { categoryId: string; optionId: string | null }[];
		}>,
	): Promise<{
		ok: boolean;
		error?: string;
		details?: { field: string; message: string }[];
	}>;
	deleteCollection(id: string): Promise<void>;
	addResourceToCollection(
		collectionId: string,
		resourceId: string,
	): Promise<{ ok: boolean }>;
	removeResourceFromCollection(
		collectionId: string,
		resourceId: string,
	): Promise<{ ok: boolean }>;
	reorderCollectionResource(
		collectionId: string,
		resourceId: string,
		direction: "up" | "down",
	): Promise<{ ok: boolean; error?: string }>;

	listTaxonomies(opts?: {
		q?: string;
		type?: string;
		limit?: number;
		offset?: number;
	}): Promise<PaginatedResult<TaxonomyRecord>>;
	getTaxonomyById(id: string): Promise<TaxonomyRecord | null>;
	createTaxonomy(data: {
		name: string;
		slug?: string;
		type?: string;
		parentId?: string | null;
	}): Promise<{ id: string; slug: string }>;
	updateTaxonomy(
		id: string,
		data: Partial<{
			name: string;
			slug: string;
			type: string;
			parentId: string | null;
		}>,
	): Promise<{
		ok: boolean;
		error?: string;
		details?: { field: string; message: string }[];
	}>;
	deleteTaxonomy(id: string): Promise<void>;

	// Áreas de conocimiento (#448). Lanzan `{ error }` si el servidor rechaza.
	listAdminKnowledgeAreas(): Promise<KnowledgeAreaCatalog>;
	createAdminKnowledgeArea(
		input: KnowledgeAreaInput & { label: string; blockId: string },
	): Promise<KnowledgeAreaRecord>;
	updateAdminKnowledgeArea(
		id: string,
		input: KnowledgeAreaInput,
	): Promise<KnowledgeAreaRecord>;

	// Tags admin (#76 / #310)
	listAdminTags(opts?: {
		q?: string;
		limit?: number;
		offset?: number;
	}): Promise<PaginatedResult<TagRecord>>;
	updateAdminTag(
		id: string,
		data: { label?: string; description?: string | null },
	): Promise<TagRecord>;
	deleteAdminTag(id: string, reassignTo?: string): Promise<void>;
	mergeAdminTags(
		sourceId: string,
		targetId: string,
	): Promise<{ target: TagRecord; reassigned: number }>;
	migrateKeywordsToTags(): Promise<{
		resourcesProcessed: number;
		tagsCreated: number;
		linksCreated: number;
	}>;
	listSimilarAdminTags(id: string): Promise<TagRecord[]>;

	// Social
	getResourceRatings(
		slug: string,
	): Promise<RatingSummary & { userScore?: number | null }>;
	submitRating(
		slug: string,
		score: number,
	): Promise<{
		resourceId: string;
		userId: string;
		score: number;
		createdAt: string;
	}>;
	getCollectionRatings(slug: string): Promise<
		Omit<RatingSummary, "resourceId"> & {
			collectionId: string;
			userScore: number | null;
		}
	>;
	submitCollectionRating(
		slug: string,
		score: number,
	): Promise<{ score: number }>;
	toggleFavorite(slug: string): Promise<{ favorited: boolean; count: number }>;
	getUserFavorites(opts?: {
		limit?: number;
		offset?: number;
	}): Promise<PaginatedResult<Resource>>;
	getUserRatings(opts?: {
		limit?: number;
		offset?: number;
	}): Promise<PaginatedResult<Resource>>;
	/** «Mis recursos» (#530): todos los propios, en cualquier estado. */
	listMyResources(opts?: MyResourcesOptions): Promise<MyResourcesResult>;
	getUserDashboard(): Promise<{
		draftCount: number;
		publishedCount: number;
		reviewCount?: number;
		archivedCount?: number;
		changesRequestedCount?: number;
		rejectedCount?: number;
		resourceCount?: number;
		favoriteCount: number;
		ratingCount?: number;
	}>;
	getMyProfile(): Promise<MyProfile | null>;
	updateMyProfile(data: MyProfileUpdate): Promise<{
		ok: boolean;
		error?: string;
		fieldErrors?: ProfileFieldError[];
	}>;
	getUserActivity(opts?: {
		limit?: number;
		offset?: number;
	}): Promise<PaginatedResult<import("./types/user-extended.ts").ActivityItem>>;
	trackDownload(slug: string, format?: string): Promise<{ count: number }>;
	/** Una visita por sesión al abrir la vista previa (ADR-0044). */
	trackResourceView(
		slug: string,
		sessionId: string,
	): Promise<{ viewCount: number }>;
	trackCollectionView(
		slug: string,
		sessionId: string,
	): Promise<{ viewCount: number }>;
	getResourceStats(slug: string): Promise<{
		downloadCount: number;
		exportCounts: { scorm: number; ims: number; web: number; epub: number };
		favoriteCount: number;
		ratingAvg: number;
		ratingCount: number;
		userFavorited: boolean;
		viewCount?: number;
	}>;
	reportResource(
		slug: string,
		reason: string,
		description?: string,
	): Promise<{ id: string }>;
	reportCollection(
		slug: string,
		reason: string,
		description?: string,
	): Promise<{ id: string }>;

	// Admin Reports
	listReports(opts?: {
		status?: string;
		reason?: string;
		resourceId?: string;
		collectionId?: string;
		limit?: number;
		offset?: number;
	}): Promise<PaginatedResult<ReportRecord>>;
	getReportById(id: string): Promise<ReportRecord | null>;
	updateReport(
		id: string,
		data: { status?: string; resolution?: string; actionTaken?: string },
	): Promise<ReportRecord>;

	// Admin analytics reports (#717)
	listResourceReport(
		opts?: ResourceReportFilters,
	): Promise<PaginatedResult<ResourceReportRow>>;
	listTagResourceCountReport(
		opts?: AnalyticsFilters,
	): Promise<PaginatedResult<TagResourceCountRow>>;
	listCollectionResourceCountReport(
		opts?: AnalyticsFilters,
	): Promise<PaginatedResult<CollectionResourceCountRow>>;
	getResourceTypeCountReport(
		opts?: AnalyticsFilters,
	): Promise<{ data: ResourceTypeCountRow[]; totals: ResourceCounts }>;
	listUserRegistrationsReport(
		opts?: AnalyticsFilters,
	): Promise<PaginatedResult<UserRegistrationReportRow>>;
	listUserLastAccessReport(
		opts?: AnalyticsFilters,
	): Promise<PaginatedResult<UserLastAccessReportRow>>;
	listMostActiveUsersReport(
		opts?: AnalyticsFilters,
	): Promise<PaginatedResult<MostActiveUserReportRow>>;
	listAccountRemovalsReport(
		opts?: AnalyticsFilters,
	): Promise<PaginatedResult<AccountRemovalReportRow>>;
	listCommunityReport(
		opts?: AnalyticsFilters,
	): Promise<PaginatedResult<CommunityReportRow>>;
	exportAnalyticsReport(
		kind: AnalyticsReportKind,
		opts?: ResourceReportFilters,
	): Promise<{ filename: string; csv: string }>;

	// Badges / Settings
	getBadgeConfig(): Promise<BadgeConfig>;
	getAnnouncement(): Promise<AnnouncementConfig>;
	getSettings(): Promise<Record<string, string>>;
	updateSettings(
		settings: Record<string, string>,
	): Promise<Record<string, string>>;

	// Frequently asked questions (#807)
	listFaq(): Promise<FaqEntry[]>;
	listAdminFaq(): Promise<AdminFaqEntry[]>;
	createFaqEntry(input: Omit<AdminFaqEntry, "id">): Promise<AdminFaqEntry>;
	updateFaqEntry(
		id: string,
		changes: Partial<Omit<AdminFaqEntry, "id">>,
	): Promise<AdminFaqEntry>;
	reorderFaq(ids: string[]): Promise<AdminFaqEntry[]>;
	deleteFaqEntry(id: string): Promise<void>;

	// API Tokens (User)
	listApiTokens(): Promise<ApiTokenRecord[]>;
	createApiToken(name: string, expiresAt?: string): Promise<ApiTokenRecord>;
	revokeApiToken(id: string): Promise<void>;

	// API Tokens (Admin)
	listAllApiTokens(filters?: {
		userId?: string;
		status?: "active" | "revoked" | "expired";
	}): Promise<ApiTokenRecord[]>;
	revokeApiTokenAdmin(id: string): Promise<void>;
	getGlobalApiTokenStats(): Promise<ApiTokenStats>;

	// Dev
	seedResources(
		count: number,
		clean?: boolean,
	): Promise<{ count: number; durationMs: number }>;
}
