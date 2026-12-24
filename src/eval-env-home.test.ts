/**
 * An eval's `env.home` on every registered harness, in the six-concept eval
 * and in the trigger-rate measurement: it is laid where the agent reads it, or
 * the eval is refused before a run starts.
 */
import { expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import { fakeIo } from "./core/eval-kit/fake-run.test-support.js";
import { plan } from "./core/eval-kit/plan.js";
import type { RunHomeDefault } from "./core/live-driver.js";
import { parsedRunDefaults } from "./core/run-defaults-parse.js";
import { measureTriggerRateWith } from "./eval.test-support.js";
import { suite } from "./testing/harnesses.test-support.js";

const HOMED = {
  kind: "local",
  inherit: "none",
  home: { kind: "files", files: { ".gitconfig": "[user]\n" } },
} as const;

const NOTHING = {
  state: "unreported",
  harness: "fake",
  why: "a fake",
} as const;

/** Whether `adapter`'s plan takes an eval that declares a home. */
async function plansHome(adapter: HarnessAdapter): Promise<boolean> {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  const { runDefaults } = await adapter.liveDriver();
  const defaults = parsedRunDefaults(adapter.name, runDefaults);
  const planned = plan(
    {
      cases: () => [{ n: 1 }],
      trials: 1,
      task: () => ({ prompt: "p" }),
      score: () => 1,
      report: () => ({}),
      env: HOMED,
    },
    fakeIo(),
    { harness: adapter.name, defaults },
  );
  return "plan" in planned;
}

/** How many runs a trigger-rate measurement with a declared home started on `harness`. */
async function measuredRuns(harness: string): Promise<number> {
  let runs = 0;
  await measureTriggerRateWith(
    {
      pluginDir: "/p",
      stubSkillBodies: false,
      prompts: ["x one"],
      minPrompts: 1,
      minDistance: 0,
      fired: () => true,
      trials: 1,
      spacingSec: 0,
      env: HOMED,
      sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" },
    },
    () => {
      runs++;
      return Promise.resolve({ code: 0, stdout: "" });
    },
    {
      harness,
      reader: {
        parse: () => ({
          turns: { state: "reported", value: 1 },
          output: "",
          replies: { observable: true, items: [] },
          toolCalls: [],
          hooks: { observable: true, declared: [], fired: [] },
          subagents: [],
          usage: { costUsd: NOTHING, tokens: NOTHING, cacheTokens: NOTHING },
        }),
      },
    },
  ).catch(() => undefined);
  return runs;
}

/** What each harness does with a declared home, and whether an eval that declares one runs. */
const runsHome =
  (kind: RunHomeDefault["kind"], runs: number) => (adapter: HarnessAdapter) => {
    it(`${kind}: the plan and the measurement agree`, async () => {
      // Guards (P1): a home the agent never reads is refused before any run, never measured.
      expect(await plansHome(adapter)).toBe(kind === "seeded");
      expect(await measuredRuns(adapter.name)).toBe(runs);
    });
  };

suite("an eval that declares env.home", {
  "claude-code": runsHome("seeded", 1),
  codex: runsHome("refused", 0),
});
