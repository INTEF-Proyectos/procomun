/**
 * ZIP malformados o forjados a mano (#681): cada campo que el extractor lee
 * del directorio central, de las cabeceras locales o del EOCD se puede
 * falsear, y en todos los casos debe fallar cerrado. Las pruebas de mutación
 * mostraron que ninguna de estas ramas estaba comprobada.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
	access,
	mkdir,
	mkdtemp,
	readFile,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
	assertExtractionContained,
	DEFAULT_ELPX_EXTRACT_LIMITS,
	inspectZipEntries,
	isUnsafeZipEntry,
	MAX_CONTENT_XML_BYTES,
	readZipCentralDirectory,
	safeExtractElpx,
} from "./elpx-safe-extract.ts";

type ForgedEntry = {
	name: string;
	data?: string;
	/** 0 = store. Los datos van sin comprimir sea cual sea el método. */
	method?: number;
	flags?: number;
	/** Campos de la cabecera local, si difieren del directorio central. */
	localName?: string;
	localFlags?: number;
	localMethod?: number;
	localExtra?: Buffer;
	/** Tamaños declarados en el directorio central. */
	compressedSize?: number;
	uncompressedSize?: number;
	localOffset?: number;
	/** Byte alto: sistema de origen (3 = Unix). */
	versionMadeBy?: number;
	externalAttr?: number;
	extra?: Buffer;
	comment?: Buffer;
};

type ForgedEocd = {
	totalEntries?: number;
	cdOffset?: number;
	comment?: Buffer;
};

const UNIX = 3 << 8;
const S_IFLNK_ATTR = (0xa1ff << 16) >>> 0;

function forgeZip(entries: ForgedEntry[], eocd: ForgedEocd = {}): Buffer {
	const locals: Buffer[] = [];
	const centrals: Buffer[] = [];
	let offset = 0;

	for (const entry of entries) {
		const data = Buffer.from(entry.data ?? "");
		const method = entry.method ?? 0;
		const flags = entry.flags ?? 0;
		const name = Buffer.from(entry.name);
		const localName = Buffer.from(entry.localName ?? entry.name);
		const localExtra = entry.localExtra ?? Buffer.alloc(0);

		const local = Buffer.alloc(30 + localName.length + localExtra.length);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(entry.localFlags ?? flags, 6);
		local.writeUInt16LE(entry.localMethod ?? method, 8);
		local.writeUInt32LE(data.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(localName.length, 26);
		local.writeUInt16LE(localExtra.length, 28);
		localName.copy(local, 30);
		localExtra.copy(local, 30 + localName.length);

		const extra = entry.extra ?? Buffer.alloc(0);
		const comment = entry.comment ?? Buffer.alloc(0);
		const central = Buffer.alloc(
			46 + name.length + extra.length + comment.length,
		);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(entry.versionMadeBy ?? UNIX | 20, 4);
		central.writeUInt16LE(20, 6);
		central.writeUInt16LE(flags, 8);
		central.writeUInt16LE(method, 10);
		central.writeUInt32LE(entry.compressedSize ?? data.length, 20);
		central.writeUInt32LE(entry.uncompressedSize ?? data.length, 24);
		central.writeUInt16LE(name.length, 28);
		central.writeUInt16LE(extra.length, 30);
		central.writeUInt16LE(comment.length, 32);
		central.writeUInt32LE(entry.externalAttr ?? 0, 38);
		central.writeUInt32LE(entry.localOffset ?? offset, 42);
		name.copy(central, 46);
		extra.copy(central, 46 + name.length);
		comment.copy(central, 46 + name.length + extra.length);

		locals.push(local, data);
		centrals.push(central);
		offset += local.length + data.length;
	}

	const cd = Buffer.concat(centrals);
	const comment = eocd.comment ?? Buffer.alloc(0);
	const end = Buffer.alloc(22 + comment.length);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(eocd.totalEntries ?? entries.length, 8);
	end.writeUInt16LE(eocd.totalEntries ?? entries.length, 10);
	end.writeUInt32LE(cd.length, 12);
	end.writeUInt32LE(eocd.cdOffset ?? offset, 16);
	end.writeUInt16LE(comment.length, 20);
	comment.copy(end, 22);
	return Buffer.concat([...locals, cd, end]);
}

let tempDir: string;
let counter = 0;

beforeAll(async () => {
	tempDir = await mkdtemp(path.join(tmpdir(), "elpx-forged-"));
});

afterAll(async () => {
	await rm(tempDir, { recursive: true, force: true });
});

async function extract(zip: Buffer, limits = DEFAULT_ELPX_EXTRACT_LIMITS) {
	counter++;
	const zipPath = path.join(tempDir, `forged-${counter}.elpx`);
	const dest = path.join(tempDir, `dest-${counter}`);
	await writeFile(zipPath, zip);
	return { dest, run: () => safeExtractElpx(zipPath, dest, limits) };
}

async function exists(p: string): Promise<boolean> {
	return access(p).then(
		() => true,
		() => false,
	);
}

describe("readZipCentralDirectory con ZIP forjados", () => {
	it("rechaza lo que no empieza por la firma PK aunque sea largo", () => {
		expect(() => readZipCentralDirectory(Buffer.alloc(64))).toThrow(
			"no es un ZIP válido",
		);
	});

	it("rechaza un ZIP más corto que un EOCD", () => {
		expect(() => readZipCentralDirectory(Buffer.from("PK\x03\x04"))).toThrow(
			"no es un ZIP válido",
		);
	});

	it("acepta el EOCD mínimo de 22 bytes", () => {
		const empty = forgeZip([]);
		expect(empty.length).toBe(22);
		// Un ZIP vacío empieza por la firma del EOCD (PK\x05\x06).
		expect(readZipCentralDirectory(empty)).toEqual([]);
	});

	it("rechaza un ZIP sin directorio central", () => {
		const buf = Buffer.alloc(64);
		buf.write("PK", 0, "latin1");
		expect(() => readZipCentralDirectory(buf)).toThrow(
			"sin directorio central",
		);
	});

	it("encuentra el EOCD aunque lleve un comentario al final", () => {
		const zip = forgeZip([{ name: "content.xml", data: "<ode/>" }], {
			comment: Buffer.from("comentario del archivo"),
		});
		expect(readZipCentralDirectory(zip).map((e) => e.name)).toEqual([
			"content.xml",
		]);
	});

	it("rechaza ZIP64 por el EOCD", () => {
		const entry = [{ name: "a.txt", data: "a" }];
		expect(() =>
			readZipCentralDirectory(forgeZip(entry, { cdOffset: 0xffffffff })),
		).toThrow("ZIP64");
		expect(() =>
			readZipCentralDirectory(forgeZip(entry, { totalEntries: 0xffff })),
		).toThrow("ZIP64");
	});

	it("rechaza ZIP64 en cualquiera de los campos de una entrada", () => {
		for (const field of [
			{ compressedSize: 0xffffffff },
			{ uncompressedSize: 0xffffffff },
			{ localOffset: 0xffffffff },
		]) {
			expect(() =>
				readZipCentralDirectory(forgeZip([{ name: "a.txt", ...field }])),
			).toThrow("ZIP64");
		}
	});

	it("rechaza un directorio central con menos entradas de las declaradas", () => {
		const zip = forgeZip([{ name: "a.txt", data: "a" }], { totalEntries: 2 });
		expect(() => readZipCentralDirectory(zip)).toThrow(
			"Directorio central del ZIP corrupto",
		);
	});

	it("rechaza un directorio central que no empieza por su firma", () => {
		const zip = forgeZip([{ name: "a.txt", data: "a" }], { cdOffset: 0 });
		expect(() => readZipCentralDirectory(zip)).toThrow(
			"Directorio central del ZIP corrupto",
		);
	});

	it("rechaza un nombre que se sale del archivo", () => {
		const zip = forgeZip([{ name: "a.txt", data: "a" }]);
		const cd = zip.length - 22 - (46 + "a.txt".length);
		zip.writeUInt16LE(0xfff0, cd + 28);
		expect(() => readZipCentralDirectory(zip)).toThrow(
			"Directorio central del ZIP corrupto",
		);
	});

	it("salta el campo extra y el comentario de cada entrada", () => {
		const zip = forgeZip([
			{
				name: "primero.txt",
				data: "1",
				extra: Buffer.alloc(7, 1),
				comment: Buffer.from("comentario"),
			},
			{ name: "segundo.txt", data: "22" },
		]);
		const entries = readZipCentralDirectory(zip);
		expect(entries.map((e) => [e.name, e.uncompressedSize])).toEqual([
			["primero.txt", 1],
			["segundo.txt", 2],
		]);
	});

	it("solo lee el modo Unix si el archivo viene de un sistema Unix", () => {
		const fromDos = forgeZip([
			{ name: "x", versionMadeBy: 20, externalAttr: S_IFLNK_ATTR },
		]);
		expect(readZipCentralDirectory(fromDos)[0]?.isSymlink).toBe(false);
		const fromUnix = forgeZip([
			{ name: "x", versionMadeBy: UNIX | 20, externalAttr: S_IFLNK_ATTR },
		]);
		expect(readZipCentralDirectory(fromUnix)[0]?.isSymlink).toBe(true);
	});
});

describe("inspectZipEntries con ZIP forjados", () => {
	const limits = { ...DEFAULT_ELPX_EXTRACT_LIMITS };

	it("admite exactamente maxEntries entradas", () => {
		const zip = forgeZip([
			{ name: "a.txt", data: "a" },
			{ name: "b.txt", data: "b" },
		]);
		expect(inspectZipEntries(zip, { ...limits, maxEntries: 2 })).toHaveLength(
			2,
		);
		expect(() => inspectZipEntries(zip, { ...limits, maxEntries: 1 })).toThrow(
			"demasiadas entradas",
		);
	});

	it("rechaza entradas cifradas", () => {
		const zip = forgeZip([{ name: "a.txt", data: "a", flags: 0x0001 }]);
		expect(() => inspectZipEntries(zip)).toThrow("cifrada");
	});

	it("solo admite store y deflate", () => {
		expect(
			inspectZipEntries(forgeZip([{ name: "a", method: 8 }])),
		).toHaveLength(1);
		expect(() =>
			inspectZipEntries(forgeZip([{ name: "a", method: 12 }])),
		).toThrow("Método de compresión ZIP no soportado en a");
	});

	it("rechaza rutas duplicadas o ambiguas tras normalizarlas", () => {
		for (const names of [
			["a.txt", "a.txt"],
			["a.txt", "./a.txt"],
			["dir/", "dir"],
			["./"],
		]) {
			const zip = forgeZip(names.map((name) => ({ name })));
			expect(() => inspectZipEntries(zip)).toThrow("duplicada o ambigua");
		}
		const distinct = forgeZip([{ name: "dir/" }, { name: "dir/a.txt" }]);
		expect(inspectZipEntries(distinct)).toHaveLength(2);
	});

	it("el límite de tamaño descomprimido admite justo el máximo", () => {
		const zip = forgeZip([{ name: "a.txt", data: "abcd" }]);
		expect(
			inspectZipEntries(zip, { ...limits, maxTotalUncompressed: 4 }),
		).toHaveLength(1);
		expect(() =>
			inspectZipEntries(zip, { ...limits, maxTotalUncompressed: 3 }),
		).toThrow("excede el tamaño máximo permitido (4 > 3 bytes)");
	});

	it("el límite de content.xml admite justo el máximo y no afecta a otros archivos", () => {
		const inspect = (name: string, uncompressedSize: number) =>
			inspectZipEntries(
				forgeZip([{ name, compressedSize: 1024 * 1024, uncompressedSize }]),
			);
		expect(inspect("content.xml", MAX_CONTENT_XML_BYTES)).toHaveLength(1);
		expect(inspect("video.mp4", MAX_CONTENT_XML_BYTES + 1)).toHaveLength(1);
		for (const name of ["content.xml", "./content.xml"]) {
			expect(() => inspect(name, MAX_CONTENT_XML_BYTES + 1)).toThrow(
				"El content.xml del .elpx excede el tamaño máximo permitido (33554433 > 33554432 bytes)",
			);
		}
	});

	it("el ratio de compresión admite justo el máximo y lo informa redondeado", () => {
		const zip = forgeZip([{ name: "a.bin", data: "ab", uncompressedSize: 20 }]);
		expect(
			inspectZipEntries(zip, { ...limits, maxCompressionRatio: 10 }),
		).toHaveLength(1);
		expect(() =>
			inspectZipEntries(zip, { ...limits, maxCompressionRatio: 9 }),
		).toThrow("Ratio de compresión sospechoso (posible zip bomb): 10 > 9");
	});
});

describe("safeExtractElpx con cabeceras locales forjadas", () => {
	it("extrae entradas con campo extra local y crea los directorios", async () => {
		const { dest, run } = await extract(
			forgeZip([
				{ name: "css/" },
				{ name: "css/a.css", data: "body{}", localExtra: Buffer.alloc(5, 7) },
			]),
		);
		await run();
		expect(await readFile(path.join(dest, "css/a.css"), "utf8")).toBe("body{}");
	});

	for (const [caso, entry, message] of [
		[
			"una cabecera local fuera del archivo",
			{ name: "a.txt", data: "a", localOffset: 0xfffff },
			"Cabecera local ZIP corrupta para a.txt",
		],
		[
			"una cabecera local sin su firma",
			{ name: "a.txt", data: "abc", localOffset: 4 },
			"Cabecera local ZIP corrupta para a.txt",
		],
		[
			"datos que se salen del archivo",
			{ name: "a.txt", data: "a", compressedSize: 0xfffff },
			"Datos comprimidos fuera del ZIP para a.txt",
		],
		[
			"otro nombre en la cabecera local",
			{ name: "a.txt", data: "a", localName: "b.txt" },
			"Cabecera local ZIP inconsistente para a.txt",
		],
		[
			"otros flags en la cabecera local",
			{ name: "a.txt", data: "a", localFlags: 0x0008 },
			"Cabecera local ZIP inconsistente para a.txt",
		],
		[
			"otro método en la cabecera local",
			{ name: "a.txt", data: "a", localMethod: 8 },
			"Cabecera local ZIP inconsistente para a.txt",
		],
		[
			"un tamaño descomprimido falso",
			{ name: "a.txt", data: "abc", uncompressedSize: 2 },
			"Tamaño descomprimido inconsistente para a.txt (3 != 2)",
		],
	] as const) {
		it(`rechaza ${caso} y no deja nada en disco`, async () => {
			const { dest, run } = await extract(forgeZip([entry]));
			await expect(run()).rejects.toThrow(message);
			expect(await exists(dest)).toBe(false);
		});
	}

	it("el límite en streaming admite justo el máximo", async () => {
		const zip = forgeZip([{ name: "a.txt", data: "abcd" }]);
		const ok = await extract(zip, {
			...DEFAULT_ELPX_EXTRACT_LIMITS,
			maxTotalUncompressed: 4,
		});
		await ok.run();
		expect(await readFile(path.join(ok.dest, "a.txt"), "utf8")).toBe("abcd");

		// Con el central mintiendo (0 bytes), solo el contador de streaming frena.
		const lying = await extract(
			forgeZip([{ name: "a.txt", data: "abcd", uncompressedSize: 0 }]),
			{ ...DEFAULT_ELPX_EXTRACT_LIMITS, maxTotalUncompressed: 3 },
		);
		await expect(lying.run()).rejects.toThrow(
			"excede el tamaño máximo permitido (4 > 3 bytes)",
		);
	});
});

describe("assertExtractionContained en el límite", () => {
	it("admite justo maxBytes y rechaza un byte más", async () => {
		const dir = await mkdtemp(path.join(tempDir, "limite-"));
		await writeFile(path.join(dir, "a.bin"), Buffer.alloc(10));
		await expect(assertExtractionContained(dir, 10)).resolves.toBeUndefined();
		await expect(assertExtractionContained(dir, 9)).rejects.toThrow(
			"(10 > 9 bytes)",
		);
	});
});

describe("casos que quedaban sin comprobar", () => {
	it("los dos puntos solo cuentan como unidad o esquema al principio", () => {
		expect(isUnsafeZipEntry("notas:tema1.txt")).toBe(false);
		expect(isUnsafeZipEntry("enlaces/web://copia.html")).toBe(false);
		expect(isUnsafeZipEntry("C:fichero")).toBe(true);
		expect(isUnsafeZipEntry("web://copia.html")).toBe(true);
	});

	it("extrae ficheros anidados aunque el ZIP no traiga sus directorios", async () => {
		const { dest, run } = await extract(
			forgeZip([{ name: "a/b/c.txt", data: "c" }]),
		);
		await run();
		expect(await readFile(path.join(dest, "a/b/c.txt"), "utf8")).toBe("c");
	});

	it("admite directorios listados después de sus ficheros o sin su padre", async () => {
		const { dest, run } = await extract(
			forgeZip([
				{ name: "a/b.txt", data: "b" },
				{ name: "a/" },
				{ name: "x/y/" },
			]),
		);
		await run();
		expect(await readFile(path.join(dest, "a/b.txt"), "utf8")).toBe("b");
		expect(await exists(path.join(dest, "x/y"))).toBe(true);
	});

	it("si la inspección falla antes de crear el destino, conserva el error", async () => {
		const { dest, run } = await extract(
			forgeZip([{ name: "a.txt", data: "a", flags: 0x0001 }]),
		);
		await expect(run()).rejects.toThrow("cifrada");
		expect(await exists(dest)).toBe(false);
	});

	it("revisa los subdirectorios: enlaces y tamaño", async () => {
		const withLink = await mkdtemp(path.join(tempDir, "sub-enlace-"));
		await mkdir(path.join(withLink, "a/b"), { recursive: true });
		await symlink("/etc/passwd", path.join(withLink, "a/b/leak"));
		await expect(assertExtractionContained(withLink)).rejects.toThrow(
			"enlace simbólico",
		);

		const big = await mkdtemp(path.join(tempDir, "sub-tamano-"));
		await mkdir(path.join(big, "a"), { recursive: true });
		await writeFile(path.join(big, "a/x.bin"), Buffer.alloc(10));
		await expect(assertExtractionContained(big, 9)).rejects.toThrow(
			"(10 > 9 bytes)",
		);
	});
});
