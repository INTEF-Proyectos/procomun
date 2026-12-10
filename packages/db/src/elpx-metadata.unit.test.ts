import { describe, expect, test } from "bun:test";
import {
	emptyMetadata,
	isGeneratedElpx,
	parseContentXml,
	withGeneratedOrigin,
} from "./elpx-metadata.ts";

const CONTENT_XML = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE ode SYSTEM "content.dtd">
<ode xmlns="http://www.intef.es/xsd/ode" version="2.0">
  <odeResources>
    <odeResource>
      <key>odeId</key>
      <value>20251125215855LURLBW</value>
    </odeResource>
    <odeResource>
      <key>odeVersionId</key>
      <value>20251125220103ABCXYZ</value>
    </odeResource>
    <odeResource>
      <key>exe_version</key>
      <value>3.0</value>
    </odeResource>
  </odeResources>
  <odeProperties>
    <odeProperty><key>pp_title</key><value>Mi recurso</value></odeProperty>
    <odeProperty><key>pp_author</key><value>Ana</value></odeProperty>
    <odeProperty><key>license</key><value>cc-by</value></odeProperty>
    <odeProperty><key>lom_general_language</key><value>es</value></odeProperty>
  </odeProperties>
</ode>`;

describe("parseContentXml — identificadores eXeLearning (issue #31)", () => {
	test("extrae odeId, odeVersionId y exe_version de odeResources", () => {
		const metadata = parseContentXml(CONTENT_XML);
		expect(metadata.odeId).toBe("20251125215855LURLBW");
		expect(metadata.odeVersionId).toBe("20251125220103ABCXYZ");
		expect(metadata.exeVersion).toBe("3.0");
	});

	test("sigue extrayendo las odeProperties descriptivas", () => {
		const metadata = parseContentXml(CONTENT_XML);
		expect(metadata.title).toBe("Mi recurso");
		expect(metadata.author).toBe("Ana");
		expect(metadata.license).toBe("cc-by");
		expect(metadata.language).toBe("es");
	});

	test("sin odeResources los identificadores quedan vacíos", () => {
		const metadata = parseContentXml(
			`<ode><odeProperties><odeProperty><key>pp_title</key><value>Solo título</value></odeProperty></odeProperties></ode>`,
		);
		expect(metadata.title).toBe("Solo título");
		expect(metadata.odeId).toBe("");
		expect(metadata.odeVersionId).toBe("");
		expect(metadata.exeVersion).toBe("");
	});

	// eXeLearning escribe content.xml indentado y con saltos de línea dentro de
	// cada propiedad. Lo que no venga en el paquete queda vacío y las claves
	// desconocidas no entran en los metadatos.
	test("lee un content.xml indentado con todas las claves conocidas", () => {
		const xml = `<ode>
  <odeResources>
    <odeResource>
      <key> odeId </key>
      <value>
        20251125215855LURLBW
      </value>
    </odeResource>
  </odeResources>
  <odeProperties>
    <odeProperty>
      <key>pp_title</key>
      <value>  Mi recurso  </value>
    </odeProperty>
    <odeProperty>
      <key>pp_description</key>
      <value>Una descripción</value>
    </odeProperty>
    <odeProperty>
      <key>pp_learningResourceType</key>
      <value>actividad</value>
    </odeProperty>
    <odeProperty>
      <key>pp_theme</key>
      <value>base</value>
    </odeProperty>
    <odeProperty>
      <key>pp_desconocida</key>
      <value>no debe aparecer</value>
    </odeProperty>
  </odeProperties>
</ode>`;
		expect(parseContentXml(xml)).toEqual({
			...emptyMetadata(),
			odeId: "20251125215855LURLBW",
			title: "Mi recurso",
			description: "Una descripción",
			learningResourceType: "actividad",
			theme: "base",
		});
	});

	test("un content.xml sin propiedades da todos los campos vacíos", () => {
		expect(parseContentXml("<ode></ode>")).toEqual({
			title: "",
			description: "",
			author: "",
			license: "",
			language: "",
			learningResourceType: "",
			odeId: "",
			odeVersionId: "",
			exeVersion: "",
			theme: "",
		});
	});

	test("emptyMetadata incluye los identificadores vacíos", () => {
		const metadata = emptyMetadata();
		expect(metadata.odeId).toBe("");
		expect(metadata.odeVersionId).toBe("");
		expect(metadata.exeVersion).toBe("");
	});
});

// #654: el origen lo registra el servidor al generar el paquete. Un .elpx
// subido no puede hacerse pasar por generado, ni por su nombre ni por su
// content.xml.
describe("origen del paquete .elpx", () => {
	test("un paquete marcado al generarlo es generado", () => {
		expect(isGeneratedElpx(withGeneratedOrigin(emptyMetadata()))).toBe(true);
	});

	test("lo que sale del content.xml no se considera generado", () => {
		const xml = CONTENT_XML.replace(
			"</odeProperties>",
			"<odeProperty><key>origin</key><value>procomun-generated</value></odeProperty></odeProperties>",
		);
		expect(isGeneratedElpx(parseContentXml(xml))).toBe(false);
	});

	test("sin metadatos el origen es desconocido", () => {
		expect(isGeneratedElpx(null)).toBe(false);
		expect(isGeneratedElpx({ theme: "base" })).toBe(false);
	});
});
