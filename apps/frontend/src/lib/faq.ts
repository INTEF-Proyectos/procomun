/** Same limits as the API (#807). */
export const FAQ_QUESTION_MAX = 200;
export const FAQ_ANSWER_MAX = 2000;

export type FaqMove = "up" | "down";

/** Ids in the order left by moving `id` one place, or null if it cannot move. */
export function moveFaqEntry(
	entries: readonly { id: string }[],
	id: string,
	move: FaqMove,
): string[] | null {
	const ids = entries.map((entry) => entry.id);
	const from = ids.indexOf(id);
	const to = move === "up" ? from - 1 : from + 1;
	if (from < 0 || to < 0 || to >= ids.length) return null;
	ids.splice(from, 1);
	ids.splice(to, 0, id);
	return ids;
}
