/**
 * `ctx.judge` through the run port (`./judge.ts`): a verdict scores the run, no
 * verdict is "cannot tell", a port with no judge is refused by name at the
 * first call, and the judge's spend is on the bill and inside `maxCostUsd`.
 */
import { describe, expect, it } from "vitest";

import { fakeJudgeResult, type JudgeOptions } from "../judge-result.js";
import { reported, unreported } from "../reported.js";
import { billOf } from "./bill.js";
import type { EvalDef } from "./def.js";
import { runKitEval } from "./engine.js";
import { execute, type RunPort } from "./execute.js";
import { fakeContext } from "./fake.js";
import {
  fakeIo,
  fakePort,
  fakeRun,
  paidUsage,
  TAKES_ALL,
} from "./fake-run.test-support.js";
import {
  JudgeUnavailableError,
  type JudgeCall,
  type JudgeLimits,
} from "./judge.js";
import { onCase } from "./pieces.js";
import type { Plan } from "./plan.js";
import { recordOfEntry } from "./record.js";
import type { Run } from "./run.js";

const graded = (score: number, costUsd = 0.01): JudgeCall => ({
  reading: {
    kind: "verdict",
    result: fakeJudgeResult({ score, pass: score >= 0.5 }),
  },
  costUsd: reported(costUsd),
});

/** A port whose runs cost `runUsd` and whose judge answers `call`; it records each judge call. */
function judgingPort(
  call: (o: JudgeOptions) => JudgeCall,
  runUsd = 0.1,
): RunPort & {
  readonly asked: (JudgeOptions & JudgeLimits)[];
  readonly runs: () => number;
} {
  const asked: (JudgeOptions & JudgeLimits)[] = [];
  const inner = fakePort(() => fakeRun("the plan", paidUsage(runUsd)));
  return {
    ...inner,
    asked,
    runs: () => inner.ran.length,
    judge: (o, limits) => {
      asked.push({ ...o, ...limits });
      return Promise.resolve(call(o));
    },
  };
}

const def = (
  patch: Partial<EvalDef<null, boolean, unknown>> = {},
): EvalDef<null, boolean, unknown> => ({
  cases: () => [null],
  trials: 1,
  task: () => ({ prompt: "p" }),
  score: async (run: Run, ctx) =>
    (await ctx.judge({ output: run.output, rubric: "ordered steps" })).pass,
  report: () => ({}),
  ...patch,
});

const plan = (trials: number): Plan<null> => ({
  cases: [null],
  requests: [{ prompt: "p" }],
  trials,
});

describe("ctx.judge through the run port", () => {
  it("scores the run with the judge's verdict on the run's output", async () => {
    const port = judgingPort(() => graded(0.9));
    const [o] = await execute(def(), port, plan(1));
    // Guards: a verdict is the score, graded on the run's own output.
    expect(o).toMatchObject({ kind: "scored", value: true });
    expect(port.asked[0]).toMatchObject({
      output: "the plan",
      rubric: "ordered steps",
    });
  });

  it("is cannot tell when the judge gives no verdict, never a 0", async () => {
    const port = judgingPort(() => ({
      reading: { kind: "no-verdict", why: "the judge timed out after 5 ms" },
      costUsd: unreported("fake", "killed"),
    }));
    const [o] = await execute(def(), port, plan(1));
    // Guards: an outage is a lost run with its reason, never a failing sample.
    expect(o).toMatchObject({ kind: "cannot-tell" });
    expect(o?.kind === "cannot-tell" ? o.why : "").toContain("timed out");
  });

  it("is refused by name at the first call on a port with no judge, and no later run starts", async () => {
    const port = fakePort(() => fakeRun("x", paidUsage(0.1)));
    const outcomes = await execute(def(), port, plan(3));
    // Guards: a judge that cannot run fails the eval as a bug in its setup
    // (named), not as runs that "could not tell", and stops spending at once.
    expect(outcomes[0]).toMatchObject({ kind: "broken" });
    expect(outcomes[0]?.kind === "broken" ? outcomes[0].why : "").toContain(
      "ctx.judge:",
    );
    expect(port.ran.length).toBe(1);
    expect(outcomes.slice(1).map((o) => o.kind)).toEqual(["halted", "halted"]);
  });

  it("puts the judge's reported cost on the bill as judgeCostUsd", async () => {
    const port = judgingPort(() => graded(0.9, 0.02));
    const out = await runKitEval(def({ trials: 2 }), {
      port,
      io: fakeIo(),
    });
    const bill = "run" in out ? out.run.bill : undefined;
    // Guards: the judge's spend is billed beside the runs', never folded away.
    expect(bill?.judgeCostUsd).toBeCloseTo(0.04);
    expect(bill?.totalCostUsd).toBeCloseTo(0.2);
  });

  it("leaves judgeCostUsd off the bill when no scorer judged", () => {
    // Guards: an absent field, not a 0, so a lock without it reads the same.
    expect("judgeCostUsd" in billOf([paidUsage(1)])).toBe(false);
  });
});

describe("ctx.judge under cancellation", () => {
  it("hands the judge turn the signal of the run it grades, so cancelling the run stops its judge (#1335)", async () => {
    const runs: AbortSignal[] = [];
    const judged: AbortSignal[] = [];
    const port: RunPort = {
      harness: "fake",
      defaults: TAKES_ALL,
      run(_request, use, call) {
        runs.push(call.signal);
        return use(fakeRun("the plan"));
      },
      judge: (_o, _limits, signal) => {
        judged.push(signal);
        return Promise.resolve(graded(0.9));
      },
    };
    await execute(def({ trials: 2 }), port, plan(2));
    // Guards (P0): each judge turn stops with the run it grades, never on
    // its own clock: the same signal, run by run.
    expect(judged).toHaveLength(2);
    expect(judged.map((s, i) => s === runs[i])).toEqual([true, true]);
  });
});

describe("the judge under maxCostUsd", () => {
  it("reserves the judge's share before it runs, inside the ceiling", async () => {
    const port = judgingPort(() => graded(0.9, 0.05), 0.3);
    await execute(def({ maxCostUsd: 1 }), port, plan(2));
    const caps = port.asked.map((a) => a.maxBudgetUsd ?? Infinity);
    // Guards: each judge call is handed a cap: the ceiling stays hard when a
    // judge spends after its run.
    expect(caps).toHaveLength(2);
    expect(caps.every((c) => Number.isFinite(c) && c > 0)).toBe(true);
    expect(caps.every((c) => c <= 1 - 0.3)).toBe(true);
  });

  it("does not call the judge once the budget is spent: cannot tell, nothing more spent", async () => {
    const port = judgingPort(() => graded(0.9), 1);
    const [o] = await execute(def({ maxCostUsd: 1 }), port, plan(1));
    // Guards: a run that spent the whole budget leaves its judge no share;
    // the judge is never started over the ceiling.
    expect(port.asked).toEqual([]);
    expect(o).toMatchObject({ kind: "cannot-tell" });
  });
});

describe("fakeContext's judge", () => {
  it("throws JudgeUnavailableError without a stub, so no unit test calls a model", async () => {
    // Guards: a scorer under test that grades must be handed a judge.
    await expect(
      fakeContext(null).judge({ output: "o", rubric: "r" }),
    ).rejects.toBeInstanceOf(JudgeUnavailableError);
  });

  it("answers with the stub it was given", async () => {
    const ctx = fakeContext(null, 0, {
      judge: () => fakeJudgeResult({ score: 0.7, pass: true }),
    });
    // Guards: the stub stands in for the engine's judge.
    expect((await ctx.judge({ output: "o", rubric: "r" })).score).toBe(0.7);
  });
});

it("onCase hands the judge through to the scorer it wraps", async () => {
  const inner = async (
    run: Run,
    ctx: Parameters<EvalDef<number, boolean, unknown>["score"]>[1],
  ) => (await ctx.judge({ output: run.output, rubric: String(ctx.case) })).pass;
  const wrapped = onCase(inner, (d: { readonly n: number }) => d.n);
  const seen: string[] = [];
  const ctx = fakeContext({ n: 3 }, 0, {
    judge: (o) => {
      seen.push(o.rubric);
      return fakeJudgeResult({ score: 1, pass: true });
    },
  });
  // Guards: an A/B wraps every scorer in onCase; its judge must still reach the engine's.
  expect(await wrapped(fakeRun("x"), ctx)).toBe(true);
  expect(seen).toEqual(["3"]);
});

it("a lock record of an eval that called no judge decodes, and a billed judge is kept", () => {
  const entry = {
    kind: "recorded",
    record: {
      bill: {
        runs: 1,
        totalCostUsd: 0.1,
        costUnreportedRuns: 0,
        totalDurationMs: 10,
        totalInputTokens: 1,
        totalOutputTokens: 1,
        tokensUnreportedRuns: 0,
      },
      report: {},
      rows: [],
    },
  };
  // Guards: Bill.judgeCostUsd is optional in the lock: most evals call no judge.
  expect(recordOfEntry(entry).bill.judgeCostUsd).toBeUndefined();
  const judged = {
    ...entry,
    record: {
      ...entry.record,
      bill: { ...entry.record.bill, judgeCostUsd: 0.04 },
    },
  };
  // Guards: a lock that billed a judge keeps the judge's cost when read back.
  expect(recordOfEntry(judged).bill.judgeCostUsd).toBe(0.04);
});
