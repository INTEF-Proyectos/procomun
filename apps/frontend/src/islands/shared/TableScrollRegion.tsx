import { type ReactNode, useEffect, useRef, useState } from "react";
import * as m from "../../paraglide/messages.js";

/**
 * Box where a wide table scrolls sideways. It is a keyboard stop only while
 * something is cut off, so tables that fit add no extra Tab press (#819).
 */
export function TableScrollRegion({ children }: { children: ReactNode }) {
	const ref = useRef<HTMLDivElement>(null);
	const [scrolls, setScrolls] = useState(false);

	useEffect(() => {
		const box = ref.current;
		if (!box) return;
		const observer = new ResizeObserver(() =>
			setScrolls(box.scrollWidth > box.clientWidth),
		);
		observer.observe(box);
		// The table grows when its rows arrive; the box may not.
		if (box.firstElementChild) observer.observe(box.firstElementChild);
		return () => observer.disconnect();
	}, []);

	return (
		<div
			ref={ref}
			className="admin-table-overflow"
			{...(scrolls && {
				tabIndex: 0,
				role: "region",
				"aria-label": m.table_scroll_region(),
			})}
		>
			{children}
		</div>
	);
}
