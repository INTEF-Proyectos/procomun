import { describe, expect, test } from "bun:test";
import {
	accountMaintenanceLink,
	buildAccountRemovalNoticeEmail,
	buildResourceWithdrawalEmail,
	formatMaintenanceDate,
	resourceMaintenanceLink,
} from "./maintenance.ts";

/*
 * Correos del mantenimiento (#664): localizados con el idioma de la cuenta
 * (#570), con el enlace al recurso y la fecha límite.
 */

const ENV = { FRONTEND_URL: "https://procomun.example/" };

describe("correos de mantenimiento", () => {
	test("el enlace del recurso conserva la base y añade el idioma", () => {
		expect(resourceMaintenanceLink("mi-recurso", ENV, "es")).toBe(
			"https://procomun.example/recurso?slug=mi-recurso",
		);
		expect(resourceMaintenanceLink("mi-recurso", ENV, "ca")).toBe(
			"https://procomun.example/ca/recurso?slug=mi-recurso",
		);
		expect(accountMaintenanceLink(ENV, "gl")).toBe(
			"https://procomun.example/gl/login",
		);
	});

	test("formatea la fecha límite en el idioma de la cuenta", () => {
		const date = new Date("2027-03-15T12:00:00Z");
		expect(formatMaintenanceDate(date, "es")).toContain("2027");
		expect(formatMaintenanceDate(date, "en")).toContain("2027");
		expect(formatMaintenanceDate(date, "es")).not.toBe(
			formatMaintenanceDate(date, "en"),
		);
	});

	test("el aviso de retirada lleva motivo, enlace y fecha límite", () => {
		const message = buildResourceWithdrawalEmail({
			email: "ana@ejemplo.test",
			language: "es",
			resourceTitle: "Fracciones en el aula",
			resourceUrl: "https://procomun.example/recurso?slug=fracciones",
			deadline: new Date("2027-03-15T12:00:00Z"),
		});
		expect(message.to).toBe("ana@ejemplo.test");
		expect(message.subject).toContain("Fracciones en el aula");
		expect(message.text).toContain("Fracciones en el aula");
		expect(message.text).toContain(
			"https://procomun.example/recurso?slug=fracciones",
		);
		expect(message.text).toContain("2027");
		expect(message.text).toContain("12 meses");
	});

	test("el aviso de baja de cuenta se traduce y lleva el plazo", () => {
		const spanish = buildAccountRemovalNoticeEmail({
			email: "ana@ejemplo.test",
			language: "es",
			accountUrl: "https://procomun.example/login",
			deadline: new Date("2027-01-13T09:00:00Z"),
		});
		const english = buildAccountRemovalNoticeEmail({
			email: "ana@ejemplo.test",
			language: "en",
			accountUrl: "https://procomun.example/login",
			deadline: new Date("2027-01-13T09:00:00Z"),
		});
		expect(spanish.text).toContain("seis meses");
		expect(spanish.text).toContain("https://procomun.example/login");
		expect(english.text).not.toBe(spanish.text);
		expect(english.text).toContain("https://procomun.example/login");
	});
});
