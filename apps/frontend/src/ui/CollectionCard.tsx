import type { MouseEvent, ReactNode } from "react";
import type { CollectionRecord } from "../lib/api-client.ts";
import "./CollectionCard.css";

function truncate(text: string, maxLength: number) {
	if (text.length <= maxLength) return text;
	return `${text.slice(0, maxLength)}...`;
}

export function collectionCoverStyle(coverImageUrl?: string | null) {
	if (!coverImageUrl) {
		return { backgroundImage: "linear-gradient(135deg, #0f4ccf, #60a5fa)" };
	}
	return {
		backgroundImage: `linear-gradient(rgba(15, 76, 207, 0.12), rgba(15, 76, 207, 0.42)), url("${coverImageUrl}")`,
	};
}

/**
 * Tarjeta de una colección publicada: la del listado de colecciones y la de
 * la ficha pública de autor (#605). `onNavigate` recibe solo los clics sin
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
