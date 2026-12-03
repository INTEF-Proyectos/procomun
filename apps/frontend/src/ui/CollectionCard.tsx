import type { MouseEvent, ReactNode } from "react";
import type { CollectionRecord } from "../lib/api-client.ts";
import { getBaseUrl } from "../lib/paths.ts";
import "./CollectionCard.css";

function truncate(text: string, maxLength: number) {
	if (text.length <= maxLength) return text;
	return `${text.slice(0, maxLength)}...`;
}

/**
 * Portada fija de las colecciones sin portada propia, incluidas las importadas
 * sin imagen (#607). No sale de los recursos: no cambia al añadirlos o
 * reordenarlos. Es un fondo decorativo; el título de la colección ya la nombra.
 */
export const COLLECTION_DEFAULT_COVER_PATH =
	"images/collection-default-cover.svg";

/**
 * Fondo de la tarjeta y de la ficha: la portada propia o la predeterminada
 * (#607). Lo usan la tarjeta común (listado, relacionadas y ficha de autor) y
 * el hero de la ficha de colección.
 */
export function collectionCoverStyle(coverImageUrl?: string | null): {
	backgroundImage: string;
} {
	const cover = coverImageUrl?.trim();
	if (!cover) {
		return {
			backgroundImage: `url("${getBaseUrl()}${COLLECTION_DEFAULT_COVER_PATH}")`,
		};
	}
	return {
		backgroundImage: `linear-gradient(rgba(15, 76, 207, 0.12), rgba(15, 76, 207, 0.42)), url("${cover}")`,
	};
}

/**
 * Tarjeta de una colección publicada: la del listado de colecciones, la de
 * las relacionadas (#610) y la de la ficha pública de autor (#605). `onNavigate` recibe solo los clics sin
 * teclas modificadoras, para que abrir en otra pestaña siga funcionando.
 */
export function CollectionCard({
	collection,
	href,
	onNavigate,
}: {
	collection: Pick<
		CollectionRecord,
		| "id"
		| "slug"
		| "title"
		| "description"
		| "coverImageUrl"
		| "curatorName"
		| "resourceCount"
	>;
	href: string;
	onNavigate?: () => void;
}) {
	return (
		<a
			href={href}
			className="collection-public-card"
			onClick={(event: MouseEvent<HTMLAnchorElement>) => {
				if (!onNavigate) return;
				if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
					return;
				event.preventDefault();
				onNavigate();
			}}
		>
			<div
				className="collection-public-card-cover"
				aria-hidden="true"
				style={collectionCoverStyle(collection.coverImageUrl)}
			/>
			<div className="collection-public-card-body">
				<p className="collection-public-card-eyebrow">Colección</p>
				<h3>{collection.title}</h3>
				<p>{truncate(collection.description ?? "", 180)}</p>
				<div className="collection-public-card-meta">
					<span>{collection.resourceCount ?? 0} recursos</span>
					<span>{collection.curatorName ?? "Equipo editorial"}</span>
				</div>
			</div>
		</a>
	);
}

/** Rejilla de tarjetas de colección. */
export function CollectionCardGrid({ children }: { children: ReactNode }) {
	return <div className="collection-card-grid">{children}</div>;
}
