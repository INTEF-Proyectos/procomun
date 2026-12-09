import { useParams } from "react-router-dom";
import { CommunityManageIsland } from "../islands/communities/CommunityManageIsland.tsx";
import "../styles/admin.css";

export default function GestionarComunidadPage() {
	const { slug = "" } = useParams<{ slug: string }>();
	return <CommunityManageIsland key={slug} />;
}
