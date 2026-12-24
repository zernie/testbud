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
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { measureTriggerRateWith } from "./eval.test-support.js";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tb-served-lock-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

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
    (a) => Promise.resolve({ code: 0, stdout: answered(a.model ?? "") }),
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
