import { describe, expect, it } from "bun:test";
import * as legacyImport from "./index.ts";

describe("legacy-import barrel", () => {
	it("re-exports the public mapping/normalization API", () => {
		expect(typeof legacyImport.mapLegacyRecord).toBe("function");
		expect(typeof legacyImport.normalizeLanguage).toBe("function");
		expect(typeof legacyImport.normalizeLicense).toBe("function");
		expect(typeof legacyImport.mapResourceType).toBe("function");
		expect(typeof legacyImport.ensureLegacyImportSystemUser).toBe("function");
		expect(typeof legacyImport.LEGACY_IMPORT_SYSTEM_USER_ID).toBe("string");
	});

	it("re-exports the itinerary mapper (#432)", () => {
		expect(typeof legacyImport.mapLegacyItinerary).toBe("function");
		expect(typeof legacyImport.cleanLegacyItineraryDescription).toBe(
			"function",
		);
	});

	it("re-exports the community mapper (#495)", () => {
		expect(typeof legacyImport.mapLegacyCommunity).toBe("function");
		expect(typeof legacyImport.parseLegacyCommunityContent).toBe("function");
	});

	it("re-exports the resource type classifier (#793)", () => {
		expect(typeof legacyImport.classifyLegacyResourceType).toBe("function");
		expect(legacyImport.normalizeLegacyResourceTypeValue("LecciÃ³n")).toBe(
			"leccion",
		);
	});
});
