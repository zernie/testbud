/**
 * A file testbud did not write never breaks a command. Every file a harness
 * layout names, plus `package.json` and the config, is filled with odd content
 * (a wrong type at each level, both hook forms, broken syntax) and every verb
 * runs over it in a repo that holds one compiled hook.
 *
 * It covers the verbs in `VERBS`, and `lint` (about 0.2 s a run) over one
 * value only. It does not cover a wrong value deep inside a well-formed MCP
 * server or marketplace entry.
 */
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ADAPTERS } from "./adapter-registry.js";
import type { HarnessAdapter } from "./core/adapter.js";
import { eventEntries, hookTable } from "./core/hook-entries.js";
import {
  jsonSettingsCodec,
  type SettingsCodec,
} from "./core/settings-codec.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { runCliInProcess, type CliResult } from "./host/cli-in-process.io.js";
import { linkTestbud } from "./testing/linked-testbud.test-support.js";

interface OutsideFile {
  readonly path: string;
  readonly codec: SettingsCodec;
  /** The keys whose value testbud reads. */
  readonly keys: readonly string[];
}

const json = (path: string, ...keys: readonly string[]): OutsideFile => ({
  path,
  codec: jsonSettingsCodec,
  keys,
});

/** Every file of someone else's a command may read for this harness. */
function outsideFiles({ layout }: HarnessAdapter): readonly OutsideFile[] {
  const { repo = [], local = [] } = layout.settings ?? {};
  const settings = [...repo, ...local];
  const surfaces = ["hooks", "skills", "mcpServers"];
  const files = [
    ...settings.map((f) => ({
      ...f,
      keys: ["hooks", "enabledPlugins", "mcp_servers"],
    })),
    ...layout.mcpFiles.map((f) => ({ ...f, keys: [...f.key] })),
    ...layout.manifests.map((f) => ({ ...f, keys: surfaces })),
    ...(layout.marketplaces ?? []).map((p) => json(p, "name", "plugins")),
    ...(layout.hookFiles ?? []).flatMap((f) =>
      f.kind === "file" ? [json(f.path, "hooks")] : [],
    ),
    json("plugin.json", "skills", "mcpServers"),
    json("package.json", "scripts", "devDependencies", "packageManager"),
    json(".testbudrc.json", "harnesses", "rules", "exclude", "$schema"),
  ];
  return [...new Map(files.map((f) => [f.path, f])).values()];
}

const ODD: readonly unknown[] = [null, "x", 3, [], [null], { zz: null }];
const DEEP: readonly unknown[] = [null, "x"];
const COMMAND = { type: "command", command: "echo hi" };
const PROMPT = { type: "prompt", prompt: "is it safe?" };
const WEB = { type: "http", url: "https://example.test/hook" };

/** One event's value: both documented forms, and a wrong type at each level. */
const EVENT_VALUES: readonly unknown[] = [
  ...ODD,
  [{ matcher: "Bash", hooks: [COMMAND, PROMPT, WEB] }],
  [{ matcher: "Bash", command: "echo hi" }, { hooks: [COMMAND] }],
  [{ matcher: "Bash" }, PROMPT],
  ...DEEP.map((hooks) => [{ matcher: "Bash", hooks }]),
  ...DEEP.map((command) => [{ matcher: "Bash", hooks: [{ command }] }]),
  ...DEEP.map((command) => [{ command }]),
];

const BROKEN = ["", "{", "\0", "a =", "// c\n{}"];

const oddValues = (key: string): readonly unknown[] =>
  key === "hooks"
    ? [...ODD, ...EVENT_VALUES.map((v) => ({ PreToolUse: v }))]
    : ODD;

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** `value` in the file's own format; none when the format cannot say it. */
function written(codec: SettingsCodec, value: unknown): readonly string[] {
  if (codec === jsonSettingsCodec) return [JSON.stringify(value)];
  try {
    return isRecord(value) ? [codec.render(value)] : [];
  } catch {
    return [];
  }
}

const textsFor = ({ codec, keys }: OutsideFile): readonly string[] => [
  ...BROKEN,
  ...[
    ...ODD,
    ...keys.flatMap((k) => oddValues(k).map((v) => ({ [k]: v }))),
  ].flatMap((value) => written(codec, value)),
];

/** A compiled file: `eject` has something to hand back. */
const MANAGED = "managed.md";
const MANAGED_TEXT = `<!-- testbud:sha256:0000000000000000 compiled from managed.md.spec.ts -->\n\n# Hi\n`;

const VERBS = [
  ["audit", ".", "--json"],
  ["init", "--yes", "--no-install"],
  ["compile"],
  ["migrate"],
  ["eject", MANAGED],
] as const;

interface Case {
  readonly text: string;
  readonly argv: readonly string[];
}

const casesFor = (file: OutsideFile): readonly Case[] =>
  textsFor(file).flatMap((text) => VERBS.map((argv) => ({ text, argv })));

const HOOK = `import { experimental_defineHook, allow } from "testbud/hook";
export default experimental_defineHook({ on: "PreToolUse", decide: () => allow() });
`;

let dir = "";
beforeEach(() => {
  dir = makeTmpDir();
});
afterEach(() => {
  cleanupTmpDir(dir);
});

const put = (path: string, text: string): void => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};

/** A repo of this harness with one hook, and `text` in the file under test. */
function fixture({ name, layout }: HarnessAdapter, file: string, text: string) {
  cleanupTmpDir(dir);
  linkTestbud(dir);
  put(".git/HEAD", "ref: refs/heads/main\n");
  put(".testbudrc.json", JSON.stringify({ harnesses: { [name]: {} } }));
  put("package.json", JSON.stringify({ name: "d", version: "1.0.0" }));
  (layout.settings?.repo ?? []).forEach(({ path, codec }) => {
    put(path, codec.render({}));
  });
  put(layout.instructionFile, "# Hi\n\nRun `npm test`.\n");
  put(MANAGED, MANAGED_TEXT);
  put(".testbud/hooks/g.hook.mjs", HOOK);
  put(file, text);
}

/** What the engine says for itself; a parser's words may follow the file's name. */
const ENGINE =
  /Cannot read prop|is not a function|is not iterable|Cannot use 'in'|Cannot convert|null or undefined|bug in testbud/;
const PARSER =
  /Unexpected (token|end|non-white|char)|Expected (prop|double)|Unknown character/;

/** What is wrong with how a run ended, or nothing. */
function complaints(file: string, run: CliResult): readonly string[] {
  const lines = `${run.stdout}\n${run.stderr}`.split("\n");
  const raw = lines.filter(
    (l) => ENGINE.test(l) || (PARSER.test(l) && !l.includes(file)),
  );
  const silent = run.exitCode === 2 && !lines.some((l) => l.includes(file));
  return silent ? [...raw, `exit 2 without the file: ${run.stderr}`] : raw;
}

/** The hooks of one event, or null when the file does not hold a list of them. */
function hooksIn({ codec }: OutsideFile, text: string) {
  try {
    return eventEntries(hookTable(codec.parse(text)), "PreToolUse");
  } catch {
    return null;
  }
}

/** The user's hooks that a run changed or dropped, or nothing. */
function lost(file: OutsideFile, text: string): readonly string[] {
  const before = hooksIn(file, text);
  if (before === null || !existsSync(join(dir, file.path))) return [];
  const now = hooksIn(file, readFileSync(join(dir, file.path), "utf-8")) ?? [];
  return JSON.stringify(now.slice(0, before.length)) === JSON.stringify(before)
    ? []
    : [`the user's hooks became ${JSON.stringify(now)}`];
}

async function problemsOf(
  adapter: HarnessAdapter,
  file: OutsideFile,
  { text, argv }: Case,
): Promise<readonly string[]> {
  fixture(adapter, file.path, text);
  const run = await runCliInProcess([...argv], {
    cwd: dir,
    env: { HOME: dir },
  });
  return [...complaints(file.path, run), ...lost(file, text)].map(
    (why) => `${argv[0]} over ${JSON.stringify(text)}: ${why}`,
  );
}

/** What a verb prints in the repo as the fixture makes it; it must pass there. */
async function untouched(
  adapter: HarnessAdapter,
  argv: readonly string[],
): Promise<string> {
  fixture(adapter, "other.txt", "");
  const run = await runCliInProcess([...argv], {
    cwd: dir,
    env: { HOME: dir },
  });
  expect(run.exitCode).toBe(0);
  return run.stdout;
}

async function sweep(
  adapter: HarnessAdapter,
  file: OutsideFile,
  cases: readonly Case[],
): Promise<readonly string[]> {
  expect(cases.length).toBeGreaterThan(0);
  return cases.reduce<Promise<readonly string[]>>(
    async (found, one) => [
      ...(await found),
      ...(await problemsOf(adapter, file, one)),
    ],
    Promise.resolve([]),
  );
}

describe.each(ADAPTERS.map((a) => [a.name, a] as const))("%s", (_, adapter) => {
  const files = outsideFiles(adapter).map((f) => [f.path, f] as const);

  // Guards: no command dies of, or blames itself for, what is in a user's file.
  test.each(files)("%s with odd content", async (_path, file) => {
    const cases = casesFor(file);
    expect(await sweep(adapter, file, cases)).toEqual([]);
  });

  // Guards: the sweep is not green because every verb stops at the door.
  test("each verb does its work in the untouched repo", async () => {
    const printed = await VERBS.reduce(
      async (done, argv) => (await done) + (await untouched(adapter, argv)),
      Promise.resolve(""),
    );
    expect(printed).toContain("g.hook.mjs →");
    expect(printed).toContain(`Ejected ${MANAGED}`);
  });

  // Guards: the same for `lint`, whose rules read these files once more.
  test.each(files)("lint over a null %s", async (_path, file) => {
    const cases = [{ text: "null", argv: ["lint"] }];
    expect(await sweep(adapter, file, cases)).toEqual([]);
  });
});
