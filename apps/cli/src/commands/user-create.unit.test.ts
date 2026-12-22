import {
	afterEach,
	beforeEach,
	expect,
	type Mock,
	spyOn,
	test,
} from "bun:test";
import * as schema from "@procomun/db/schema";
import { verifyPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { getDb } from "../../../api/src/db.ts";
import { userCreate } from "./user-create.ts";
import { userList } from "./user-list.ts";

/**
 * #808: both commands opened their own PGlite and ignored DATABASE_URL, so on
 * a PostgreSQL server the account was never created. They must use the same
 * database as the API, which is the one `getDb()` returns.
 */
const PREFIX = `cli${Date.now().toString(36)}`;
const PASSWORD = "Local-test-pass-1";
let log: Mock<typeof console.log>;
let error: Mock<typeof console.error>;
let exit: Mock<typeof process.exit>;

beforeEach(() => {
	log = spyOn(console, "log").mockImplementation(() => {});
	error = spyOn(console, "error").mockImplementation(() => {});
	exit = spyOn(process, "exit").mockImplementation((code) => {
		throw new Error(`exit ${code}`);
	});
});
afterEach(() => {
	for (const mock of [log, error, exit]) mock.mockRestore();
});

const create = (email: string, role = "admin") =>
	userCreate([
		...["--email", email, "--name", "Admin", "--role", role],
		...["--password", PASSWORD],
	]);
const findUsers = (email: string) =>
	getDb().db.select().from(schema.user).where(eq(schema.user.email, email));

test("crea la cuenta en la base configurada, con una contraseña válida, y user:list la muestra", async () => {
	const email = `${PREFIX}-ana@example.org`;
	await create(email);
	const [created] = await findUsers(email);
	expect(created).toMatchObject({
		role: "admin",
		isActive: true,
		emailVerified: true,
	});
	const [credentials] = await getDb()
		.db.select()
		.from(schema.account)
		.where(eq(schema.account.userId, created?.id ?? ""));
	expect(credentials?.providerId).toBe("credential");
	expect(
		await verifyPassword({
			hash: credentials?.password ?? "",
			password: PASSWORD,
		}),
	).toBe(true);

	log.mockClear();
	await userList();
	expect(log).toHaveBeenCalledWith(
		expect.stringContaining(`${email} — Admin [admin] (activo)`),
	);
});

test("un correo repetido da un error claro y no crea otra cuenta", async () => {
	const email = `${PREFIX}-bea@example.org`;
	await create(email, "author");
	await expect(create(email.toUpperCase())).rejects.toThrow("exit 1");
	expect(error).toHaveBeenCalledWith(
		expect.stringContaining("ya existe un usuario con email"),
	);
	const found = await findUsers(email);
	expect(found.map((row) => row.role)).toEqual(["author"]);
});

test("si no se guarda la contraseña, no queda la cuenta a medias", async () => {
	const { db } = getDb();
	const email = `${PREFIX}-eva@example.org`;
	const duplicated = crypto.randomUUID();
	const uuid = spyOn(crypto, "randomUUID").mockReturnValue(duplicated);
	try {
		await create(`${PREFIX}-dani@example.org`);
		// A free user id with a taken account id: only the second insert fails.
		uuid.mockReturnValueOnce("00000000-0000-4000-8000-000000000808");
		await expect(create(email)).rejects.toThrow();
	} finally {
		uuid.mockRestore();
	}
	const rows = await db
		.select()
		.from(schema.user)
		.where(eq(schema.user.email, email));
	expect(rows).toEqual([]);
});

test("rechaza un rol desconocido y la falta de datos", async () => {
	await expect(create(`${PREFIX}-x@example.org`, "jefa")).rejects.toThrow(
		"exit 1",
	);
	await expect(userCreate(["--email", "x@example.org"])).rejects.toThrow(
		"exit 1",
	);
	expect(await findUsers(`${PREFIX}-x@example.org`)).toEqual([]);
});
