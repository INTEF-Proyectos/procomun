import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MetaTagLinks } from "./MetaTagLinks.tsx";

describe("MetaTagLinks: píldoras de metadatos enlazadas (#646)", () => {
	test("pinta una lista de enlaces con el aspecto de píldora de la ficha", () => {
		const html = renderToStaticMarkup(
			<MetaTagLinks
				links={[
					{ key: "a", label: "Álgebra", href: "/explorar?tag=algebra" },
					{ key: "b", label: "Música", href: "/explorar?tag=musica" },
				]}
			/>,
		);
		expect(html).toBe(
			'<ul class="meta-tags" role="list">' +
				'<li><a class="meta-tag" href="/explorar?tag=algebra">Álgebra</a></li>' +
				'<li><a class="meta-tag" href="/explorar?tag=musica">Música</a></li>' +
				"</ul>",
		);
	});

	test("sin enlaces no pinta nada", () => {
		expect(renderToStaticMarkup(<MetaTagLinks links={[]} />)).toBe("");
	});
});
