/**
 * Punto de entrada de StrykerJS (ADR-0053). Stryker se ejecuta con Node desde
 * la raíz del repositorio y el componente llega en MUTATION_COMPONENT. No lo
 * llames a mano: usa `make test-mutation-<componente>` o
 * `bun run scripts/run-mutation.ts <componente>`.
 */
import { buildStrykerOptions } from "./components.mjs";

export default buildStrykerOptions(process.env.MUTATION_COMPONENT ?? "");
