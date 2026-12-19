/**
 * Foco del diálogo modal, separado del componente React para poder probarlo
 * sin navegador (WCAG 2.4.3 y 2.1.2). Lo usa `ModalFrame`.
 */

/** Controles que pueden recibir el foco, en el orden del documento. */
export const FOCUSABLE_SELECTOR =
	"button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex='-1'])";

export interface FocusTarget {
	focus(): void;
}

export interface FocusKeyEvent {
	key: string;
	shiftKey: boolean;
	preventDefault(): void;
}

/** Enfoca el primer control del diálogo. Devuelve si había alguno. */
export function focusFirst(focusables: ArrayLike<FocusTarget>): boolean {
	const first = focusables[0];
	if (!first) return false;
	first.focus();
	return true;
}

/**
 * Teclas del diálogo: Escape lo cierra y Tab da la vuelta entre el primero y
 * el último control (el fondo es inerte, pero el navegador puede llevar el
 * foco a su propia interfaz tras el último). Devuelve si ha gestionado la tecla.
 */
export function handleDialogKeyDown(
	event: FocusKeyEvent,
	options: {
		focusables: ArrayLike<FocusTarget>;
		activeElement: FocusTarget | null;
		onClose: () => void;
	},
): boolean {
	if (event.key === "Escape") {
		event.preventDefault();
		options.onClose();
		return true;
	}
	if (event.key !== "Tab") return false;

	const first = options.focusables[0];
	const last = options.focusables[options.focusables.length - 1];
	if (!first || !last) return false;

	if (event.shiftKey && options.activeElement === first) {
		event.preventDefault();
		last.focus();
		return true;
	}
	if (!event.shiftKey && options.activeElement === last) {
		event.preventDefault();
		first.focus();
		return true;
	}
	return false;
}
