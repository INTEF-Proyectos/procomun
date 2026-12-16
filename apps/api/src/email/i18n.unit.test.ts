import { describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
	buildLocalizedEmail,
	EMAIL_LOCALES,
	type LocalizedEmailTemplate,
	resolveEmailLocale,
} from "./i18n.ts";

const messagesDir = path.resolve(import.meta.dir, "../../messages");

describe("idioma de los correos (#570)", () => {
	test("resuelve los cinco idiomas y cae al español", () => {
		for (const locale of EMAIL_LOCALES) {
			expect(resolveEmailLocale(locale)).toBe(locale);
		}
		expect(resolveEmailLocale("en-GB")).toBe("en");
		expect(resolveEmailLocale("CA")).toBe("ca");
		expect(resolveEmailLocale("fr")).toBe("es");
		expect(resolveEmailLocale(null)).toBe("es");
		expect(resolveEmailLocale(undefined)).toBe("es");
	});

	test("las cinco traducciones tienen las mismas claves", async () => {
		const files = (await readdir(messagesDir)).filter((file) =>
			file.endsWith(".json"),
		);
		expect(files.sort()).toEqual(
			EMAIL_LOCALES.map((locale) => `${locale}.json`).sort(),
		);
		const catalogs = await Promise.all(
			files.map(async (file) => ({
				file,
				keys: Object.keys(
					JSON.parse(await readFile(path.join(messagesDir, file), "utf8")),
				).sort(),
			})),
		);
		const reference = catalogs.find((catalog) => catalog.file === "es.json");
		expect(reference).toBeDefined();
		for (const catalog of catalogs) {
			expect({ file: catalog.file, keys: catalog.keys }).toEqual({
				file: catalog.file,
				keys: reference?.keys ?? [],
			});
		}
	});

	test("construye asunto y cuerpo con el idioma de la cuenta", () => {
		const seen: string[] = [];
		const template: LocalizedEmailTemplate<{ name: string }> = {
			subject: ({ name }, locale) => {
				seen.push(locale);
				return `Asunto ${name}`;
			},
			text: ({ name }, locale) => {
				seen.push(locale);
				return `Cuerpo ${name} en ${locale}`;
			},
		};

		expect(
			buildLocalizedEmail(template, {
				to: "ana@ejemplo.test",
				language: "gl",
				data: { name: "Ana" },
			}),
		).toEqual({
			to: "ana@ejemplo.test",
			subject: "Asunto Ana",
			text: "Cuerpo Ana en gl",
		});
		expect(seen).toEqual(["gl", "gl"]);

		expect(
			buildLocalizedEmail(template, {
				to: "ana@ejemplo.test",
				language: "fr",
				data: { name: "Ana" },
			}).text,
		).toBe("Cuerpo Ana en es");
	});
});
