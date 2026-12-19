import { describe, expect, test } from "bun:test";
import {
	createAccountLanguageSync,
	type LanguageSession,
	type LanguageSyncState,
} from "./account-language-sync.ts";

function deferred<T>() {
	let resolve: (value: T) => void = () => {};
	const promise = new Promise<T>((r) => {
		resolve = r;
	});
	return { promise, resolve };
}

/**
 * Cuenta simulada (#758). `respond` decide qué recibe el cliente; el servidor
 * guarda antes de responder, como cuando se pierde la respuesta.
 */
function setup(
	session: Promise<LanguageSession>,
	respond: (language: string, call: number) => Promise<{ ok: boolean }> = () =>
		Promise.resolve({ ok: true }),
) {
	const account = { language: "es", saved: [] as string[] };
	const navigated: string[] = [];
	const states: LanguageSyncState[] = [];
	const sync = createAccountLanguageSync({
		session,
		save: (language) => {
			account.saved.push(language);
			account.language = language;
			return respond(language, account.saved.length);
		},
		navigate: (language) => navigated.push(language),
		onChange: (state) => states.push(state),
	});
	return { sync, account, navigated, states };
}

const signedIn = (language = "es"): Promise<LanguageSession> =>
	Promise.resolve({ authenticated: true, language });

describe("createAccountLanguageSync (#758)", () => {
	test("sin sesión solo navega", async () => {
		const { sync, account, navigated } = setup(
			Promise.resolve({ authenticated: false }),
		);
		await sync.choose("en");
		expect(account.saved).toEqual([]);
		expect(navigated).toEqual(["en"]);
		expect(sync.getState()).toEqual({ saving: false, failed: false });
	});

	test("con la sesión cargando espera y guarda si hay cuenta", async () => {
		const session = deferred<LanguageSession>();
		const { sync, account, navigated } = setup(session.promise);

		const done = sync.choose("en");
		await Promise.resolve();
		expect(sync.getState().saving).toBe(true);
		expect(navigated).toEqual([]);
		expect(account.saved).toEqual([]);

		session.resolve({ authenticated: true, language: "es" });
		await done;
		expect(account.saved).toEqual(["en"]);
		expect(navigated).toEqual(["en"]);
	});

	test("con la sesión cargando y resultando anónima navega sin guardar", async () => {
		const session = deferred<LanguageSession>();
		const { sync, account, navigated } = setup(session.promise);
		const done = sync.choose("gl");
		session.resolve({ authenticated: false });
		await done;
		expect(account.saved).toEqual([]);
		expect(navigated).toEqual(["gl"]);
	});

	test("varias elecciones mientras carga la sesión guardan solo la última", async () => {
		const session = deferred<LanguageSession>();
		const { sync, account, navigated } = setup(session.promise);
		const first = sync.choose("en");
		void sync.choose("ca");
		void sync.choose("eu");
		session.resolve({ authenticated: true, language: "es" });
		await first;
		expect(account.saved).toEqual(["eu"]);
		expect(navigated).toEqual(["eu"]);
	});

	test("si la cuenta ya tiene ese idioma no guarda", async () => {
		const { sync, account, navigated } = setup(signedIn("en"));
		await sync.choose("en");
		expect(account.saved).toEqual([]);
		expect(navigated).toEqual(["en"]);
	});

	test("tras perder una respuesta vuelve a guardar el idioma de la sesión", async () => {
		const { sync, account, navigated } = setup(signedIn("es"), (_l, call) =>
			call === 1
				? Promise.reject(new TypeError("network"))
				: Promise.resolve({ ok: true }),
		);
		await sync.choose("en");
		expect(sync.getState()).toEqual({ saving: false, failed: true });
		expect(navigated).toEqual([]);
		expect(account.language).toBe("en");

		await sync.choose("es");
		expect(account.saved).toEqual(["en", "es"]);
		expect(account.language).toBe("es");
		expect(navigated).toEqual(["es"]);
		expect(sync.getState()).toEqual({ saving: false, failed: false });
	});

	test("un error del servidor también deja el idioma como desconocido", async () => {
		const { sync, account } = setup(signedIn("es"), (_l, call) =>
			Promise.resolve({ ok: call !== 1 }),
		);
		await sync.choose("en");
		await sync.choose("es");
		expect(account.saved).toEqual(["en", "es"]);
	});

	test("reintentar reenvía la última elección", async () => {
		const { sync, account, navigated } = setup(signedIn("en"), (_l, call) =>
			Promise.resolve({ ok: call !== 1 }),
		);
		await sync.choose("ca");
		expect(navigated).toEqual([]);
		await sync.retry();
		expect(account.saved).toEqual(["ca", "ca"]);
		expect(navigated).toEqual(["ca"]);
	});

	test("una elección durante un guardado espera y gana", async () => {
		const started = deferred<void>();
		const held = deferred<{ ok: boolean }>();
		const { sync, account, navigated } = setup(signedIn("es"), (_l, call) => {
			if (call !== 1) return Promise.resolve({ ok: true });
			started.resolve();
			return held.promise;
		});
		const first = sync.choose("en");
		await started.promise;
		void sync.choose("es");
		expect(account.saved).toEqual(["en"]);

		held.resolve({ ok: true });
		await first;
		expect(account.saved).toEqual(["en", "es"]);
		expect(account.language).toBe("es");
		expect(navigated).toEqual(["es"]);
	});

	test("el idioma de la sesión no pisa lo guardado después", async () => {
		const { sync, account, navigated } = setup(signedIn("es"));
		await sync.choose("en");
		// La sesión sigue diciendo «es», pero la cuenta ya está en inglés.
		await sync.choose("en");
		expect(account.saved).toEqual(["en"]);
		expect(navigated).toEqual(["en", "en"]);
	});

	test("una sesión rechazada se trata como anónima", async () => {
		const { sync, account, navigated } = setup(
			Promise.reject(new Error("boom")),
		);
		await sync.choose("en");
		expect(account.saved).toEqual([]);
		expect(navigated).toEqual(["en"]);
	});

	test("reintentar sin elección no hace nada", async () => {
		const { sync, account, navigated } = setup(signedIn("es"));
		await sync.retry();
		expect(account.saved).toEqual([]);
		expect(navigated).toEqual([]);
	});
});
