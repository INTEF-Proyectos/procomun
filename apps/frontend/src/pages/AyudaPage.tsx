import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import type { FaqEntry } from "../lib/api-client.ts";
import { getApiClient } from "../lib/get-api-client.ts";
import { HELP_FOOTER_LINKS, HELP_SECTIONS } from "../lib/help-content.ts";
import "../styles/help.css";

type FaqState = FaqEntry[] | "loading" | "error";

/** Questions managed from the admin panel (#807), rendered as plain text. */
export function FaqAnswers({ faq }: { faq: FaqState }) {
	if (faq === "loading" || faq === "error" || faq.length === 0) {
		return (
			<p className="help-section-description" role="status">
				{faq === "loading"
					? "Cargando las preguntas frecuentes..."
					: faq === "error"
						? "No se han podido cargar las preguntas frecuentes. Vuelve a intentarlo dentro de un rato."
						: "Ahora mismo no hay preguntas frecuentes publicadas."}
			</p>
		);
	}
	return (
		<div className="help-faq">
			{faq.map((entry) => (
				<div key={entry.id}>
					<h3>{entry.question}</h3>
					<p>{entry.answer}</p>
				</div>
			))}
		</div>
	);
}

function useFaq(): FaqState {
	const [faq, setFaq] = useState<FaqState>("loading");

	useEffect(() => {
		let cancelled = false;
		getApiClient()
			.then((api) => api.listFaq())
			.catch(() => "error" as const)
			.then((result) => {
				if (!cancelled) setFaq(result);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	return faq;
}

function scrollToHash(hash: string) {
	document
		.getElementById(hash.slice(1))
		?.scrollIntoView({ behavior: "instant" });
}

const READER_INPUT = ["wheel", "touchmove", "keydown", "mousedown"];

/**
 * Lands on the section of the URL hash. The router does not scroll to anchors,
 * and the questions push down the sections after them when they arrive, so it
 * scrolls again then, unless the reader has already started to move around.
 */
function useHashScroll(faq: FaqState) {
	const location = useLocation();
	const readerMoved = useRef(false);

	useLayoutEffect(() => {
		scrollToHash(location.hash);
		readerMoved.current = false;
		const onInput = () => {
			readerMoved.current = true;
		};
		for (const type of READER_INPUT) {
			window.addEventListener(type, onInput, { passive: true });
		}
		return () => {
			for (const type of READER_INPUT) {
				window.removeEventListener(type, onInput);
			}
		};
	}, [location]);

	useLayoutEffect(() => {
		if (faq !== "loading" && !readerMoved.current) scrollToHash(location.hash);
	}, [faq, location.hash]);
}

export default function AyudaPage() {
	const faq = useFaq();
	useHashScroll(faq);

	return (
		<>
			<section className="help-hero">
				<div className="help-hero-copy">
					<p className="help-eyebrow">Centro de ayuda</p>
					<h1>Manual de uso de Procomún</h1>
					<p className="help-lead">
						Esta guía resume cómo descubrir recursos, publicar materiales,
						organizar colecciones y entender el flujo editorial de la
						plataforma.
					</p>
					<div className="help-hero-actions">
						<a href="#indice-ayuda" className="help-primary-link">
							Ir al índice
						</a>
						<a href="#contacto" className="help-secondary-link">
							Solicitar soporte
						</a>
					</div>
				</div>
				<aside className="help-hero-card" aria-label="Accesos rápidos de ayuda">
					<h2>Accesos rápidos</h2>
					<ul>
						{HELP_FOOTER_LINKS.map((link) => (
							<li key={link.sectionId}>
								<a href={`#${link.sectionId}`}>{link.label}</a>
							</li>
						))}
					</ul>
				</aside>
			</section>

			<section className="help-shell">
				<nav
					id="indice-ayuda"
					className="help-index"
					aria-label="Índice de ayuda"
				>
					<h2>Índice</h2>
					<ol>
						{HELP_SECTIONS.map((section) => (
							<li key={section.id}>
								<a href={`#${section.id}`}>{section.title}</a>
							</li>
						))}
					</ol>
				</nav>

				<div className="help-sections">
					{HELP_SECTIONS.map((section) => (
						<article
							key={section.id}
							id={section.id}
							className="help-section"
							aria-labelledby={`${section.id}-title`}
						>
							<div className="help-section-head">
								<span className="material-symbols-outlined" aria-hidden="true">
									{section.icon}
								</span>
								<div>
									<p className="help-section-eyebrow">{section.eyebrow}</p>
									<h2 id={`${section.id}-title`}>{section.title}</h2>
								</div>
							</div>
							<p className="help-section-description">{section.description}</p>
							{section.id === "faq" ? (
								<FaqAnswers faq={faq} />
							) : (
								<ul className="help-section-list">
									{section.items.map((item) => (
										<li key={item}>{item}</li>
									))}
								</ul>
							)}
							{section.links ? (
								<p className="help-section-links">
									{section.links.map((link) => (
										<a key={link.href} href={link.href}>
											{link.label}
										</a>
									))}
								</p>
							) : null}
						</article>
					))}
				</div>
			</section>
		</>
	);
}
