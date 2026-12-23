import {
	afterAll,
	afterEach,
	beforeEach,
	describe,
	expect,
	setDefaultTimeout,
	test,
} from "bun:test";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * #787: runs the real release scripts with fake `curl`, `docker` and `gh` in
 * PATH. The fakes keep the registry tags as files and log the calls, so no test
 * touches the network.
 */
const SHA = "0123456789abcdef0123456789abcdef01234567";
const SECRET = "registry-secret";
const APP = "intef-proyectos/procomun";
const THUMBNAILER = `${APP}-thumbnailer`;
const IMAGES = [APP, THUMBNAILER];
const digestOf = (char: string) => `sha256:${char.repeat(64)}`;
const TESTED: Record<string, string> = {
	[APP]: digestOf("a"),
	[THUMBNAILER]: digestOf("b"),
};

// Each case starts dozens of short processes: slow on a busy machine.
setDefaultTimeout(30_000);

// Answers from $FAKE/answers win; otherwise the tag files decide, as GHCR does.
const FAKE_CURL = `#!/usr/bin/env bash
config="$(cat)"
echo "curl $*" >> "$FAKE/argv"
while (($#)); do
  case "$1" in
    --output) body="$2"; shift ;;
    https://ghcr.io/*) path="\${1#https://ghcr.io/}" ;;
  esac
  shift
done
case "$path" in
  token*) key="token \${path##*repository:}"; key="\${key%:pull}"; auth="$SECRET" ;;
  *) key="\${path#v2/}"; key="\${key/\\/manifests\\// }"; auth="Bearer pull-token" ;;
esac
key="\${key//\\//_}"
if [[ -f "$FAKE/answers/$key" ]]; then
  { read -r status; read -r digest; } < "$FAKE/answers/$key"
  [[ "$status" == exit* ]] && exit "\${status#exit}"
  tail -n +3 "$FAKE/answers/$key" > "$body"
  printf '%s %s' "$status" "$digest"
elif [[ "$config" != *"$auth"* ]]; then
  printf '401 '
elif [[ "$key" == token* ]]; then
  echo '{"token":"pull-token"}' > "$body"
  printf '200 '
elif [[ -f "$FAKE/tags/$key" ]]; then
  echo '{}' > "$body"
  printf '200 %s' "$(cat "$FAKE/tags/$key")"
else
  echo '{"errors":[{"code":"MANIFEST_UNKNOWN","message":"manifest unknown"}]}' > "$body"
  printf '404 '
fi
`;

// Only accepts `buildx imagetools create ... --tag <name>:<tag> <name>@<digest>`.
const FAKE_DOCKER = `#!/usr/bin/env bash
echo "docker $*" >> "$FAKE/writes"
[[ "$1 $2 $3" == "buildx imagetools create" ]] || exit 64
source="\${@: -1}"
while [[ "$1" != --tag ]]; do shift; done
key="\${2#ghcr.io/}"; key="\${key/:/ }"; key="\${key//\\//_}"
[[ -f "$FAKE/broken/$key" ]] && exit 1
echo "\${source#*@}" > "$FAKE/tags/$key"
`;

// The fakes are shared; each test has its own registry state in $FAKE.
const bin = mkdtempSync(join(tmpdir(), "promote-release-bin-"));
const install = (dir: string, name: string, script: string) => {
	mkdirSync(join(bin, dir), { recursive: true });
	writeFileSync(join(bin, dir, name), script, { mode: 0o755 });
};
install("default", "curl", FAKE_CURL);
install("default", "docker", FAKE_DOCKER);
afterAll(() => rmSync(bin, { recursive: true, force: true }));

let fake = "";
const fileFor = (kind: string, key: string) =>
	join(fake, kind, key.replaceAll("/", "_"));
const setTag = (name: string, tag: string, digest: string) =>
	writeFileSync(fileFor("tags", `${name} ${tag}`), `${digest}\n`);
const setAnswer = (key: string, status: string, digest = "", body = "") =>
	writeFileSync(fileFor("answers", key), `${status}\n${digest}\n${body}`);
const read = (file: string) =>
	existsSync(join(fake, file)) ? readFileSync(join(fake, file), "utf8") : "";
const writes = () => read("writes").split("\n").filter(Boolean);
const publishedDigest = (name: string) =>
	read(`tags/${`${name} 1.2.3`.replaceAll("/", "_")}`).trim();

const run = (command: string[], override = "default") => {
	const result = Bun.spawnSync(command, {
		env: {
			PATH: `${join(bin, override)}:${join(bin, "default")}:${process.env.PATH}`,
			FAKE: fake,
			SECRET,
			GITHUB_ACTOR: "someone",
			GITHUB_TOKEN: SECRET,
			GITHUB_REPOSITORY: "INTEF-Proyectos/procomun",
			GITHUB_SHA: SHA,
			GITHUB_REF_NAME: "v1.2.3",
			GITHUB_OUTPUT: join(fake, "output"),
		},
	});
	return {
		exitCode: result.exitCode,
		log: result.stdout.toString() + result.stderr.toString(),
	};
};
const promote = (override?: string) =>
	run(["bash", "scripts/promote-release.sh"], override);

beforeEach(() => {
	fake = mkdtempSync(join(tmpdir(), "promote-release-"));
	for (const dir of ["tags", "answers", "broken"]) {
		mkdirSync(join(fake, dir));
	}
	for (const name of IMAGES) setTag(name, `sha-${SHA}`, TESTED[name] ?? "");
});
afterEach(() => rmSync(fake, { recursive: true, force: true }));

describe("promote-release.sh publishes", () => {
	const expectPublished = () => {
		const { exitCode, log } = promote();
		expect(log).not.toContain("::error::");
		expect(exitCode).toBe(0);
		for (const name of IMAGES) {
			expect(publishedDigest(name)).toBe(TESTED[name] ?? "");
		}
		expect(read("output")).toBe(
			`app=ghcr.io/${APP}:1.2.3@${TESTED[APP]}\nthumbnailer=ghcr.io/${THUMBNAILER}:1.2.3@${TESTED[THUMBNAILER]}\n`,
		);
		expect(log + read("argv")).not.toContain(SECRET);
	};

	test("both images when neither exists", () => {
		expectPublished();
		expect(writes()).toEqual(
			IMAGES.map(
				(name) =>
					`docker buildx imagetools create --prefer-index=false --tag ghcr.io/${name}:1.2.3 ghcr.io/${name}@${TESTED[name]}`,
			),
		);
	});

	test("nothing when both already have the tested digest", () => {
		for (const name of IMAGES) setTag(name, "1.2.3", TESTED[name] ?? "");
		expectPublished();
		expect(writes()).toEqual([]);
	});

	test.each(IMAGES)("only the missing one when %s is already there", (name) => {
		setTag(name, "1.2.3", TESTED[name] ?? "");
		expectPublished();
		expect(writes()).toHaveLength(1);
		expect(writes()[0]).not.toContain(`ghcr.io/${name}:1.2.3 `);
	});

	test("the second image on a new run if its first write failed", () => {
		const broken = fileFor("broken", `${THUMBNAILER} 1.2.3`);
		writeFileSync(broken, "");
		expect(promote().exitCode).not.toBe(0);
		expect(publishedDigest(APP)).toBe(TESTED[APP] ?? "");
		expect(publishedDigest(THUMBNAILER)).toBe("");
		expect(read("output")).toBe("");

		rmSync(broken);
		rmSync(join(fake, "writes"));
		expectPublished();
		expect(writes()).toHaveLength(1);
		expect(writes()[0]).toContain(`ghcr.io/${THUMBNAILER}:1.2.3`);
	});
});

describe.each(IMAGES)("promote-release.sh writes nothing if %s", (name) => {
	const version = `${name} 1.2.3`;
	const source = `${name} sha-${SHA}`;
	const cases: [string, RegExp, () => void][] = [
		[
			"already has another digest",
			/already points to another image/,
			() => setTag(name, "1.2.3", digestOf("c")),
		],
		[
			"has no tested image",
			/No tested image/,
			() => rmSync(fileFor("tags", source)),
		],
		["cannot be reached", /reach/, () => setAnswer(version, "exit28")],
		["answers 401", /HTTP 401/, () => setAnswer(version, "401")],
		["answers 403", /HTTP 403/, () => setAnswer(version, "403")],
		["answers 503", /HTTP 503/, () => setAnswer(version, "503")],
		["is redirected", /HTTP 302/, () => setAnswer(version, "302")],
		["answers an empty 404", /HTTP 404/, () => setAnswer(version, "404")],
		[
			"answers a 404 with another code",
			/HTTP 404/,
			() =>
				setAnswer(version, "404", "", '{"errors":[{"code":"NAME_UNKNOWN"}]}'),
		],
		[
			"answers a 404 that is not JSON",
			/HTTP 404/,
			() => setAnswer(version, "404", "", "<h1>MANIFEST_UNKNOWN</h1>"),
		],
		["answers without digest", /digest/, () => setAnswer(version, "200")],
		[
			"answers a malformed digest",
			/digest/,
			() => setAnswer(version, "200", "sha256:abc"),
		],
		[
			"has a malformed source digest",
			/digest/,
			() => setAnswer(source, "200", "sha256:abc"),
		],
		[
			"is denied a token",
			/token.*HTTP 403/,
			() => setAnswer(`token ${name}`, "403"),
		],
		[
			"gets no token",
			/token/,
			() => setAnswer(`token ${name}`, "200", "", "{}"),
		],
	];
	test.each(cases)("%s", (_, error, arrange) => {
		arrange();
		const { exitCode, log } = promote();
		expect(writes()).toEqual([]);
		expect(exitCode).not.toBe(0);
		expect(log).toMatch(error);
		expect(read("output")).toBe("");
	});
});

test("stops before the second image if the first one ends with another digest", () => {
	install(
		"wrong-digest",
		"docker",
		FAKE_DOCKER.replace(`"\${source#*@}"`, `"${digestOf("d")}"`),
	);
	const { exitCode, log } = promote("wrong-digest");
	expect(exitCode).not.toBe(0);
	expect(log).toContain("does not match the tested image");
	expect(writes()).toHaveLength(1);
});

describe("release.yml", () => {
	const { concurrency, jobs } = Bun.YAML.parse(
		readFileSync(".github/workflows/release.yml", "utf8"),
	) as {
		concurrency: unknown;
		jobs: Record<
			string,
			{ steps: { id?: string; name?: string; run?: string }[] }
		>;
	};

	test("runs the script, one run at a time for each version", () => {
		expect(jobs.promote?.steps.find((step) => step.id === "promote")?.run).toBe(
			"bash scripts/promote-release.sh",
		);
		expect(concurrency).toEqual({
			group: `release-\${{ github.ref }}`,
			"cancel-in-progress": false,
		});
	});

	const draft =
		jobs["draft-release"]?.steps.find(
			(step) => step.name === "Create draft release",
		)?.run ?? "";
	test.each([
		["creates the draft if there is none", "", 0, 1],
		["keeps an existing release", "https://example.org/release", 0, 0],
		["stops if the lookup fails", "", 1, 0],
	])("%s", (_, found, lookupExit, created) => {
		install(
			"gh",
			"gh",
			`#!/usr/bin/env bash
if [[ "$1" == api ]]; then printf '%s' "${found}"; exit ${lookupExit}; fi
echo "gh $*" >> "$FAKE/writes"
`,
		);
		const { exitCode } = run(
			["bash", "-eo", "pipefail", "-c", `cd "$FAKE"\n${draft}`],
			"gh",
		);
		expect(exitCode).toBe(lookupExit);
		expect(writes()).toHaveLength(created);
	});
});
