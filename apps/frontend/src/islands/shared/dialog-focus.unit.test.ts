import { describe, expect, test } from "bun:test";
import {
	type FocusTarget,
	focusFirst,
	handleDialogKeyDown,
} from "./dialog-focus.ts";

class FakeFocusable implements FocusTarget {
	focused = false;
	focus() {
		this.focused = true;
	}
}

function keyEvent(key: string, shiftKey = false) {
	const event = {
		key,
		shiftKey,
		prevented: false,
		preventDefault() {
			event.prevented = true;
		},
	};
	return event;
}

describe("foco del diálogo modal", () => {
	test("enfoca el primer control y dice si lo ha hecho", () => {
		const first = new FakeFocusable();
		const second = new FakeFocusable();

		expect(focusFirst([first, second])).toBe(true);
		expect(first.focused).toBe(true);
		expect(second.focused).toBe(false);
		expect(focusFirst([])).toBe(false);
	});

	test("Escape cierra el diálogo y frena el evento", () => {
		let closed = 0;
		const event = keyEvent("Escape");

		const handled = handleDialogKeyDown(event, {
			focusables: [],
			activeElement: null,
			onClose: () => {
				closed += 1;
			},
		});

		expect(handled).toBe(true);
		expect(event.prevented).toBe(true);
		expect(closed).toBe(1);
	});

	test("Tab en el último control vuelve al primero", () => {
		const first = new FakeFocusable();
		const last = new FakeFocusable();
		const event = keyEvent("Tab");

		const handled = handleDialogKeyDown(event, {
			focusables: [first, last],
			activeElement: last,
			onClose: () => undefined,
		});

		expect(handled).toBe(true);
		expect(event.prevented).toBe(true);
		expect(first.focused).toBe(true);
	});

	test("Mayús+Tab en el primero salta al último", () => {
		const first = new FakeFocusable();
		const last = new FakeFocusable();
		const event = keyEvent("Tab", true);

		const handled = handleDialogKeyDown(event, {
			focusables: [first, last],
			activeElement: first,
			onClose: () => undefined,
		});

		expect(handled).toBe(true);
		expect(event.prevented).toBe(true);
		expect(last.focused).toBe(true);
	});

	test("Tab en medio no se intercepta", () => {
		const first = new FakeFocusable();
		const middle = new FakeFocusable();
		const last = new FakeFocusable();
		const event = keyEvent("Tab");

		const handled = handleDialogKeyDown(event, {
			focusables: [first, middle, last],
			activeElement: middle,
			onClose: () => undefined,
		});

		expect(handled).toBe(false);
		expect(event.prevented).toBe(false);
	});

	test("otra tecla no hace nada", () => {
		const event = keyEvent("Enter");

		expect(
			handleDialogKeyDown(event, {
				focusables: [new FakeFocusable()],
				activeElement: null,
				onClose: () => undefined,
			}),
		).toBe(false);
		expect(event.prevented).toBe(false);
	});
});
