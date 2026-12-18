/**
 * Sincroniza el idioma elegido en la cabecera con el guardado en la cuenta
 * (#570, #758).
 *
 * - Una elección hecha mientras carga la sesión espera a saber si hay cuenta:
 *   con cuenta se guarda y sin ella solo se navega.
 * - Los guardados van de uno en uno y siempre con la última elección, así que
 *   una respuesta vieja no puede pisar a una elección más nueva.
 * - Un guardado fallido deja el idioma de la cuenta como desconocido: el
 *   servidor pudo guardarlo aunque la respuesta no llegara. La siguiente
 *   elección se envía siempre, aunque coincida con el último idioma confirmado.
 */

/** Sesión ya resuelta: anónima confirmada o cuenta con su idioma guardado. */
export type LanguageSession =
	{ authenticated: false } | { authenticated: true; language?: string | null };

export interface LanguageSyncState {
	/** Esperando a la sesión o a la respuesta de un guardado. */
	saving: boolean;
	/** El último guardado falló; la elección sigue pendiente de reintento. */
	failed: boolean;
}

export interface AccountLanguageSyncDeps {
	/** Se resuelve cuando se sabe si hay sesión. No debe rechazarse. */
	session: Promise<LanguageSession>;
	save: (language: string) => Promise<{ ok: boolean }>;
	navigate: (language: string) => void;
	onChange?: (state: LanguageSyncState) => void;
}

export interface AccountLanguageSync {
	choose: (language: string) => Promise<void>;
	retry: () => Promise<void>;
	getState: () => LanguageSyncState;
}

/** El servidor pudo guardar o no: el próximo guardado no se omite. */
const UNKNOWN = Symbol("unknown");

export function createAccountLanguageSync(
	deps: AccountLanguageSyncDeps,
): AccountLanguageSync {
	let latestChoice: string | null = null;
	// `undefined` hasta leer la sesión; luego el último idioma confirmado.
	let accountLanguage: string | null | undefined | typeof UNKNOWN;
	let baselineTaken = false;
	let running: Promise<void> | null = null;
	let state: LanguageSyncState = { saving: false, failed: false };

	function setState(next: LanguageSyncState) {
		state = next;
		deps.onChange?.(state);
	}

	async function process() {
		setState({ saving: true, failed: false });
		const session = await deps.session.catch(
			(): LanguageSession => ({ authenticated: false }),
		);
		if (!session.authenticated) {
			setState({ saving: false, failed: false });
			if (latestChoice !== null) deps.navigate(latestChoice);
			return;
		}
		// El idioma de la sesión solo sirve de punto de partida: lo que se
		// guarda después manda sobre él.
		if (!baselineTaken) {
			baselineTaken = true;
			accountLanguage = session.language;
		}
		while (latestChoice !== null && latestChoice !== accountLanguage) {
			const target = latestChoice;
			const result = await deps.save(target).catch(() => ({ ok: false }));
			if (!result.ok) {
				accountLanguage = UNKNOWN;
				setState({ saving: false, failed: true });
				return;
			}
			accountLanguage = target;
		}
		setState({ saving: false, failed: false });
		if (latestChoice !== null) deps.navigate(latestChoice);
	}

	function run(): Promise<void> {
		// Una elección nueva durante un guardado la recoge el bucle en curso.
		if (running) return running;
		running = process().finally(() => {
			running = null;
		});
		return running;
	}

	return {
		choose(language) {
			latestChoice = language;
			return run();
		},
		retry: run,
		getState: () => state,
	};
}
