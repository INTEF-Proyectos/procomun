/**
 * Bloqueo síncrono para que guardar y cambiar de estado no se solapen (#657).
 *
 * `tryAcquire` se comprueba al entrar en el manejador, antes de cualquier
 * `await`: un doble clic llega antes de que React repinte los botones
 * deshabilitados.
 */
export interface OperationLock {
	readonly held: boolean;
	tryAcquire(): boolean;
	release(): void;
}

export function createOperationLock(
	onChange?: (held: boolean) => void,
): OperationLock {
	let held = false;
	return {
		get held() {
			return held;
		},
		tryAcquire() {
			if (held) return false;
			held = true;
			onChange?.(true);
			return true;
		},
		release() {
			if (!held) return;
			held = false;
			onChange?.(false);
		},
	};
}
