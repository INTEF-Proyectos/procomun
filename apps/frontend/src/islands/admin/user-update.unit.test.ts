import { describe, expect, test } from "bun:test";
import { runUserUpdate } from "./user-update.ts";

describe("runUserUpdate (#719)", () => {
	test("devuelve ok y llama a la API con los datos pedidos", async () => {
		const calls: Array<[string, Record<string, unknown>]> = [];
		const outcome = await runUserUpdate(
			{
				updateUser: async (id, data) => {
					calls.push([id, data]);
					return { ok: true };
				},
			},
			"u-1",
			{ role: "curator" },
		);

		expect(outcome).toEqual({ ok: true });
		expect(calls).toEqual([["u-1", { role: "curator" }]]);
	});

	test("propaga el error de la API", async () => {
		const outcome = await runUserUpdate(
			{
				updateUser: async () => ({
					ok: false,
					error: "Permisos insuficientes",
				}),
			},
			"u-1",
			{ isActive: false },
		);

		expect(outcome).toEqual({ ok: false, error: "Permisos insuficientes" });
	});

	test("convierte una excepción de red en un error visible", async () => {
		const outcome = await runUserUpdate(
			{
				updateUser: async () => {
					throw new Error("sin red");
				},
			},
			"u-1",
			{ name: "Nuevo nombre" },
		);

		expect(outcome.ok).toBe(false);
		if (!outcome.ok) expect(outcome.error.length).toBeGreaterThan(0);
	});
});
