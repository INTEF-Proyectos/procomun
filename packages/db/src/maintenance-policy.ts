/**
 * Política de mantenimiento de recursos y cuentas (#664).
 *
 * Funciones puras y con el reloj como dato: los límites exactos (12 meses sin
 * visitas, 90 días de borrador y 6 meses de cuenta inactiva) se prueban sin
 * tocar la base ni esperar. La orquestación y las consultas viven en
 * `packages/db/src/repository/maintenance.ts` y en la API.
 */

export const MAINTENANCE_POLICY = {
	/** Regla 1: un recurso publicado sin visitas válidas pasa a borrador. */
	resourceInactivityMonths: 12,
	/** Regla 2: plazo para republicar un recurso retirado automáticamente. */
	withdrawnDraftGraceDays: 90,
	/** Regla 3: plazo de un borrador que nunca se publicó. */
	neverPublishedDraftGraceDays: 90,
	/** Regla 4: una cuenta sin accesos ni recursos se puede dar de baja. */
	accountInactivityMonths: 6,
	/** Aviso por correo antes de la baja automática de la cuenta. */
	accountNoticeDays: 30,
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Suma (o resta) meses de calendario en UTC. */
export function shiftMonths(date: Date, months: number): Date {
	const shifted = new Date(date);
	shifted.setUTCMonth(shifted.getUTCMonth() + months);
	return shifted;
}

/** Suma (o resta) días exactos de 24 h en UTC. */
export function addDays(date: Date, days: number): Date {
	return new Date(date.getTime() + days * DAY_MS);
}

/**
 * Fecha de puesta en producción a partir de la configuración. Acepta
 * `YYYY-MM-DD` (medianoche UTC) o una fecha ISO completa. Vacía o inválida,
 * `null`: sin referencia no se retira nada por inactividad.
 */
export function parseLaunchDate(value: string | null | undefined): Date | null {
	const trimmed = value?.trim();
	if (!trimmed) return null;
	const date = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
		? new Date(`${trimmed}T00:00:00.000Z`)
		: new Date(trimmed);
	return Number.isNaN(date.getTime()) ? null : date;
}

/** El mayor de los valores no nulos (null si no hay ninguno). */
function latest(...dates: Array<Date | null | undefined>): Date | null {
	let result: Date | null = null;
	for (const date of dates) {
		if (date && (!result || date.getTime() > result.getTime())) result = date;
	}
	return result;
}

/**
 * Última referencia de actividad de un recurso: la visita válida más reciente
 * o, en su defecto, la última publicación. Sin ninguna de las dos (recursos
 * importados sin histórico) se usa la puesta en producción.
 */
export function resourceActivityReference(input: {
	lastViewedAt?: Date | null;
	publishedAt?: Date | null;
	launchDate?: Date | null;
}): Date | null {
	const known = latest(input.lastViewedAt, input.publishedAt);
	return known ?? input.launchDate ?? null;
}

/**
 * Regla 1: ¿ha pasado un plazo completo sin actividad? A los 12 meses justos
 * ya se retira (el recurso «completa 12 meses sin visitas»). Sin referencia,
 * nunca.
 */
export function isResourceInactive(input: {
	lastViewedAt?: Date | null;
	publishedAt?: Date | null;
	launchDate?: Date | null;
	now: Date;
	inactivityMonths?: number;
}): boolean {
	const reference = resourceActivityReference(input);
	if (!reference) return false;
	const cutoff = shiftMonths(
		input.now,
		-(input.inactivityMonths ?? MAINTENANCE_POLICY.resourceInactivityMonths),
	);
	return reference.getTime() <= cutoff.getTime();
}

/**
 * Fecha límite de eliminación de un recurso retirado automáticamente: 90 días
 * desde la retirada o, si el aviso al titular salió más tarde, desde el aviso.
 * Un aviso tardío no acorta el plazo anunciado. Sin aviso enviado no hay
 * fecha: no se elimina un recurso que su titular no sabe que va a perderse.
 */
export function withdrawalDeletionDeadline(input: {
	autoWithdrawnAt: Date;
	notifiedAt?: Date | null;
	graceDays?: number;
}): Date | null {
	if (!input.notifiedAt) return null;
	const from = Math.max(
		input.autoWithdrawnAt.getTime(),
		input.notifiedAt.getTime(),
	);
	return addDays(
		new Date(from),
		input.graceDays ?? MAINTENANCE_POLICY.withdrawnDraftGraceDays,
	);
}

/** Regla 2: el borrador retirado automáticamente cumple sus 90 días con aviso. */
export function isAutoWithdrawnDraftExpired(input: {
	autoWithdrawnAt: Date;
	/** Aviso al titular: sin él no se elimina nada. */
	notifiedAt?: Date | null;
	/** Una republicación posterior saca el recurso de la eliminación. */
	publishedAt?: Date | null;
	now: Date;
	graceDays?: number;
}): boolean {
	if (
		input.publishedAt &&
		input.publishedAt.getTime() > input.autoWithdrawnAt.getTime()
	) {
		return false;
	}
	const deadline = withdrawalDeletionDeadline({
		autoWithdrawnAt: input.autoWithdrawnAt,
		notifiedAt: input.notifiedAt,
		graceDays: input.graceDays,
	});
	if (!deadline) return false;
	return input.now.getTime() >= deadline.getTime();
}

/**
 * Regla 3: un borrador que nunca se publicó se elimina 90 días después de su
 * creación. Los que alguna vez se publicaron (o se retiraron) no entran aquí.
 */
export function isNeverPublishedDraftExpired(input: {
	createdAt: Date;
	publishedAt?: Date | null;
	autoWithdrawnAt?: Date | null;
	now: Date;
	graceDays?: number;
}): boolean {
	if (input.publishedAt || input.autoWithdrawnAt) return false;
	const deadline = addDays(
		input.createdAt,
		input.graceDays ?? MAINTENANCE_POLICY.neverPublishedDraftGraceDays,
	);
	return input.now.getTime() >= deadline.getTime();
}

/**
 * Referencia de actividad de una cuenta: último acceso autenticado o, sin él,
 * la puesta en producción. Nunca antes de su alta: una cuenta recién creada no
 * es inactiva aunque la plataforma lleve tiempo en producción.
 */
export function accountActivityReference(input: {
	lastLoginAt?: Date | null;
	createdAt: Date;
	launchDate?: Date | null;
}): Date {
	return (
		latest(input.createdAt, input.lastLoginAt ?? input.launchDate) ??
		input.createdAt
	);
}

/** Regla 4: «más de 6 meses» es estrictamente anterior al límite. */
export function isAccountInactive(input: {
	lastLoginAt?: Date | null;
	createdAt: Date;
	launchDate?: Date | null;
	now: Date;
	inactivityMonths?: number;
}): boolean {
	const cutoff = shiftMonths(
		input.now,
		-(input.inactivityMonths ?? MAINTENANCE_POLICY.accountInactivityMonths),
	);
	return accountActivityReference(input).getTime() < cutoff.getTime();
}

/** Fecha de baja anunciada en el correo: el aviso más 30 días. */
export function accountRemovalDeadline(
	notifiedAt: Date,
	noticeDays: number = MAINTENANCE_POLICY.accountNoticeDays,
): Date {
	return addDays(notifiedAt, noticeDays);
}

/**
 * Columnas que cambia una transición editorial al publicar: reinicia el plazo
 * de inactividad y retira las marcas de una retirada automática anterior.
 */
export function publicationReset(
	status: string,
	now: Date,
): {
	publishedAt?: Date;
	autoWithdrawnAt?: null;
	autoWithdrawalReason?: null;
	autoWithdrawalNotifiedAt?: null;
} {
	if (status !== "published") return {};
	return {
		publishedAt: now,
		autoWithdrawnAt: null,
		autoWithdrawalReason: null,
		autoWithdrawalNotifiedAt: null,
	};
}
