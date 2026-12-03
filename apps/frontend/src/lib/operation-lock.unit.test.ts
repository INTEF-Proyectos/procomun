import { describe, expect, test } from "bun:test";
import { createOperationLock } from "./operation-lock.ts";

// #657: un doble clic en «Publicar» lanzaba dos guardados seguidos.
describe("createOperationLock (#657)", () => {
	test("la segunda entrada se rechaza mientras dura la primera", () => {
		const lock = createOperationLock();
		expect(lock.tryAcquire()).toBe(true);
		expect(lock.tryAcquire()).toBe(false);
		expect(lock.held).toBe(true);
	});

	test("tras soltarlo se puede reintentar", () => {
		const lock = createOperationLock();
		lock.tryAcquire();
		lock.release();
		expect(lock.held).toBe(false);
		expect(lock.tryAcquire()).toBe(true);
	});

	test("avisa de cada cambio para deshabilitar los botones", () => {
		const changes: boolean[] = [];
		const lock = createOperationLock((held) => changes.push(held));
		lock.tryAcquire();
		lock.tryAcquire();
		lock.release();
		lock.release();
		expect(changes).toEqual([true, false]);
	});
});
