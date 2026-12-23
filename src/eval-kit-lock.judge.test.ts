/**
 * The judge in the six-concept eval's lock (`./eval-kit-lock.ts`): a lock
 * names the harness and model that judged, and is stale once another would.
 */
import { it } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { sharedSuite } from "./testing/harnesses.test-support.js";
import type { HarnessAdapter } from "./core/adapter.js";
import type { EvalDriver } from "./core/eval-driver.js";
import type { ScoreContext } from "./core/eval-kit/def.js";
import type { Run } from "./core/eval-kit/run.js";
import { runDefaultsOf } from "./core/live-driver.js";
import { DEFAULT_LOCK_DIR, lockPath } from "./eval-lock.js";
import {
  inScratch,
  locked,
  NAME,
  shouldNot,
} from "./eval-kit-lock.test-support.js";

const VERDICT = '{"pass": true, "score": 1, "reason": "fine"}';

/** `base` with the model a judge runs on by default set to `model`, every turn answering with a verdict. */
async function judgedBy(
  base: HarnessAdapter,
  model: string,
): Promise<HarnessAdapter> {
  if (!base.harnessTesting) throw new Error("not a live adapter");
  const live = await base.liveDriver();
  const { evalDriver } = live;
  const parse: EvalDriver["parse"] = (out) => ({
    ...evalDriver.parse(out),
    output: VERDICT,
  });
  const runner = () => Promise.resolve({ code: 0, stdout: "" });
  const runDefaults = {
    ...runDefaultsOf(live),
    model: { kind: "passed", model },
  } as const;
  const judging = {
    ...live,
    runDefaults,
    evalDriver: { ...evalDriver, parse, runner },
  };
  return { ...base, liveDriver: () => Promise.resolve(judging) };
}

sharedSuite("who judged, in the eval lock", (adapter) => {
  it("a lock says who judged, and is stale once another model would", async () => {
    const def = shouldNot({
      model: "m",
      score: async (_run: Run, ctx: ScoreContext<unknown>) =>
        (await ctx.judge({ output: "x", rubric: "y" })).pass ? 0 : 1,
    });
    if (!adapter.harnessTesting) throw new Error("not a live adapter");
    const { tools } = runDefaultsOf(await adapter.liveDriver());
    // A harness that cannot judge refuses ctx.judge: `./eval-kit-judge.test.ts`.
    if (tools.kind !== "passed") return;
    await inScratch("update", async (dir) => {
      const first = await judgedBy(adapter, "judge-1");
      assert.equal((await locked(def, first)).kind, "passed");
      const lock = readFileSync(
        lockPath(join(dir, DEFAULT_LOCK_DIR), NAME),
        "utf8",
      );
      assert.match(
        lock,
        new RegExp(
          `"judges": \\[\\s*\\{\\s*"harness": "${adapter.name}",\\s*"model": "judge-1"`,
        ),
      );
      process.env["TESTBUD_EVAL_LOCK"] = "check";
      assert.equal((await locked(def, first)).kind, "passed");
      const moved = await locked(def, await judgedBy(adapter, "judge-2"));
      // Guards (P0): verdicts of one judge never replay as another's.
      assert.equal(moved.kind, "failed");
      assert.match(moved.kind === "failed" ? moved.message : "", /STALE/);
    });
  });
});
