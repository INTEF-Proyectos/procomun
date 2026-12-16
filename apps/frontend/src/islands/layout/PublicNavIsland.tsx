import { useEffect, useRef, useState } from "react";
import "../../lib/paraglide-client.ts";
import type { SessionUser } from "../../lib/api-client.ts";
import { getApiClient } from "../../lib/get-api-client.ts";
import { gravatarUrl } from "../../lib/gravatar.ts";
import { buildHelpHref } from "../../lib/help-content.ts";
import { LOCALE_LABELS } from "../../lib/i18n.ts";
import { url } from "../../lib/paths.ts";
import * as m from "../../paraglide/messages.js";
import { baseLocale, getLocale, locales } from "../../paraglide/runtime.js";
import { UserAvatar } from "../../ui/UserAvatar.tsx";
import "./PublicNavIsland.css";
import { labelFor } from "../../lib/labels.ts";

interface NavUser extends SessionUser {
	/** Gravatar del correo de la sesión; `null` si no pudo calcularse. */
	avatarUrl: string | null;
}

/** Usuario del menú con su avatar, calculado una vez al cargar la sesión (#514). */
export async function toNavUser(user: SessionUser): Promise<NavUser> {
	return { ...user, avatarUrl: await gravatarUrl(user.email) };
}

const HIGH_ROLES = new Set(["curator", "admin"]);

function LanguageSwitcher({
	signedIn,
	accountLanguage,
}: {
	signedIn: boolean;
	/** Idioma guardado en la cuenta (#570) al cargar la sesión. */
	accountLanguage?: string;
}) {
	const [open, setOpen] = useState(false);
	const [saving, setSaving] = useState(false);
	const [saveError, setSaveError] = useState<string | null>(null);
	const ref = useRef<HTMLDivElement>(null);
	const currentLocale = getLocale();

	// Revisión de la PR #728: la prop `accountLanguage` es una foto de la
	// sesión y no cambia mientras hay una petición pendiente. Decidir con ella
	// perdía la última elección (es → en → es). Estas referencias guardan la
	// última elección y el último idioma confirmado, y encadenan los guardados
	// para que una respuesta vieja no pise a la nueva.
	const latestChoice = useRef<string | null>(null);
	const persistedLanguage = useRef(accountLanguage);
	const savingRef = useRef(false);
	const mounted = useRef(true);

	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);

	useEffect(() => {
		if (!open) return;
		function handleClick(e: MouseEvent) {
			if (ref.current && !ref.current.contains(e.target as Node))
				setOpen(false);
		}
		function handleEscape(e: KeyboardEvent) {
			if (e.key === "Escape") setOpen(false);
		}
		document.addEventListener("mousedown", handleClick);
		document.addEventListener("keydown", handleEscape);
		return () => {
			document.removeEventListener("mousedown", handleClick);
			document.removeEventListener("keydown", handleEscape);
		};
	}, [open]);

	function navigateToLocale(locale: string) {
		const path = window.location.pathname;
		const base =
			(window as unknown as { __BASE_URL__?: string }).__BASE_URL__ || "/";

		// Strip current locale prefix to get bare path
		let barePath = path;
		if (base !== "/" && barePath.startsWith(base)) {
			barePath = `/${barePath.slice(base.length)}`;
		}
		for (const loc of locales) {
			if (loc === baseLocale) continue;
			if (barePath.startsWith(`/${loc}/`)) {
				barePath = barePath.slice(loc.length + 1);
				break;
			}
			if (barePath === `/${loc}`) {
				barePath = "/";
				break;
			}
		}

		// Build new URL with target locale
		const cleanPath = barePath.replace(/^\//, "");
		const newPath =
			locale === baseLocale
				? base + cleanPath
				: `${base}${locale}/${cleanPath}`;

		window.location.href = newPath + window.location.search;
	}

	/**
	 * Guarda en la cuenta la última elección, de una en una.
	 *
	 * Mientras una petición está en vuelo se apunta la elección nueva y no se
	 * lanza otra: al terminar la primera se envía la última, así una respuesta
	 * fuera de orden no puede sobrescribirla. Solo se navega cuando el idioma
	 * elegido está confirmado; si el guardado falla se avisa y se ofrece
	 * reintentar.
	 */
	async function saveLatestChoice() {
		if (savingRef.current) return;
		savingRef.current = true;
		try {
			while (
				latestChoice.current !== null &&
				latestChoice.current !== persistedLanguage.current
			) {
				const target = latestChoice.current;
				if (mounted.current) {
					setSaving(true);
					setSaveError(null);
				}
				const api = await getApiClient();
				const result = await api.updateLanguage(target);
				if (!result.ok) {
					if (mounted.current) {
						setSaving(false);
						setSaveError(result.error ?? m.lang_save_error());
					}
					// La elección sigue pendiente: el botón de reintentar la retoma.
					return;
				}
				persistedLanguage.current = target;
			}
			if (mounted.current && latestChoice.current) {
				setSaving(false);
				navigateToLocale(latestChoice.current);
			}
		} finally {
			savingRef.current = false;
		}
	}

	function switchLocale(locale: string) {
		setOpen(false);
		// #570: con sesión iniciada, el idioma elegido se guarda en la cuenta
		// para los correos antes de navegar.
		if (!signedIn) {
			navigateToLocale(locale);
			return;
		}
		latestChoice.current = locale;
		void saveLatestChoice();
	}

	return (
		<div className="pnav-lang-switcher" ref={ref}>
			<button
				type="button"
				className="pnav-lang-btn"
				onClick={() => setOpen((prev) => !prev)}
				aria-expanded={open}
				aria-haspopup="true"
				aria-busy={saving}
				aria-label={m.lang_switcher_label()}
			>
				<span
					className="material-symbols-outlined pnav-lang-icon"
					aria-hidden="true"
				>
					language
				</span>
				<span className="pnav-lang-code">{currentLocale.toUpperCase()}</span>
			</button>
			{open && (
				<div
					className="pnav-lang-dropdown"
					role="menu"
					aria-label={m.lang_switcher_label()}
				>
					{locales.map((loc) => (
						<button
							type="button"
							key={loc}
							role="menuitem"
							className={`pnav-lang-option${loc === currentLocale ? " pnav-lang-active" : ""}`}
							lang={loc}
							onClick={() => switchLocale(loc)}
						>
							{labelFor(LOCALE_LABELS, loc, loc)}
						</button>
					))}
				</div>
			)}
			{/* Revisión de la PR #728: un 503 no puede pasar desapercibido.
			    Se oculta con el desplegable abierto para no solaparse con él. */}
			{saveError && !open && (
				<div className="pnav-lang-error" role="alert">
					<span>{m.lang_save_error()}</span>
					<button
						type="button"
						className="pnav-lang-retry"
						onClick={() => void saveLatestChoice()}
					>
						{m.lang_save_retry()}
					</button>
				</div>
			)}
		</div>
	);
}

export function PublicNavIsland() {
	const [user, setUser] = useState<NavUser | null>(null);
	const [loading, setLoading] = useState(true);
	const [menuOpen, setMenuOpen] = useState(false);
	const menuRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		void (async () => {
			try {
				const api = await getApiClient();
				const session = await api.getSession();
				setUser(session?.user ? await toNavUser(session.user) : null);
			} catch {
				setUser(null);
			} finally {
				setLoading(false);
			}
		})();
	}, []);

	// Close menu when clicking outside
	useEffect(() => {
		if (!menuOpen) return;
		function handleClick(e: MouseEvent) {
			if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
				setMenuOpen(false);
			}
		}
		function handleEscape(e: KeyboardEvent) {
			if (e.key === "Escape") setMenuOpen(false);
		}
		document.addEventListener("mousedown", handleClick);
		document.addEventListener("keydown", handleEscape);
		return () => {
			document.removeEventListener("mousedown", handleClick);
			document.removeEventListener("keydown", handleEscape);
		};
	}, [menuOpen]);

	async function handleSignOut() {
		setMenuOpen(false);
		try {
			const api = await getApiClient();
			await api.signOut();
			window.location.href = url("");
		} catch {
			window.location.href = url("");
		}
	}

	const helpHref = url(buildHelpHref());

	// While loading, show language switcher and reserve space for auth actions
	if (loading) {
		return (
			<div className="pnav-actions">
				<a href={helpHref} className="pnav-nav-link">
					<span
						className="material-symbols-outlined pnav-btn-icon"
						aria-hidden="true"
					>
						help
					</span>
					{m.footer_help()}
				</a>
				<LanguageSwitcher signedIn={false} />
				<div className="pnav-placeholder" aria-hidden="true" />
			</div>
		);
	}

	// Not logged in → show Acceder + Publicar
	if (!user) {
		return (
			<div className="pnav-actions">
				<a href={helpHref} className="pnav-nav-link">
					<span
						className="material-symbols-outlined pnav-btn-icon"
						aria-hidden="true"
					>
						help
					</span>
					{m.footer_help()}
				</a>
				<LanguageSwitcher signedIn={false} />
				<a href={url("login")} className="pnav-btn-acceder">
					{m.nav_login()}
				</a>
				<a href={url("login")} className="pnav-btn-publicar">
					{m.nav_publish()}
				</a>
			</div>
		);
	}

	// Logged in → show extra nav links + Publicar (if author+) + avatar dropdown
	const isHighRole = HIGH_ROLES.has(user.role);
	const canPublish = user.role !== "reader";
	const displayName = user.name || user.email.split("@")[0] || user.email;

	return (
		<div className="pnav-actions">
			{/* Extra nav links visible only when authenticated */}
			<a href={helpHref} className="pnav-nav-link">
				<span
					className="material-symbols-outlined pnav-btn-icon"
					aria-hidden="true"
				>
					help
				</span>
				{m.footer_help()}
			</a>
			<a href={url("perfil?tab=resources")} className="pnav-nav-link">
				{m.nav_my_resources()}
			</a>
			{isHighRole && (
				<a href={url("admin")} className="pnav-nav-link">
					{m.nav_admin()}
				</a>
			)}

			{canPublish && (
				<a href={url("nuevo")} className="pnav-btn-publicar">
					<span
						className="material-symbols-outlined pnav-btn-icon"
						aria-hidden="true"
					>
						add_circle
					</span>
					{m.nav_publish()}
				</a>
			)}

			<LanguageSwitcher signedIn accountLanguage={user.language} />

			<div className="pnav-user" ref={menuRef}>
				<button
					type="button"
					className="pnav-avatar-btn"
					onClick={() => setMenuOpen((prev) => !prev)}
					aria-expanded={menuOpen}
					aria-haspopup="true"
					aria-label={m.nav_user_menu({ name: displayName })}
				>
					<UserAvatar
						src={user.avatarUrl}
						name={displayName}
						className="pnav-avatar-img"
						fallbackClassName="pnav-avatar-fallback"
					/>
				</button>

				{menuOpen && (
					<div
						className="pnav-dropdown"
						role="menu"
						aria-label={m.nav_user_menu_label()}
					>
						<div className="pnav-dropdown-header">
							<UserAvatar
								src={user.avatarUrl}
								name={displayName}
								className="pnav-dropdown-avatar"
								fallbackClassName="pnav-dropdown-avatar pnav-dropdown-avatar-fallback"
							/>
							<div className="pnav-dropdown-info">
								<span className="pnav-dropdown-name">{displayName}</span>
								<span className="pnav-dropdown-email">{user.email}</span>
							</div>
						</div>

						<div className="pnav-dropdown-divider" />

						<a
							href={url("perfil")}
							className="pnav-dropdown-item"
							role="menuitem"
						>
							<span className="material-symbols-outlined" aria-hidden="true">
								person
							</span>
							{m.nav_profile()}
						</a>

						<a
							href={url("perfil?tab=resources")}
							className="pnav-dropdown-item"
							role="menuitem"
						>
							<span className="material-symbols-outlined" aria-hidden="true">
								library_books
							</span>
							{m.nav_my_resources()}
						</a>

						<a
							href={url("perfil?tab=favorites")}
							className="pnav-dropdown-item"
							role="menuitem"
						>
							<span className="material-symbols-outlined" aria-hidden="true">
								bookmark
							</span>
							{m.nav_favorites()}
						</a>

						<a
							href={url("perfil?tab=communities")}
							className="pnav-dropdown-item"
							role="menuitem"
						>
							<span className="material-symbols-outlined" aria-hidden="true">
								groups
							</span>
							{m.community_my_communities()}
						</a>

						{isHighRole && (
							<>
								<div className="pnav-dropdown-divider" />
								<a
									href={url("admin")}
									className="pnav-dropdown-item"
									role="menuitem"
								>
									<span
										className="material-symbols-outlined"
										aria-hidden="true"
									>
										admin_panel_settings
									</span>
									{m.nav_admin()}
								</a>
							</>
						)}

						<div className="pnav-dropdown-divider" />

						<button
							type="button"
							className="pnav-dropdown-item pnav-dropdown-signout"
							role="menuitem"
							onClick={handleSignOut}
						>
							<span className="material-symbols-outlined" aria-hidden="true">
								logout
							</span>
							{m.nav_sign_out()}
						</button>
					</div>
				)}
			</div>
		</div>
	);
}
