/**
 * The selection matrix through the eval lock (`./eval-selection-lock.ts`,
 * testbud#1239): `--update` records a lock, `--check` replays it without
 * measuring, and a spec or plugin change goes stale — never a harness run.
 */
import { afterEach, beforeEach, expect, test } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  evalLockName,
  measureSelectionMatrixLocked,
} from "./eval-selection-lock.js";
import { readLock, writeLock, buildLock } from "./eval-lock.js";
import { diskView } from "./host/disk-view.io.js";
import type { SelectionMatrixSpec } from "./eval-define.js";
import type { SelectionReport } from "./scan-behavioral.js";
import { testContext } from "./eval.test-support.js";

const MODEL = "claude-sonnet-4-6-20260101";
const NAME = "evals/sel.eval.mjs";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tb-sel-lock-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** A plugin with two model-invocable skills. */
function twoSkillPlugin(description = "does a"): string {
  const root = join(dir, "plugin");
  for (const [name, desc] of [
    ["a", description],
    ["b", "does b"],
  ]) {
    mkdirSync(join(root, "skills", name), { recursive: true });
    writeFileSync(
      join(root, "skills", name, "SKILL.md"),
      `---\nname: ${name}\ndescription: ${desc}\n---\nbody\n`,
    );
  }
  return root;
}

const REPORT: SelectionReport = {
  available: true,
  skills: ["a", "b"],
  matrix: [
    [1, 0],
    [0, 1],
  ],
  perSkill: [],
  collisionRate: 0,
  n: 2,
};

/** A measurement that counts its calls instead of starting a harness. */
function counting(report: SelectionReport = REPORT) {
  const calls: string[] = [];
  return {
    calls,
    measure: (view: { readonly root: string }) => {
      calls.push(view.root);
      return Promise.resolve(report);
    },
  };
}

const spec = (pluginDir: string): SelectionMatrixSpec => ({
  pluginDir,
  model: MODEL,
  prompts: { a: { prompts: ["do a"] }, b: { prompts: ["do b"] } },
});

async function run(
  s: SelectionMatrixSpec,
  mode: "check" | "update",
  how: {
    readonly m?: ReturnType<typeof counting>;
    readonly lockName?: string;
  } = {},
): Promise<SelectionReport> {
  return measureSelectionMatrixLocked(s, {
    lockName: "lockName" in how ? how.lockName : NAME,
    viewOf: diskView,
    ...testContext(),
    measure: (how.m ?? counting()).measure,
    lock: { mode, dir: join(dir, "locks") },
  });
}

test("--update records a lock, --check replays it without measuring", async () => {
  const s = spec(twoSkillPlugin());
  const rec = counting();
  await run(s, "update", { m: rec });
  expect(rec.calls).toHaveLength(1);
  // Guards: the matrix now has a lock, keyed by the eval file, with a spec hash.
  expect(readLock(join(dir, "locks"), NAME)?.specHash).toBeDefined();

  const chk = counting();
  const replayed = await run(s, "check", { m: chk });
  // Guards: #1239 — `--check` never reaches the harness run path.
  expect(chk.calls).toEqual([]);
  expect(replayed).toEqual(REPORT);
});

test("--check with no lock for this eval refuses without measuring", async () => {
  const s = spec(twoSkillPlugin());
  // Another eval's lock is committed, so the CLI pre-gate lets the file through.
  writeLock(
    join(dir, "locks"),
    buildLock({
      served: [],
      name: "other",
      inputsHash: "0000000000000000",
      specHash: "0000000000000000",
      model: MODEL,
      harnessVersionKey: "x",
      evalApiVersion: 1,
      builtAt: "t",
      report: {},
    }),
  );
  const chk = counting();
  // Guards: a matrix that passed when --check still ran it live has no lock;
  // the refusal names the one command that migrates it.
  await expect(run(s, "check", { m: chk })).rejects.toThrow(
    `testbud eval ${NAME} --update`,
  );
  expect(chk.calls).toEqual([]);
});

test("--check of a changed matrix says it is stale, without the migration hint", async () => {
  const before = spec(twoSkillPlugin());
  await run(before, "update");
  const moved = {
    ...before,
    prompts: { a: { prompts: ["do A"] }, b: { prompts: ["do b"] } },
  };
  const err: unknown = await run(moved, "check").catch((e: unknown) => e);
  // Guards: the hint is for a lock that was never written, not a stale one.
  expect(String(err)).toMatch(/STALE/);
  expect(String(err)).not.toContain(`testbud eval ${NAME} --update`);
});

test("--check of an eval with no file to key it refuses without measuring", async () => {
  const chk = counting();
  await expect(
    run(spec(twoSkillPlugin()), "check", { m: chk, lockName: undefined }),
  ).rejects.toThrow();
  expect(chk.calls).toEqual([]);
});

test.each<[string, (s: SelectionMatrixSpec) => SelectionMatrixSpec]>([
  [
    "a prompt",
    (s) => ({ ...s, prompts: { ...s.prompts, a: { prompts: ["do A"] } } }),
  ],
  ["the model", (s) => ({ ...s, model: "claude-opus-4-1-20260101" })],
  ["the effort", (s) => ({ ...s, effort: "low" })],
])("a change to %s goes stale without measuring", async (_what, edit) => {
  const s = spec(twoSkillPlugin());
  await run(s, "update");
  const chk = counting();
  await expect(run(edit(s), "check", { m: chk })).rejects.toThrow();
  expect(chk.calls).toEqual([]);
});

test("a skill description edit goes stale", async () => {
  const s = spec(twoSkillPlugin());
  await run(s, "update");
  twoSkillPlugin("does a, differently");
  const chk = counting();
  await expect(run(s, "check", { m: chk })).rejects.toThrow();
  expect(chk.calls).toEqual([]);
});

test("a knob (trials, concurrency) replays", async () => {
  const s = spec(twoSkillPlugin());
  await run(s, "update");
  const chk = counting();
  await run({ ...s, trials: 9, concurrency: 4 }, "check", { m: chk });
  expect(chk.calls).toEqual([]);
});

test("an unavailable matrix is not recorded", async () => {
  const s = spec(twoSkillPlugin());
  await run(s, "update", {
    m: counting({ ...REPORT, available: false, note: "no harness" }),
  });
  // Guards: a lock claims a measurement; "could not run" is not one.
  expect(readLock(join(dir, "locks"), NAME)).toBeNull();
});

test("evalLockName is the eval file's POSIX path from the working folder", () => {
  const cwd = join(dir, "repo");
  // Guards: one file keys one lock, whether named relative or absolute.
  expect(evalLockName(cwd, join(cwd, "evals", "a.eval.mjs"))).toBe(
    "evals/a.eval.mjs",
  );
  expect(evalLockName(cwd, join("evals", "a.eval.mjs"))).toBe(
    "evals/a.eval.mjs",
  );
});

test("--update records which model served the runs, and writes no lock when two did", async () => {
  const s = spec(twoSkillPlugin());
  const groups = [
    {
      requested: { kind: "passed", model: MODEL },
      runs: 2,
      served: { kind: "reported", model: MODEL, unreportedRuns: 0 },
    },
  ] as const;
  const recorded = {
    ...REPORT,
    experimental_served: { kind: "recorded", groups },
  } as const;
  await run(s, "update", { m: counting(recorded) });
  // Guards (P1): the lock says which model the matrix measured.
  expect(readLock(join(dir, "locks"), NAME)?.served).toEqual(groups);

  rmSync(join(dir, "locks"), { recursive: true, force: true });
  const mixed = {
    ...REPORT,
    experimental_served: { kind: "mixed", why: "x, y" },
  } as const;
  await run(s, "update", { m: counting(mixed) });
  // Guards (P0): a matrix two models answered is not recorded as a measurement of either.
  expect(readLock(join(dir, "locks"), NAME)).toBeNull();
});
