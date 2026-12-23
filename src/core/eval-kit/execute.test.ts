/**
 * The budget `execute` hands each run (`./execute.ts`): with runs in flight at
 * once, the caps they hold plus what was already charged stay under
 * `maxCostUsd`, whichever way a run ends.
 */
import { describe, expect, it } from "vitest";
import { runEffect } from "../effect-run.js";
import type { EvalDef } from "./def.js";
import { execute, executing, LostRun, type RunPort } from "./execute.js";
import {
  fakeRun,
  paidUsage,
  silentUsage,
  TAKES_ALL,
} from "./fake-run.test-support.js";
import type { Plan } from "./plan.js";

const def = (
  patch: Partial<EvalDef<null, number, unknown>>,
): EvalDef<null, number, unknown> => ({
  cases: () => [null],
  trials: 1,
  task: () => ({ prompt: "p" }),
  score: () => 1,
  report: () => ({}),
  ...patch,
});

const plan = (trials: number): Plan<null> => ({
  cases: [null],
  requests: [{ prompt: "p" }],
  trials,
});

const tick = () => new Promise((r) => setTimeout(r, 1));

/**
 * A port whose runs overlap; each spends `spend(cap)` and ends as `end` says.
 * It records the highest charged-plus-held total it saw at any run's start.
 */
function overlappingPort(
  spend: (cap: number) => number,
  end: (i: number) => "ok" | "lost" | "throw" = () => "ok",
): RunPort & { readonly caps: number[]; peak: () => number } {
  const caps: number[] = [];
  const held = new Set<number>();
  let charged = 0;
  let peak = 0;
  let next = 0;
  return {
    harness: "fake",
    defaults: TAKES_ALL,
    caps,
    peak: () => peak,
    async run(_request, use, call) {
      const i = next++;
      const cap = call.limits.maxBudgetUsd ?? Infinity;
      caps.push(cap);
      held.add(i);
      peak = Math.max(
        peak,
        charged + [...held].reduce((a, j) => a + (caps[j] ?? 0), 0),
      );
      await tick();
      const how = end(i);
      const cost = how === "throw" ? 0 : spend(cap);
      held.delete(i);
      charged += cost;
      if (how === "lost")
        throw new LostRun("lost", paidUsage(cost), { kind: "harness-error" });
      if (how === "throw") throw new Error("boom");
      return use(fakeRun("yes", paidUsage(cost)));
    },
  };
}

const ENDS = ["lost", "throw"] as const;

describe("execute under maxCostUsd with runs in flight at once", () => {
  it("never hands out caps that, with what was charged, exceed the budget", async () => {
    const port = overlappingPort((cap) => cap);
    await execute(def({ concurrency: 2, maxCostUsd: 1 }), port, plan(4));
    // Guards (P1): the eval-wide ceiling holds across concurrent runs; each
    // in-flight run gets a share, never the whole remaining budget.
    expect(port.peak()).toBeLessThanOrEqual(1 + 1e-9);
    expect(port.caps.length).toBeGreaterThanOrEqual(2);
  });

  it("releases a lost run's share and charges what it reported; a run that reported nothing keeps its share charged", async () => {
    // Run 0 is lost after reporting 0.1; run 1 throws with nothing reported.
    const port = overlappingPort(
      (cap) => Math.min(cap, 0.1),
      (i) => ENDS[i] ?? "ok",
    );
    const out = await execute(
      def({ concurrency: 2, maxCostUsd: 1 }),
      port,
      plan(4),
    );
    // Guards: run 0's share comes back less its reported 0.1, so run 2 starts
    // with 0.4 beside run 1's held 0.5; run 1's whole 0.5 is then charged, so
    // nothing is left for run 3 and it is not run.
    expect(port.caps).toEqual([0.5, 0.5, 0.4]);
    expect(port.peak()).toBeLessThanOrEqual(1 + 1e-9);
    // Guards: each lost run says what ended it as a type: the port's own
    // cause, a port that threw, and a run the budget never started.
    const ends = out.map((o) => [o.kind, "cause" in o ? o.cause.kind : ""]);
    expect(ends).toEqual([
      ["errored", "harness-error"],
      ["errored", "run-failed"],
      ["scored", ""],
      ["not-run", "over-budget"],
    ]);
  });

  it("charges a lost run that reported no cost its whole share (#416)", async () => {
    // Run 0 is lost with no cost reported: it may have spent up to its cap.
    const caps: number[] = [];
    let i = 0;
    const port: RunPort = {
      harness: "fake",
      defaults: TAKES_ALL,
      async run(_request, use, call) {
        caps.push(call.limits.maxBudgetUsd ?? Infinity);
        if (i++ === 0) throw new LostRun("killed", silentUsage());
        return use(fakeRun("yes", paidUsage(0.25)));
      },
    };
    await execute(def({ maxCostUsd: 1 }), port, plan(2));
    // Guards (P1): an unreported spend is assumed to be the cap, never $0,
    // so the eval-wide ceiling holds when the harness reports nothing.
    expect(caps).toEqual([1]);
  });

  it("gives a single run at a time the whole budget not yet charged", async () => {
    const port = overlappingPort(() => 0.25);
    await execute(def({ maxCostUsd: 1 }), port, plan(3));
    // Guards: concurrency 1 keeps the cap, the budget not yet charged.
    expect(port.caps).toEqual([1, 0.75, 0.5]);
  });
});

const NEVER_LAUNCHED = {
  kind: "hook-not-launched",
  hook: "PreToolUse:Bash",
  event: "PreToolUse",
  exit: 127,
} as const;
const twoCases: Plan<null> = {
  cases: [null, null],
  requests: [{ prompt: "broken" }, { prompt: "fine" }],
  trials: 3,
};

/** A port that loses every run of the "broken" case to `cause`, and counts what it started. */
function losing(cause: ConstructorParameters<typeof LostRun>[2]) {
  const started: string[] = [];
  const port: RunPort = {
    harness: "fake",
    defaults: TAKES_ALL,
    run(request, use) {
      started.push(request.prompt);
      if (request.prompt === "broken")
        return Promise.reject(new LostRun("no jq", paidUsage(0.1), cause));
      return use(fakeRun("yes", paidUsage(0.1)));
    },
  };
  return { port, started };
}

it("runs trial 1 of every case, then trial 2 of every case", async () => {
  const started: unknown[] = [];
  const port: RunPort = {
    harness: "fake",
    defaults: TAKES_ALL,
    run: (request, use) => {
      started.push(request.prompt);
      return use(fakeRun("yes"));
    },
  };
  const out = await execute(def({ cases: () => [null, null] }), port, {
    cases: [null, null],
    requests: [{ prompt: "baseline" }, { prompt: "treatment" }],
    trials: 2,
  });
  // Guards (P1): a slow hour or a limit met half-way falls on both arms, not on the later one.
  expect(started).toEqual(["baseline", "treatment", "baseline", "treatment"]);
  // Guards: each outcome still names the case and trial it is of.
  expect(out.map((o) => [o.index, o.trial])).toEqual([
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ]);
});

describe("a run lost to its world stops its case's later trials (#651)", () => {
  it("a hook that never launched: the case's later trials never start, the other case runs whole", async () => {
    const { port, started } = losing(NEVER_LAUNCHED);
    const out = await execute(
      def({ cases: () => [null, null] }),
      port,
      twoCases,
    );
    // Guards: trials 2-3 of the broken case would be lost the same way, so they never spend.
    expect(started).toEqual(["broken", "fine", "fine", "fine"]);
    // Guards: the trials not started are not-run with the same typed cause, and say so.
    const broken = out.filter((o) => o.index === 0);
    expect(broken.map((o) => ("cause" in o ? o.cause : o))).toEqual([
      NEVER_LAUNCHED,
      NEVER_LAUNCHED,
      NEVER_LAUNCHED,
    ]);
    expect(broken.map((o) => o.kind)).toEqual([
      "errored",
      "not-run",
      "not-run",
    ]);
    expect(
      broken.map((o) => o.kind === "not-run" && o.why.startsWith("not run:")),
    ).toEqual([false, true, true]);
    expect(out.filter((o) => o.index === 1).map((o) => o.kind)).toEqual([
      "scored",
      "scored",
      "scored",
    ]);
  });

  it("any other loss leaves the case's later trials to run", async () => {
    const { port, started } = losing({ kind: "harness-error" });
    await execute(def({ cases: () => [null, null] }), port, twoCases);
    // Guards: foreign losses pass — only a fact of the world stops a case.
    expect(started.filter((p) => p === "broken")).toHaveLength(3);
  });
});

describe("a loss every later run would meet stops the eval", () => {
  it.each([
    { kind: "rate-limited" },
    { kind: "setup-failed" },
    { kind: "not-started", code: "ENOENT" },
    { kind: "model-substituted" },
  ] as const)("$kind: no later run of any case starts", async (cause) => {
    const { port, started } = losing(cause);
    const out = await execute(
      def({ cases: () => [null, null] }),
      port,
      twoCases,
    );
    // Guards (P0): a rate limit or a refused setup repeats on every run, so
    // the eval spends on none of them.
    expect(started).toEqual(["broken"]);
    // Guards (P0): every slot not started is still reported, lost to the
    // same cause, so no arm shrinks silently.
    expect(out.map((o) => ("cause" in o ? o.cause : o))).toEqual(
      Array.from({ length: 6 }, () => cause),
    );
    expect(
      out.map((o) => o.kind === "not-run" && o.why.startsWith("not run:")),
    ).toEqual([false, true, true, true, true, true]);
  });

  it("a slot it stops holds no budget", async () => {
    const caps: number[] = [];
    const port: RunPort = {
      harness: "fake",
      defaults: TAKES_ALL,
      run(_request, _use, call) {
        caps.push(call.limits.maxBudgetUsd ?? Infinity);
        return Promise.reject(
          new LostRun("429", paidUsage(0), { kind: "rate-limited" }),
        );
      },
    };
    await execute(def({ maxCostUsd: 1 }), port, plan(3));
    // Guards: a stopped slot is answered before it takes a cap from the budget.
    expect(caps).toEqual([1]);
  });
});

describe("a loss that reaches less than the eval", () => {
  it("a prompt too large to pass stops its own case, never the other", async () => {
    const { port, started } = losing({ kind: "not-started", code: "E2BIG" });
    await execute(def({ cases: () => [null, null] }), port, twoCases);
    // Guards: E2BIG is the request's; a shorter prompt still starts.
    expect(started).toEqual(["broken", "fine", "fine", "fine"]);
  });

  it.each([
    { kind: "signal", signal: "SIGKILL" },
    { kind: "harness-error" },
    { kind: "not-started", code: "ENOBUFS" },
    { kind: "not-started", code: "EAGAIN" },
    { kind: "timed-out" },
  ] as const)("%j stops nothing", async (cause) => {
    const { port, started } = losing(cause);
    await execute(def({ cases: () => [null, null] }), port, twoCases);
    // Guards (P0): a loss that might not repeat never stops another run.
    expect(started).toHaveLength(6);
  });
});

/** Resolves once `signal` fires. */
const fired = (signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    signal.addEventListener(
      "abort",
      () => {
        resolve();
      },
      { once: true },
    );
  });

/**
 * A port whose runs start, then wait for their signal: once it fires a run
 * either rejects as cancelled (`cancels`) or, ignoring the kill, finishes as
 * the cancel arrives and hands its run to `use`. It records every signal it
 * was handed and how each run's promise settled.
 */
function waitingPort(end: "cancels" | "finishes") {
  const signals: AbortSignal[] = [];
  const settled: Promise<unknown>[] = [];
  const port: RunPort = {
    harness: "fake",
    defaults: TAKES_ALL,
    run(_request, use, call) {
      signals.push(call.signal);
      const p = fired(call.signal).then(() => {
        if (end === "cancels") throw new Error("cancelled");
        return use(fakeRun("partial"));
      });
      settled.push(
        p.then(
          () => "resolved",
          (e: unknown) => e,
        ),
      );
      return p;
    },
  };
  return { port, signals, settled };
}

/** `def`, counting the runs its scorer was handed. */
function counted(patch: Partial<EvalDef<null, number, unknown>> = {}) {
  const scored: unknown[] = [];
  const d = def({
    ...patch,
    score: (run) => {
      scored.push(run);
      return 1;
    },
  });
  return { d, scored };
}

/** Resolves once `port` started `n` runs. */
async function started(signals: readonly AbortSignal[], n: number) {
  while (signals.length < n) await tick();
}

/** `program`, interrupted once both of its runs started. */
const interruptedOnce =
  (program: ReturnType<typeof executing>, signals: readonly AbortSignal[]) =>
  (fx: Readonly<typeof import("effect")>) =>
    fx.Effect.gen(function* () {
      const fiber = yield* fx.Effect.forkChild(program(fx));
      yield* fx.Effect.promise(() => started(signals, 2));
      yield* fx.Fiber.interrupt(fiber);
    });

describe("interrupting the eval cancels each run in flight (#1335)", () => {
  it("fires the signal of every run in flight, and no cancelled run is scored", async () => {
    const { port, signals, settled } = waitingPort("cancels");
    const { d, scored } = counted({ concurrency: 2 });
    await runEffect(interruptedOnce(executing(d, port, plan(2)), signals));
    // Guards (P0): an interrupted eval fires each in-flight run's signal, so
    // the port's runner stops the agent instead of letting it spend.
    expect(signals.map((s) => s.aborted)).toEqual([true, true]);
    const ends = await Promise.all(settled);
    // Guards: each run ended as cancelled, never as a finished trial.
    expect(ends.map((e) => (e instanceof Error ? e.message : e))).toEqual([
      "cancelled",
      "cancelled",
    ]);
    expect(scored).toEqual([]);
  });

  it("on a timeout, a run that finished as the cancel arrived is never handed to its scorer", async () => {
    const { port, signals, settled } = waitingPort("finishes");
    const { d, scored } = counted();
    const program = executing(d, port, plan(1));
    const out = await runEffect((fx) =>
      fx.Effect.timeoutOption(program(fx), "10 millis"),
    );
    expect(out._tag).toBe("None");
    expect(signals.map((s) => s.aborted)).toEqual([true]);
    const [end] = await Promise.all(settled);
    // Guards (P0): a cancelled run's partial output is never scored, so no
    // judge spends on it and it never counts as a trial.
    expect(end instanceof Error ? end.message : end).toBe("trial cancelled");
    expect(scored).toEqual([]);
  });
});
