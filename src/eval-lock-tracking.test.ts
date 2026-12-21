/**
 * The eval lock against a real `testbud eval` run: a lock recorded with
 * `--update` goes STALE when the eval file, a module or package it imports,
 * what an import resolves to (a hoisting change, an `imports` or `main` edit,
 * a nearer `node_modules`), a file its scoring reads (one that appeared
 * included, and one outside the nearest `package.json` in the same repo) or an
 * environment variable it declares changes; and it still REPLAYS when nothing
 * it reads changed — the project moved to another path, only `assert` was
 * edited, or an env var it never declared changed. Enumerating `process.env`
 * never writes the machine's variable names into the lock. Model-free: a fake
 * agent binary stands first on PATH.
 *
 * One `--update` records the lock; each case copies that project, plants one
 * change, and runs `--check` on the copy, so every check also runs at a path
 * other than the one the lock was recorded at.
 */
import { afterAll, beforeAll, describe, it } from "vitest";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import * as Schema from "effect/Schema";

import { adapterForInstructionFile } from "./adapter-registry.js";
import { runCliInProcess } from "./host/cli-in-process.io.js";

const DIST = resolve(import.meta.dirname, "..", "dist");

/** The harness whose binary {@link fakeAgent} stands in for. */
const HARNESS = adapterForInstructionFile("CLAUDE.md")?.name ?? "";

function run(
  args: string,
  cwd: string,
  env: Record<string, string | undefined>,
): ReturnType<typeof runCliInProcess> {
  return runCliInProcess(args.split(" "), { cwd, env });
}

/**
 * What the eval file does before its spec: an import by absolute URL, an
 * optional import and an optional `require` that fail when recorded, a file
 * it only looks for, a file it copies before reading the copy, and a log it
 * only appends to.
 */
const PRELUDE =
  `const here = (p) => new URL(p, import.meta.url);\n` +
  `const { dyn } = await import(here("./lib/dyn.mjs").href);\n` +
  `let localCfg = {};\n` +
  `try { localCfg = (await import("./local-config.mjs")).default; } catch {}\n` +
  `let optLater = {};\n` +
  `try { optLater = createRequire(import.meta.url)("opt-later"); } catch {}\n` +
  `const optional = existsSync(here("./optional.json")) ? JSON.parse(readFileSync(here("./optional.json"), "utf8")) : {};\n` +
  `const copyTo = join(mkdtempSync(join(tmpdir(), "testbud-copy-")), "c.json");\n` +
  `copyFileSync(here("./copied.json"), copyTo);\n` +
  `const copied = JSON.parse(readFileSync(copyTo, "utf8"));\n` +
  `const log = openSync(here("./run.log"), "a");\n` +
  `writeSync(log, "ran\\n");\n` +
  `closeSync(log);\n`;

/** The score: imports, a package through another, a data file, an optional file, env. */
const SCORE =
  `(run) => {\n` +
  `    const data = JSON.parse(readFileSync(new URL(DATA, import.meta.url), "utf8"));\n` +
  `    let local = {};\n` +
  `    try { local = JSON.parse(readFileSync(new URL("./override.json", import.meta.url), "utf8")); } catch {}\n` +
  `    execFileSync(process.execPath, ["-e", ""], { env: { ...process.env, X: "1" } });\n` +
  `    const loose = process.env.THRESHOLD !== "strict";\n` +
  `    const other = process.env.OTHER_KNOB ?? "";\n` +
  `    return data.fire && !local.off && cfg.fire && label === "A" && depValue === 1 && viaOther === 1 && loose && other.length >= 0 && run.output === "ok" ? 1 : 0;\n` +
  `  }`;

const DEFAULT_ASSERT = `r.rate.atLeast(1)`;

interface EvalShape {
  readonly assertBody?: string;
  readonly data?: string;
}

function evalFile(shape: EvalShape = {}): string {
  return (
    `import { closeSync, copyFileSync, existsSync, mkdtempSync, openSync, readFileSync, writeSync } from "node:fs";\n` +
    `import { execFileSync } from "node:child_process";\n` +
    `import { createRequire } from "node:module";\n` +
    `import { tmpdir } from "node:os";\n` +
    `import { join } from "node:path";\n` +
    `import { defineEval, stat } from ${JSON.stringify(join(DIST, "entries/eval.js"))};\n` +
    `import { label } from "./lib/helper.mjs";\n` +
    `import { depValue } from "dep";\n` +
    `import { viaOther } from "other";\n` +
    `import cfg from "#cfg";\n` +
    PRELUDE +
    `const DATA = ${JSON.stringify(shape.data ?? "./data.json")};\n` +
    `const rate = stat({ id: "t:rate" }, (xs) => xs.filter((x) => x.value === 1).length / xs.length);\n` +
    `export default defineEval({\n` +
    `  name: "tracked",\n` +
    `  cases: () => [{ prompt: "task A" }],\n` +
    `  trials: 1,\n` +
    `  task: (c) => ({ prompt: c.prompt }),\n` +
    `  score: ${SCORE},\n` +
    `  report: (s, i) => ({ rate: rate(s, i) }),\n` +
    `  model: "claude-sonnet-4-6-20260101",\n` +
    `  env: { kind: "local", inherit: "all", reason: "a fake agent binary" },\n` +
    `  lock: { env: ["THRESHOLD"] },\n` +
    `  assert: (r) => ${shape.assertBody ?? DEFAULT_ASSERT},\n` +
    `});\n`
  );
}

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** A package with one module `i.js`. */
function pkg(dir: string, version: string, source: string): void {
  write(
    join(dir, "package.json"),
    JSON.stringify({
      name: dir.split("/").pop(),
      version,
      type: "module",
      main: "i.js",
    }),
  );
  write(join(dir, "i.js"), source);
}

/** The eval's project at `dir`: `dep` hoisted at 1.0.0, `other` importing it, `#cfg` mapped. */
function writeProject(dir: string, shape: EvalShape = {}): void {
  write(
    join(dir, "package.json"),
    JSON.stringify({
      name: "fixture",
      private: true,
      imports: { "#cfg": "./cfg-a.mjs" },
    }),
  );
  write(
    join(dir, ".testbudrc.json"),
    JSON.stringify({ harnesses: { [HARNESS]: {} } }),
  );
  write(join(dir, "lib", "helper.mjs"), `export const label = "A";\n`);
  write(join(dir, "cfg-a.mjs"), `export default { fire: true };\n`);
  write(join(dir, "cfg-b.mjs"), `export default { fire: false };\n`);
  pkg(
    join(dir, "node_modules", "dep"),
    "1.0.0",
    `export const depValue = 1;\n`,
  );
  pkg(
    join(dir, "node_modules", "other"),
    "1.0.0",
    `export { depValue as viaOther } from "dep";\n`,
  );
  write(join(dir, "data.json"), `{ "fire": true }\n`);
  write(join(dir, "lib", "dyn.mjs"), `export const dyn = 1;\n`);
  write(join(dir, "copied.json"), `{ "fire": true }\n`);
  write(join(dir, "x.eval.mjs"), evalFile(shape));
}

/** The env every run starts from: the declared var set, the undeclared one unset. */
const ENV: Record<string, string | undefined> = {
  THRESHOLD: "loose",
  OTHER_KNOB: undefined,
  TESTBUD_EVAL_LOCK: undefined,
};

const LOCK = join(".testbud", "eval-locks", "tracked.lock.json");

let root = "";
let recorded = "";
let copies = 0;

/** An agent binary that answers "ok" and calls no model, first on PATH. */
function fakeAgent(dir: string): void {
  write(
    join(dir, "claude"),
    `#!/bin/sh\ncase "$1" in --version) echo "9.9.9"; exit 0;; esac\n` +
      `echo '{"type":"result","result":"ok","num_turns":1}'\n`,
  );
  chmodSync(join(dir, "claude"), 0o755);
  ENV["PATH"] = `${dir}${delimiter}${process.env["PATH"] ?? ""}`;
}

/** A copy of `from` at a new path, with `plant` applied. */
function copyOf(from: string, plant: (dir: string) => void): string {
  copies += 1;
  const dir = join(root, `copy-${String(copies)}`);
  cpSync(from, dir, { recursive: true, verbatimSymlinks: true });
  plant(dir);
  return dir;
}

interface Ran {
  readonly exitCode: number;
  readonly out: string;
}

/** A copy of the recorded project with `plant` applied, then `--check`. */
async function checkAfter(
  plant: (dir: string) => void,
  env: Record<string, string | undefined> = ENV,
): Promise<Ran> {
  const r = await run("eval --check x.eval.mjs", copyOf(recorded, plant), env);
  return { exitCode: r.exitCode, out: r.stdout + r.stderr };
}

function edit(path: string, from: string, to: string): void {
  const text = readFileSync(path, "utf8");
  assert.ok(text.includes(from), `${path} holds ${from}`);
  writeFileSync(path, text.replace(from, to));
}

/** One planted change per input kind, and what a stale message must name. */
const STALE: readonly {
  readonly what: string;
  readonly names: string;
  readonly plant: (dir: string) => void;
  readonly env?: Record<string, string | undefined>;
}[] = [
  {
    what: "the eval file's scoring code",
    names: "x.eval.mjs",
    plant: (dir) => {
      edit(join(dir, "x.eval.mjs"), `label === "A"`, `label !== "B"`);
    },
  },
  {
    what: "a module the eval imports",
    names: "lib/helper.mjs",
    plant: (dir) => {
      edit(join(dir, "lib", "helper.mjs"), `"A"`, `"B"`);
    },
  },
  {
    what: "a package the eval imports",
    names: "dep@1.0.0",
    plant: (dir) => {
      edit(join(dir, "node_modules", "dep", "i.js"), "= 1", "= 2");
    },
  },
  {
    what: "what a package import resolves to: 2.0.0 hoisted, 1.0.0 nested",
    names: "dep",
    plant: (dir) => {
      const nm = join(dir, "node_modules");
      mkdirSync(join(nm, "other", "node_modules"));
      renameSync(join(nm, "dep"), join(nm, "other", "node_modules", "dep"));
      pkg(join(nm, "dep"), "2.0.0", `export const depValue = 2;\n`);
    },
  },
  {
    what: "a package's `main`, with no file edited",
    names: "other",
    plant: (dir) => {
      const other = join(dir, "node_modules", "other");
      edit(join(other, "package.json"), `"i.js"`, `"j.js"`);
      write(join(other, "j.js"), readFileSync(join(other, "i.js"), "utf8"));
    },
  },
  {
    what: "a nearer node_modules for an import",
    names: "dep",
    plant: (dir) => {
      pkg(
        join(dir, "node_modules", "other", "node_modules", "dep"),
        "1.0.1",
        `export const depValue = 1;\n`,
      );
    },
  },
  {
    what: "the project's `imports` map, with no file edited",
    names: "#cfg",
    plant: (dir) => {
      edit(join(dir, "package.json"), "./cfg-a.mjs", "./cfg-b.mjs");
    },
  },
  {
    what: "a file its scoring reads",
    names: "data.json",
    plant: (dir) => {
      edit(join(dir, "data.json"), "true", "false");
    },
  },
  {
    what: "a file it tried to read that now exists",
    names: "override.json",
    plant: (dir) => {
      write(join(dir, "override.json"), `{ "off": true }\n`);
    },
  },
  {
    what: "an import that failed when recorded and resolves now",
    names: "local-config.mjs",
    plant: (dir) => {
      write(join(dir, "local-config.mjs"), `export default { off: true };\n`);
    },
  },
  {
    what: "a package `require` that failed when recorded and is installed now",
    names: "opt-later",
    plant: (dir) => {
      const at = join(dir, "node_modules", "opt-later");
      write(
        join(at, "package.json"),
        JSON.stringify({ name: "opt-later", version: "1.0.0" }),
      );
      write(join(at, "index.js"), `module.exports = { off: true };\n`);
    },
  },
  {
    what: "a file it only looked for with existsSync that now exists",
    names: "optional.json",
    plant: (dir) => {
      write(join(dir, "optional.json"), `{ "off": true }\n`);
    },
  },
  {
    what: "a file it copied before reading the copy",
    names: "copied.json",
    plant: (dir) => {
      edit(join(dir, "copied.json"), "true", "false");
    },
  },
  {
    what: "a module it imports by absolute URL",
    names: "lib/dyn.mjs",
    plant: (dir) => {
      edit(join(dir, "lib", "dyn.mjs"), "= 1", "= 2");
    },
  },
  {
    what: "an env var it declares",
    names: "THRESHOLD",
    plant: () => undefined,
    env: { ...ENV, THRESHOLD: "strict" },
  },
];

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "testbud-lock-tracking-"));
  fakeAgent(join(root, "bin"));
  recorded = join(root, "recorded");
  writeProject(recorded);
  const up = await run("eval --update x.eval.mjs", recorded, ENV);
  assert.equal(up.exitCode, 0, up.stdout + up.stderr);
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("eval lock: replays when nothing it reads changed", () => {
  it("at another path", async () => {
    const r = await checkAfter(() => undefined);
    // Guards: a moved checkout (CI's path is not the laptop's) is not a change.
    assert.equal(r.exitCode, 0, r.out);
  });

  it("when only `assert` changed", async () => {
    const r = await checkAfter((dir) => {
      writeFileSync(
        join(dir, "x.eval.mjs"),
        evalFile({ assertBody: `r.rate.atMost(0.5)` }),
      );
    });
    // Guards: assert re-runs on the replayed report, so its edit is not an input.
    // The new claim fails the replayed report — proof it replayed, not re-ran.
    assert.equal(r.exitCode, 1, r.out);
    assert.ok(r.out.includes("at most 0.5"), r.out);
    assert.ok(!r.out.includes("STALE"), r.out);
  });

  it("when a file it only appends to changed", async () => {
    const r = await checkAfter((dir) => {
      writeFileSync(join(dir, "run.log"), "another machine's log\n");
    });
    // Guards: a write is not an input; a log the eval appends to must not
    // stale the lock on every machine.
    assert.equal(r.exitCode, 0, r.out);
  });

  it("when an env var it never declared changed, and says it was read", async () => {
    const r = await checkAfter(() => undefined, {
      ...ENV,
      OTHER_KNOB: "changed",
    });
    // Guards: an undeclared read is a warning, never a stale lock.
    assert.equal(r.exitCode, 0, r.out);
    assert.ok(r.out.includes("OTHER_KNOB"), r.out);
  });
});

describe("eval lock: goes stale when what it reads changed", () => {
  for (const c of STALE) {
    it(c.what, async () => {
      const r = await checkAfter(c.plant, c.env);
      // Guards: the P0 — a changed input must never replay the old result.
      assert.equal(r.exitCode, 1, r.out);
      assert.ok(r.out.includes("STALE"), r.out);
      assert.ok(r.out.includes(c.names), r.out);
    });
  }
});

interface LockFile {
  readonly tracked?: { readonly envUnlocked: readonly string[] };
}

const LockFileSchema = Schema.Struct({
  tracked: Schema.optional(
    Schema.Struct({ envUnlocked: Schema.Array(Schema.String) }),
  ),
});

function lockAt(dir: string): LockFile {
  const raw: unknown = JSON.parse(readFileSync(join(dir, LOCK), "utf8"));
  return Schema.decodeUnknownSync(LockFileSchema)(raw);
}

describe("eval lock: what lands in the committed file", () => {
  it("names only the env vars the eval's code reads by name, never an inventory", () => {
    // Guards: a spread of process.env into a child's env reads every name,
    // and the machine's variable names must not reach a public lock.
    assert.deepEqual(lockAt(recorded).tracked?.envUnlocked, ["OTHER_KNOB"]);
  });

  it("holds no absolute path of the machine it was recorded on", () => {
    const text = readFileSync(join(recorded, LOCK), "utf8");
    // Guards: a public lock never carries a home directory, and an import by
    // `file:` URL is keyed from the project so another checkout replays it.
    for (const abs of new Set([recorded, realpathSync(recorded)]))
      assert.ok(!text.includes(abs), `${abs} in:\n${text}`);
  });
});

/** A repository whose eval sits in `packages/app` and reads `shared/fixture.json`. */
function writeMonorepo(dir: string, git: boolean): string {
  const app = join(dir, "packages", "app");
  writeProject(app, { data: "../../shared/fixture.json" });
  write(join(dir, "shared", "fixture.json"), `{ "fire": true }\n`);
  if (git) spawnSync("git", ["init", "-q"], { cwd: dir });
  return app;
}

describe("eval lock: a read outside the eval's package", () => {
  it("in the same repository is tracked", async () => {
    const mono = join(root, "mono-git");
    const app = writeMonorepo(mono, true);
    const up = await run("eval --update x.eval.mjs", app, ENV);
    assert.equal(up.exitCode, 0, up.stdout + up.stderr);
    const copy = copyOf(mono, (d) => {
      edit(join(d, "shared", "fixture.json"), "true", "false");
    });
    const r = await run(
      "eval --check x.eval.mjs",
      join(copy, "packages", "app"),
      ENV,
    );
    // Guards: a monorepo fixture beside the eval's package is an input.
    assert.equal(r.exitCode, 1, r.stdout + r.stderr);
    assert.ok((r.stdout + r.stderr).includes("shared/fixture.json"));
  });

  it("outside any repository is named, never dropped silently", async () => {
    const app = writeMonorepo(join(root, "mono-plain"), false);
    const up = await run("eval --update x.eval.mjs", app, ENV);
    assert.equal(up.exitCode, 0, up.stdout + up.stderr);
    assert.ok(
      (up.stdout + up.stderr).includes("fixture.json"),
      up.stdout + up.stderr,
    );
  });
});
