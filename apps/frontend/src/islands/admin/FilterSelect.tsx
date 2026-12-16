import { useEffect, useRef, useState } from "react";

/**
 * Selector de filtro con búsqueda en servidor y carga incremental (#727).
 *
 * El panel no puede depender de una única consulta con `limit=100`: con más
 * etiquetas o colecciones, las siguientes no se podían elegir. Aquí se busca
 * por texto y se piden páginas con «Cargar más».
 */

export interface FilterOption {
	value: string;
	label: string;
}

export interface FilterOptionsPage {
	data: FilterOption[];
	total: number;
}

export interface FilterOptionsRequest {
	q: string;
	limit: number;
	offset: number;
}

export interface FilterSelectProps {
	id: string;
	label: string;
	emptyLabel: string;
	searchPlaceholder: string;
	value: string;
	onChange: (value: string) => void;
	load: (request: FilterOptionsRequest) => Promise<FilterOptionsPage>;
}

const PAGE_SIZE = 50;

export function FilterSelect({
	id,
	label,
	emptyLabel,
	searchPlaceholder,
	value,
	onChange,
	load,
}: FilterSelectProps) {
	const [query, setQuery] = useState("");
	const [appliedQuery, setAppliedQuery] = useState("");
	const [options, setOptions] = useState<FilterOption[]>([]);
	const [total, setTotal] = useState(0);
	const [loading, setLoading] = useState(false);
	const [selected, setSelected] = useState<FilterOption | null>(null);
	// Solo aplica la respuesta de la consulta vigente: escribir rápido o
	// cambiar de búsqueda no puede dejar opciones de una consulta anterior.
	const requestSeq = useRef(0);

	useEffect(() => {
		const requestId = ++requestSeq.current;
		setLoading(true);
		load({ q: appliedQuery, limit: PAGE_SIZE, offset: 0 })
			.then((result) => {
				if (requestId !== requestSeq.current) return;
				setOptions(result.data);
				setTotal(result.total);
			})
			.catch(() => {
				if (requestId !== requestSeq.current) return;
				setOptions([]);
				setTotal(0);
			})
			.finally(() => {
				if (requestId === requestSeq.current) setLoading(false);
			});
	}, [appliedQuery, load]);

	useEffect(() => {
		if (!value) setSelected(null);
	}, [value]);

	async function loadMore() {
		const requestId = ++requestSeq.current;
		setLoading(true);
		try {
			const result = await load({
				q: appliedQuery,
				limit: PAGE_SIZE,
				offset: options.length,
			});
			if (requestId !== requestSeq.current) return;
			setOptions((previous) => [...previous, ...result.data]);
			setTotal(result.total);
		} catch {
			if (requestId !== requestSeq.current) return;
		} finally {
			if (requestId === requestSeq.current) setLoading(false);
		}
	}

	function applySearch() {
		setAppliedQuery(query.trim());
	}

	function selectOption(next: string) {
		const option = visibleOptions.find((item) => item.value === next) ?? null;
		setSelected(option);
		onChange(next);
	}

	// La opción elegida sigue visible aunque la búsqueda ya no la devuelva.
	const visibleOptions =
		selected && !options.some((item) => item.value === selected.value)
			? [selected, ...options]
			: options;

	return (
		<div className="admin-filter-search">
			<label className="admin-filter-label" htmlFor={id}>
				{label}
			</label>
			<div className="admin-search-wrap">
				<input
					type="search"
					className="admin-search-input"
					aria-label={`Buscar ${label.toLowerCase()}`}
					placeholder={searchPlaceholder}
					value={query}
					onChange={(event) => setQuery(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter") {
							event.preventDefault();
							applySearch();
						}
					}}
				/>
				<span
					className="material-symbols-outlined admin-search-icon"
					aria-hidden="true"
				>
					search
				</span>
			</div>
			<select
				id={id}
				className="admin-search-input"
				value={value}
				onChange={(event) => selectOption(event.target.value)}
			>
				<option value="">{emptyLabel}</option>
				{visibleOptions.map((option) => (
					<option key={option.value} value={option.value}>
						{option.label}
					</option>
				))}
			</select>
			<div className="admin-options-status">
				<span className="admin-pagination-info">
					{options.length.toLocaleString("es-ES")} de{" "}
					{total.toLocaleString("es-ES")}
				</span>
				{options.length < total ? (
					<button
						type="button"
						className="admin-action-btn"
						disabled={loading}
						onClick={() => void loadMore()}
					>
						Cargar más
					</button>
				) : null}
			</div>
		</div>
	);
}
