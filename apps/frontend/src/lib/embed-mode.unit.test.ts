import { afterEach, describe, expect, test } from "bun:test";
import relayModule from "../../public/elpx/exe_embed_relay.js";
import {
	configuredEmbedMode,
	embedRelayConfig,
	resolveEmbedMode,
} from "./embed-mode.ts";

describe("resolveEmbedMode", () => {
	test("defaults to strict when unset", () => {
		expect(resolveEmbedMode()).toBe("strict");
		expect(resolveEmbedMode(null)).toBe("strict");
		expect(resolveEmbedMode("")).toBe("strict");
	});

	test("returns open only for an explicit 'open' opt-in", () => {
		expect(resolveEmbedMode("open")).toBe("open");
	});

	test("fails safe to strict for any unrecognised or tampered value", () => {
		// The relay treats anything != 'strict' as open, so these must resolve to strict here.
		expect(resolveEmbedMode("OPEN")).toBe("strict");
		expect(resolveEmbedMode("loose")).toBe("strict");
		expect(resolveEmbedMode("strict")).toBe("strict");
		expect(resolveEmbedMode("../../evil")).toBe("strict");
		expect(resolveEmbedMode("open ")).toBe("strict");
	});
});

describe("configuredEmbedMode", () => {
	const env = import.meta.env as Record<string, string | undefined>;
	const original = env.PUBLIC_EXELEARNING_EMBED_MODE;
	afterEach(() => {
		env.PUBLIC_EXELEARNING_EMBED_MODE = original;
	});

	test("returns 'open' only when the deployment env var explicitly opts in", () => {
		env.PUBLIC_EXELEARNING_EMBED_MODE = "open";
		expect(configuredEmbedMode()).toBe("open");
	});

	test("fails safe to 'strict' when the env var is unset or unrecognised", () => {
		env.PUBLIC_EXELEARNING_EMBED_MODE = undefined;
		expect(configuredEmbedMode()).toBe("strict");
		env.PUBLIC_EXELEARNING_EMBED_MODE = "loose";
		expect(configuredEmbedMode()).toBe("strict");
	});
});

describe("embedRelayConfig", () => {
	// La configuración con la que la ficha arranca el relay. En `strict`, el relay solo
	// promueve los hosts de la lista que recibe: sin ella no abre ningún vídeo.
	type Relay = {
		buildWhitelist: (list?: string[]) => Record<string, boolean>;
		reconstructProvider: (provider: string, id: string) => string | null;
		validate: (
			raw: string,
			contentSrc: string,
			opts: { strict: boolean; whitelist: Record<string, boolean> },
		) => { url: string; kind: string } | null;
	};
	const relay = relayModule as unknown as Relay;
	const contentSrc =
		"https://procomun.example/api/v1/elpx/abc/content/index.html";
	const env = import.meta.env as Record<string, string | undefined>;
	const original = env.PUBLIC_EXELEARNING_EMBED_MODE;
	afterEach(() => {
		env.PUBLIC_EXELEARNING_EMBED_MODE = original;
	});

	function validateStrict(raw: string) {
		const config = embedRelayConfig();
		return relay.validate(raw, contentSrc, {
			strict: config.mode === "strict",
			whitelist: relay.buildWhitelist(config.whitelist),
		});
	}

	test("en strict promueve los cuatro proveedores del artefacto", () => {
		env.PUBLIC_EXELEARNING_EMBED_MODE = undefined;
		for (const [provider, id] of [
			["youtube", "aqz-KE-bpKQ"],
			["vimeo", "12345"],
			["dailymotion", "x8abcde"],
			["mediateca-madrid", "abcd1234"],
		] as const) {
			const raw = relay.reconstructProvider(provider, id);
			expect(raw).not.toBeNull();
			expect(validateStrict(raw as string)?.kind).toBe("video");
		}
	});

	test("rechaza hosts que solo se parecen a YouTube, http y credenciales (#674)", () => {
		env.PUBLIC_EXELEARNING_EMBED_MODE = undefined;
		for (const raw of [
			"https://youtube.com.evil.example/embed/aqz-KE-bpKQ",
			"https://youtu.be.evil.example/aqz-KE-bpKQ",
			"https://evilyoutube.com/embed/aqz-KE-bpKQ",
			"http://www.youtube.com/embed/aqz-KE-bpKQ",
			"https://evil@www.youtube.com/embed/aqz-KE-bpKQ",
			"https://example.com/embed/123",
		]) {
			expect(validateStrict(raw)).toBeNull();
		}
	});
});
