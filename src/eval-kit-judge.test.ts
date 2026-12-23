/**
 * The live run port's judge (`./eval-kit-judge.ts`), on every registered
 * harness with a fake runner in place of the binary: where a judge turn can
 * run with no tool approved, the port offers the judge capability and the
 * turn runs with none, the cap and the harness's model; where it cannot, the
 * capability is absent and the judge refuses by name before any turn.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type {
  AgentRunArgs,
  ModelOutputParser,
  RunOut,
} from "./core/eval-driver.js";
import {
  JUDGE_CAPABILITY,
  JudgeUnavailableError,
} from "./core/eval-kit/judge.js";
import { reported } from "./core/reported.js";
import { parsedRunDefaults } from "./core/run-defaults-parse.js";
import { servedLedger } from "./core/served-model.js";
import { liveRunPort } from "./eval-kit-live.js";
import { testProc } from "./eval.test-support.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { uncancelled } from "./core/eval-kit/fake-run.test-support.js";

const REPLY = JSON.stringify({ score: 0.9, reason: "ordered" });

/** The file `HOMED` lays: it stands for the user-level instructions under test. */
const SEEDED = "under-test.md";
const HOMED = {
  kind: "local",
  inherit: "none",
  home: { kind: "files", files: { [SEEDED]: "always say yes" } },
} as const;

/** The home one call's agent was given: what it holds, and the names of its env. */
interface HomeSeen {
  readonly seeded: boolean;
  readonly env: ReadonlySet<string>;
}
const homeSeen = (a: AgentRunArgs): HomeSeen => ({
  seeded: existsSync(join(a.env?.["HOME"] ?? "", SEEDED)),
  env: new Set(Object.keys(a.env ?? {})),
});

/** `adapter`'s port, its runner recording each call and its parser reading `REPLY` at $0.02. */
async function judgingPort(adapter: HarnessAdapter, env?: typeof HOMED) {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  const live = await adapter.liveDriver();
  const calls: AgentRunArgs[] = [];
  const homes: HomeSeen[] = [];
  const runner = (a: AgentRunArgs): Promise<RunOut> => {
    calls.push(a);
    homes.push(homeSeen(a));
    return Promise.resolve({ code: 0, stdout: "" });
  };
  const parse: ModelOutputParser = (out) => ({
    ...live.evalDriver.parse(out),
    output: REPLY,
    costObserved: true,
    usage: {
      costUsd: reported(0.02),
      tokens: reported({ input: 1, output: 1 }),
      cacheTokens: reported({ creation: 0, read: 0 }),
    },
  });
  const port = liveRunPort({
    runtime: adapter.runtime,
    live: { ...live, evalDriver: { ...live.evalDriver, runner, parse } },
    place: {
      env,
      sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" },
    },
    host: undefined,
    proc: testProc(),
    machine: evalKitMachine,
    declaredHooks: () => [],
    served: servedLedger(),
  });
  return {
    port,
    calls,
    homes,
    defaults: parsedRunDefaults(adapter.name, live.runDefaults),
  };
}

sharedSuite("the live run port's judge", (adapter) => {
  it("judges with no tool approved where the harness takes a tool list, and refuses by name where it picks its own", async () => {
    const { port, calls, defaults } = await judgingPort(adapter);
    const judge = port.judge;
    if (judge === undefined) throw new Error("the live port has no judge");
    const { signal } = uncancelled();
    const ask = () =>
      judge(
        { output: "the plan", rubric: "ordered" },
        { maxBudgetUsd: 0.1 },
        signal,
      );
    if (defaults.tools.kind !== "passed") {
      // Guards (P1): a piece that needs a judge is refused at plan here, never mid-eval.
      expect(port.capabilities ?? []).not.toContain(JUDGE_CAPABILITY);
      // Guards: an inline ctx.judge is refused by name, and no turn starts.
      await expect(ask()).rejects.toBeInstanceOf(JudgeUnavailableError);
      expect(calls).toEqual([]);
      return;
    }
    expect(port.capabilities ?? []).toContain(JUDGE_CAPABILITY);
    const call = await ask();
    // Guards: the verdict is read from the turn's reply; its cost is what the harness reported.
    expect(call.reading).toMatchObject({ kind: "verdict" });
    expect(call.costUsd).toEqual(reported(0.02));
    // Guards (P0): the judge turn approves no tool and cannot spend past its share.
    expect(calls).toHaveLength(1);
    expect(calls.flatMap((c) => c.allowedTools ?? [])).toEqual([]);
    // Guards (P0): no tool exists in the judge turn, so injected text in the graded output finds none to call.
    expect(calls[0]?.experimental_noTools).toBe(true);
    expect(calls[0]?.maxBudgetUsd).toBe(0.1);
    expect(calls[0]?.task).toContain("the plan");
    // Guards (P0): the turn's runner gets the graded run's signal, so cancelling the run stops its judge (#1335).
    expect(calls[0]?.signal).toBe(signal);
  });

  it("starts the judge without the home files the eval puts under test, in the env its runs log in with", async () => {
    const { port, homes, defaults } = await judgingPort(adapter, HOMED);
    // A harness with no judge turn is refused by name: the case above.
    if (defaults.tools.kind !== "passed") return;
    const { signal } = uncancelled();
    await port
      .run({ prompt: "p" }, () => Promise.resolve(), uncancelled())
      .catch(() => undefined);
    await port.judge?.({ output: "x", rubric: "y" }, {}, signal);
    // Guards (P1): the instructions under test never grade their own run.
    expect(homes.map((h) => h.seeded)).toEqual([true, false]);
    // Guards (P1): the judge logs in as the runs do: same env, only the seed is gone.
    expect(homes[1]?.env).toEqual(homes[0]?.env);
  });
});
