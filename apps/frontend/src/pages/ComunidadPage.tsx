import { useParams } from "react-router-dom";
import { CommunityDetailIsland } from "../islands/communities/CommunityDetailIsland.tsx";
import "../styles/resource-detail.css";

export default function ComunidadPage() {
	// La clave remonta la ficha al pasar de una comunidad a otra.
	const { slug = "" } = useParams<{ slug: string }>();
	return <CommunityDetailIsland key={slug} />;
}
