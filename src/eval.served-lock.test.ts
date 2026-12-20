/**
 * Which model served an eval's runs, through the eval lock (`./eval.ts`
 * `withEvalLock` and its producers): `runEvalWith` and
 * `measureTriggerRateWith` tally it on the report and `--update` records it
 * in a version 4 lock, outside every hash, so a lock recorded before it
 * (version 3) still replays.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as R from "remeda";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { AgentRunArgs } from "./eval.js";
import { measureTriggerRateWith, runEvalWith } from "./eval.js";
import { lockPath, readLock, SPEC_LOCK_VERSION } from "./eval-lock.js";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tb-served-lock-"));
  // Lock messages go to stderr here, not to the GitHub annotations CI turns on.
  vi.stubEnv("GITHUB_ACTIONS", "");
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const INHERIT = {
  kind: "local",
  inherit: "all",
  reason: "unit test: a fake runner",
} as const;

/** A run whose main-agent turn names `model` as the one that answered it. */
const answered = (model: string): string =>
  [
    JSON.stringify({
      type: "assistant",
      parent_tool_use_id: null,
      message: { model, content: [] },
    }),
    JSON.stringify({ type: "result", result: "ok", num_turns: 1 }),
  ].join("\n");

/** A runner that answers each run as its requested model's dated id, counting runs. */
function datedRunner() {
  const calls: string[] = [];
  return {
    calls,
    run: (a: AgentRunArgs) => {
      calls.push(a.model);
      return Promise.resolve({
        code: 0,
        stdout: answered(`${a.model}-20261001`),
      });
    },
  };
}

const evalSpec = (mode: "check" | "update") => ({
  name: "served eval",
  env: INHERIT,
  arms: { a: { model: "m-a" }, b: { model: "m-b" } },
  task: "t",
  trials: 2,
  model: "m-a",
  spacingSec: 0,
  measure: () => ({ ok: true }),
  lock: { mode, dir, evalApiVersion: 1 },
});

test("runEvalWith records one served group per requested model, counting every run", async () => {
  const r = datedRunner();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  const report = await runEvalWith(evalSpec("update"), r.run);
  const groups = [
    {
      requested: { kind: "passed", model: "m-a" },
      runs: 2,
      served: { kind: "reported", model: "m-a-20261001", unreportedRuns: 0 },
    },
    {
      requested: { kind: "passed", model: "m-b" },
      runs: 2,
      served: { kind: "reported", model: "m-b-20261001", unreportedRuns: 0 },
    },
  ];
  // Guards (P1): the report and the lock name the model that served each arm's runs, every run counted.
  expect(report.experimental_served).toEqual({ kind: "recorded", groups });
  expect(readLock(dir, "served eval")?.served).toEqual(groups);
});

test("--check shows a served model spelled unlike its request", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  await runEvalWith(evalSpec("update"), datedRunner().run);
  log.mockClear();
  const r = datedRunner();
  await runEvalWith(evalSpec("check"), r.run);
  expect(r.calls).toEqual([]);
  // Guards (P1): a replay says which model the committed numbers are about.
  expect(log.mock.calls.flat().join("\n")).toMatch(
    /requested "m-a" → served m-a-20261001/,
  );
});

test("a version 3 lock with no served record replays on --check, with a note", async () => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await runEvalWith(evalSpec("update"), datedRunner().run);
  const path = lockPath(dir, "served eval");
  const recorded = readLock(dir, "served eval");
  if (recorded === null) throw new Error("no lock was recorded");
  const v3 = { ...R.omit(recorded, ["served"]), version: SPEC_LOCK_VERSION };
  writeFileSync(path, JSON.stringify(v3));
  const r = datedRunner();
  await runEvalWith(evalSpec("check"), r.run);
  // Guards (P0): the served record is outside every hash, so locks recorded before it still replay.
  expect(r.calls).toEqual([]);
  expect(warn.mock.calls.flat().join("\n")).toMatch(
    /before testbud recorded which model/,
  );
});

test("measureTriggerRateWith tallies the model that served its scored runs", async () => {
  const plugin = join(dir, "plugin");
  mkdirSync(join(plugin, "skills", "foo"), { recursive: true });
  writeFileSync(
    join(plugin, "skills", "foo", "SKILL.md"),
    "---\nname: foo\ndescription: foo skill\n---\ndo it\n",
  );
  const report = await measureTriggerRateWith(
    {
      pluginDir: plugin,
      prompts: ["alpha one", "beta two", "gamma three"],
      minPrompts: 1,
      minDistance: 0,
      model: "claude-sonnet-5-5",
      spacingSec: 0,
      fired: () => true,
      sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" },
    },
    (a) => Promise.resolve({ code: 0, stdout: answered(a.model) }),
  );
  // Guards (P1): the trigger rate's lock says which model its rate is about.
  expect(report.experimental_served).toEqual({
    kind: "recorded",
    groups: [
      {
        requested: { kind: "passed", model: "claude-sonnet-5-5" },
        runs: 3,
        served: {
          kind: "reported",
          model: "claude-sonnet-5-5",
          unreportedRuns: 0,
        },
      },
    ],
  });
});
