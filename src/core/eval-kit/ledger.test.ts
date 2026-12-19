/**
 * The ledger (`./ledger.ts`), read through the engine: a run a stop never
 * started (the budget, or a loss every later run would meet) leaves the eval
 * incomplete whatever share of lost runs it declared, while an ordinary loss
 * inside that share does not.
 */
import { describe, expect, it } from "vitest";
import type { EvalDef } from "./def.js";
import { runKitEval } from "./engine.js";
import { LostRun } from "./execute.js";
import {
  fakeIo,
  fakePort,
  fakeRun,
  paidUsage,
} from "./fake-run.test-support.js";
import type { RunLoss, Samples, ReduceInput } from "./samples.js";
import { stat } from "./stat-build.js";

const rate = stat<number, number, null>(
  { id: "t:rate" },
  (xs) => xs.filter((x) => x.value === 1).length / xs.length,
);

/** One case, four trials, half of them declared losable. */
const def = (
  patch: Partial<EvalDef<null, number, unknown>> = {},
): EvalDef<null, number, unknown> => ({
  cases: () => [null],
  trials: 4,
  missing: 0.5,
  task: () => ({ prompt: "p" }),
  score: () => 1,
  report: (s: Samples<null, number>, i: ReduceInput) => ({ rate: rate(s, i) }),
  ...patch,
});

/** A port whose third run (of four) is lost to `cause`; every run costs 1. */
function losingThird(cause: RunLoss) {
  let i = 0;
  return fakePort(() => {
    if (i++ === 2) throw new LostRun("lost", paidUsage(1), cause);
    return fakeRun("yes", paidUsage(1));
  });
}

describe("runKitEval and runs a stop never started", () => {
  it("a rate limit stops the last run: incomplete, though half the runs may be lost", async () => {
    const port = losingThird({ kind: "rate-limited" });
    const o = await runKitEval(def(), { port, io: fakeIo() });
    // Guards (P0): two of four lost sits inside `missing: 0.5`, but the
    // fourth was never started by the stop, so it is no sample of the eval.
    expect(port.ran).toHaveLength(3);
    expect(o.kind).toBe("incomplete");
  });

  it("the budget stops the last run: incomplete, though a quarter may be lost", async () => {
    const port = fakePort(() => fakeRun("yes", paidUsage(1)));
    const o = await runKitEval(def({ maxCostUsd: 3 }), { port, io: fakeIo() });
    // Guards (P0): a run maxCostUsd never started is beyond any declared share.
    expect(port.ran).toHaveLength(3);
    expect(o.kind).toBe("incomplete");
  });

  it("a loss that stops nothing stays inside the declared share", async () => {
    const port = losingThird({ kind: "harness-error" });
    const o = await runKitEval(def(), { port, io: fakeIo() });
    // Guards: foreign losses pass — only a stop is lifted out of `missing`.
    expect(port.ran).toHaveLength(4);
    expect(o.kind).toBe("measured");
  });
});
