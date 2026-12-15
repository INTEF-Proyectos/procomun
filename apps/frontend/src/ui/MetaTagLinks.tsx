import "./MetaTagLinks.css";

export interface MetaTagLink {
	key: string;
	label: string;
	href: string;
}

/**
 * Valores de la ficha como píldoras enlazadas (palabras clave del recurso,
 * metadatos de la colección, #646). El texto visible es el nombre accesible.
 */
export function MetaTagLinks({ links }: { links: MetaTagLink[] }) {
	if (links.length === 0) return null;
	return (
		<ul
			className="meta-tags"
			/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- Safari requiere el rol en listas con display flex. */
			role="list"
		>
			{links.map(({ key, label, href }) => (
				<li key={key}>
					<a className="meta-tag" href={href}>
						{label}
					</a>
				</li>
			))}
		</ul>
	);
}
