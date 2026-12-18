import { useEffect, useRef, useState } from "react";
import "../../lib/paraglide-client.ts";
import {
	type AccountLanguageSync,
	createAccountLanguageSync,
	type LanguageSession,
	type LanguageSyncState,
} from "../../lib/account-language-sync.ts";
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

/** Ruta actual con el prefijo de `locale` en lugar del idioma activo. */
function localizedHref(locale: string): string {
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
		locale === baseLocale ? base + cleanPath : `${base}${locale}/${cleanPath}`;
	return newPath + window.location.search;
}

function LanguageSwitcher({
	sync,
	syncState,
}: {
	/** Vive en `PublicNavIsland`: sobrevive al cambio de cargando a con sesión. */
	sync: AccountLanguageSync;
	syncState: LanguageSyncState;
}) {
	const [open, setOpen] = useState(false);
	const ref = useRef<HTMLDivElement>(null);
	const currentLocale = getLocale();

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

	function switchLocale(locale: string) {
		setOpen(false);
		// #570, #758: con sesión, el idioma se guarda en la cuenta antes de
		// navegar; si la sesión aún carga, se espera a saber si la hay.
		void sync.choose(locale);
	}

	return (
		<div className="pnav-lang-switcher" ref={ref}>
			<button
				type="button"
				className="pnav-lang-btn"
				onClick={() => setOpen((prev) => !prev)}
				aria-expanded={open}
				aria-haspopup="true"
				aria-busy={syncState.saving}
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
			{syncState.failed && !open && (
				<div className="pnav-lang-error" role="alert">
					<span>{m.lang_save_error()}</span>
					<button
						type="button"
						className="pnav-lang-retry"
						onClick={() => void sync.retry()}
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
	const [languageState, setLanguageState] = useState<LanguageSyncState>({
		saving: false,
		failed: false,
	});
	// #758: el selector se crea una vez y espera a la sesión con esta promesa,
	// así una elección hecha mientras carga no se trata como anónima.
	const [{ languageSync, resolveSession }] = useState(() => {
		let resolveSession: (session: LanguageSession) => void = () => {};
		const session = new Promise<LanguageSession>((resolve) => {
			resolveSession = resolve;
		});
		const languageSync = createAccountLanguageSync({
			session,
			save: async (language) => (await getApiClient()).updateLanguage(language),
			navigate: (language) => {
				window.location.href = localizedHref(language);
			},
			onChange: setLanguageState,
		});
		return { languageSync, resolveSession };
	});

	useEffect(() => {
		void (async () => {
			try {
				const api = await getApiClient();
				const session = await api.getSession();
				resolveSession(
					session?.user
						? { authenticated: true, language: session.user.language }
						: { authenticated: false },
				);
				setUser(session?.user ? await toNavUser(session.user) : null);
			} catch {
				resolveSession({ authenticated: false });
				setUser(null);
			} finally {
				setLoading(false);
			}
		})();
	}, [resolveSession]);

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
				<LanguageSwitcher sync={languageSync} syncState={languageState} />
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
				<LanguageSwitcher sync={languageSync} syncState={languageState} />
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

			<LanguageSwitcher sync={languageSync} syncState={languageState} />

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
