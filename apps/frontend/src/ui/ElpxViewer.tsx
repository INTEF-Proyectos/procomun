import { type ReactEventHandler, useEffect, useState } from "react";
import { getApiClient } from "../lib/get-api-client.ts";

// El visor público funciona incluso si el portal solo ha instalado el editor antiguo.
export function useIsolatedEditor(enabled: boolean) {
	const [available, setAvailable] = useState(false);
	useEffect(() => {
		if (!enabled) return;
		let active = true;
		getApiClient()
			.then((api) => api.getConfig())
			.then((config) => {
				if (active) setAvailable(config.exelearningEditorAvailable === true);
			})
			.catch(() => {
				if (active) setAvailable(false);
			});
		return () => {
			active = false;
		};
	}, [enabled]);
	return enabled && available;
}

// Un editor anterior también enviaba DOCUMENT_LOADED al abrir un documento vacío.
export function projectImportError(message: {
	type?: string;
	projectImported?: unknown;
}) {
	if (message.type === "DOCUMENT_LOAD_ERROR")
		return "No se pudo importar el proyecto. El archivo original se conserva.";
	if (message.type === "DOCUMENT_LOADED" && message.projectImported !== true)
		return "El editor no ha confirmado la importación. Actualiza el editor de eXeLearning.";
	return null;
}

type ViewerProps = {
	src: string;
	title: string;
	className: string;
	loading?: "lazy";
	onLoad?: ReactEventHandler<HTMLIFrameElement>;
};

// El módulo se ejecuta una sola vez. El reproductor compartido se ocupa de
// conectar cada marco y de detener los vídeos cuando React lo desmonta.
export function ElpxViewer(props: ViewerProps) {
	return (
		<>
			<script async type="module" src="/api/v1/elpx/visor.js" />
			<iframe
				{...props}
				title={props.title}
				data-elpx=""
				sandbox="allow-scripts allow-forms allow-downloads"
				referrerPolicy="no-referrer"
				allowFullScreen
			/>
		</>
	);
}
