/**
 * Preload de `bun test` para las pruebas de mutación (#678). En el sandbox de
 * Stryker, `@procomun/*` resuelve al paquete original: el enlace del workspace
 * es relativo dentro de un node_modules que Stryker enlaza por ruta absoluta.
 * Este plugin lleva esas rutas a la copia del sandbox (process.cwd()), donde
 * está el código mutado. Fuera del sandbox no cambia nada.
 */
import path from "node:path";
import { plugin } from "bun";

const repoRoot = path.resolve(import.meta.dir, "..");
const sandboxRoot = process.cwd();

/** Ruta del sandbox equivalente a `resolved`, o undefined si no hay que cambiarla. */
export function toSandboxPath(
	resolved: string,
	from = repoRoot,
	to = sandboxRoot,
): string | undefined {
	if (from === to) return undefined;
	const relative = path.relative(from, resolved);
	if (relative.startsWith("..") || path.isAbsolute(relative)) return undefined;
	if (relative.split(path.sep).includes("node_modules")) return undefined;
	return path.join(to, relative);
}

plugin({
	name: "procomun-workspaces-en-sandbox",
	setup(build) {
		build.onResolve({ filter: /^@procomun\// }, (args) => {
			const resolved = Bun.resolveSync(args.path, args.importer);
			return { path: toSandboxPath(resolved) ?? resolved };
		});
	},
});
