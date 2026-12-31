/**
 * The engine end to end over a fake run port: plan → score → ledger → reduce
 * → gate. Its one promise is checked from every side: missing evidence never
 * becomes a number or a pass, and every run it started is on the bill.
 */
import { describe, expect, it } from "vitest";
import type { EvalDef } from "./def.js";
import { billOf } from "./bill.js";
import { runKitEval, type KitLock } from "./engine.js";
import { CannotTellError } from "../cannot-tell-error.js";
import { LostRun } from "./execute.js";
import {
  fakeIo,
  fakePort,
  fakeRun,
  paidUsage,
  silentUsage,
  onFake,
} from "./fake-run.test-support.js";
import { resolveRequest } from "./resolve.js";
import { abDelta, type AbDeltaValue } from "./ab-delta.js";
import { fakeRun as liveLikeRun } from "./fake.js";
import { recordOfEntry } from "./record.js";
import { reportLines } from "./report-lines.js";
import type { Run, RunRequest } from "./run.js";
import type { Samples, ReduceInput } from "./samples.js";
import { stat } from "./stat-build.js";
import { syncOnly } from "./sync-only.js";
import type { Stat } from "./stat.js";

interface Case {
  readonly n: number;
}
interface Report {
  readonly rate: Stat<number>;
}

const rate = stat<number, number, Case>(
  { id: "t:rate" },
  (xs) => xs.filter((x) => x.value === 1).length / xs.length,
);

const report = (s: Samples<Case, number>, i: ReduceInput): Report => ({
  rate: rate(s, i),
});

const def = (
  patch: Partial<EvalDef<Case, number, Report>> = {},
): EvalDef<Case, number, Report> => ({
  cases: () => [{ n: 0 }, { n: 1 }],
  trials: 2,
  task: (c) => ({ prompt: `case ${String(c.n)}` }),
  score: (run) => (run.output === "yes" ? 1 : 0),
  report,
  assert: (r) => r.rate.atLeast(0.9),
  ...patch,
});

const run = (
  d: EvalDef<Case, number, Report>,
  reply: (request: RunRequest) => Run = () => fakeRun("yes"),
) => {
  const port = fakePort(reply);
  return { port, outcome: runKitEval(d, { port, io: fakeIo() }) };
};

describe("runKitEval", () => {
  it("passes when every run left evidence and the claim holds", async () => {
    const { port, outcome } = run(def());
    // Guards: the one path to a pass is a TRUE claim over measured statistics.
    expect((await outcome).kind).toBe("passed");
    expect(port.ran).toHaveLength(4);
  });

  it("fails a claim that does not hold, keeping the report", async () => {
    const { outcome } = run(def(), () => fakeRun("no"));
    const o = await outcome;
    // Guards: a FALSE claim fails, and the report is still there to read.
    expect(o.kind).toBe("failed");
    expect(o.kind === "failed" && o.run.report !== undefined).toBe(true);
  });

  it("is measured, never passed, with no assert", async () => {
    const { outcome } = run(def({ assert: undefined }));
    // Guards: an eval without a gate reports; it never claims to have passed.
    expect((await outcome).kind).toBe("measured");
  });
});

describe("runKitEval and a claim with no signal", () => {
  interface ArmCase {
    readonly arm: "before" | "after";
  }
  interface AbReport {
    readonly delta: Stat<AbDeltaValue>;
  }
  const delta = abDelta(
    { arm: (c: ArmCase) => c.arm, case: () => "all" },
    {
      baseline: "before",
      treatment: "after",
      better: "higher",
    },
  );

  it("an abDelta with no signal ends inconclusive, never failed or incomplete", async () => {
    const port = fakePort(() => fakeRun("yes"));
    const ab: EvalDef<ArmCase, number, AbReport> = {
      cases: () => [{ arm: "before" }, { arm: "after" }],
      trials: 3,
      task: (c) => ({ prompt: c.arm }),
      // Both arms score the same: so there is no signal.
      score: (r) => (r.output === "yes" ? 1 : 0),
      report: (s, i) => ({ delta: delta(s, i) }),
      assert: (r) => r.delta.equals("better", (v) => v.verdict),
    };
    const outcome = await runKitEval(ab, { port, io: fakeIo() });
    // Guards (P1): no signal is UNKNOWN, so no claim was judged: never the "the
    // harness got worse" failure, and with every run there never the
    // "incomplete" of an outage, whose cure is to run again (#1389).
    expect(outcome.kind).toBe("inconclusive");
    expect(outcome.kind === "inconclusive" ? outcome.why : "").toMatch(
      /no signal/,
    );
    // Guards: the scores of the runs it paid for are there to print (#1388).
    expect(
      outcome.kind === "inconclusive" && reportLines(outcome.run.report),
    ).toHaveLength(1);
  });
});

describe("runKitEval and lost runs", () => {
  it("is incomplete when runs cannot tell, whatever the statistics say", async () => {
    const { outcome } = run(
      def({ score: (_run, ctx) => ctx.cannotTell("no field") }),
    );
    // Guards: "cannot tell" never becomes a pass: the ledger stops the eval before the gate.
    expect((await outcome).kind).toBe("incomplete");
  });

  it("is incomplete when one case lost its runs, even if the others pass", async () => {
    const { outcome } = run(
      def({
        trials: 2,
        missing: 0.5,
        score: (_run, ctx) =>
          ctx.case.n === 1 ? ctx.cannotTell("no field") : 1,
      }),
    );
    // Guards: per case, not pooled: case 1 lost both of its runs.
    expect((await outcome).kind).toBe("incomplete");
  });

  it("accepts lost runs within the declared share, and still gates", async () => {
    const { outcome } = run(
      def({
        missing: 0.5,
        score: (_run, ctx) => (ctx.trial === 1 ? ctx.cannotTell("flaky") : 1),
      }),
    );
    // Guards: a declared share is a tolerance the engine honours by name.
    expect((await outcome).kind).toBe("passed");
  });

  it("treats a score that is not evidence as a lost run", async () => {
    const { outcome } = run(def({ score: () => Number.NaN }));
    // Guards: NaN is never a score.
    expect((await outcome).kind).toBe("incomplete");
  });

  it("does not pass over no case", async () => {
    const { port, outcome } = run(def({ cases: () => [] }));
    // Guards: an empty plan has no evidence, so its claim is UNKNOWN: never
    // passed and never a false claim. No run was lost, so it is not incomplete.
    expect((await outcome).kind).toBe("inconclusive");
    expect(port.ran).toHaveLength(0);
  });
});

describe("runKitEval and a scorer that throws", () => {
  it("fails the eval when a scorer throws, even within the declared missing share", async () => {
    const { outcome } = run(
      def({
        missing: 0.5,
        score: (r, ctx) => {
          if (ctx.trial === 1 && ctx.case.n === 0)
            throw new TypeError("bad scorer");
          return r.output === "yes" ? 1 : 0;
        },
      }),
    );
    const o = await outcome;
    // Guards: a scorer bug fails the eval outright; `missing` absorbs lost runs, never a bug (#1268).
    expect(o.kind).toBe("failed");
    expect(o.kind === "failed" && o.run.report).toBeUndefined();
    expect(o.kind === "failed" && o.why).toContain("bad scorer");
  });

  it("treats a thrown CannotTellError as a lost run, within the declared share", async () => {
    const lostOnce = (missing: number) =>
      run(
        def({
          missing,
          score: (_r, ctx) => {
            if (ctx.trial === 1)
              throw new CannotTellError([
                {
                  verdict: "unknown",
                  message: "no verdict",
                  harness: "judge",
                  why: "timed out",
                },
              ]);
            return 1;
          },
        }),
      ).outcome;
    // Guards: a judge with no verdict loses the run (not a fail, not a bug): incomplete with no share, passed within one (#1268).
    expect((await lostOnce(0)).kind).toBe("incomplete");
    expect((await lostOnce(0.5)).kind).toBe("passed");
  });
});

describe("runKitEval after a scorer bug", () => {
  it("stops at the first scorer bug: no further run starts", async () => {
    // A JavaScript scorer written before run.file returned a Promise.
    const unawaited = (r: Run): number => {
      const read: unknown = r.file("a");
      return Reflect.get(Object(read), "state") === "present" ? 1 : 0;
    };
    const { port, outcome } = run(
      def({
        cases: () => [{ n: 0 }, { n: 1 }, { n: 2 }],
        trials: 3,
        score: unawaited,
      }),
      // The public fake: its run.file refuses a field read off the promise, as a live run's does.
      () => liveLikeRun({ output: "yes" }),
    );
    const o = await outcome;
    // Guards (P1): a scorer bug fails the eval whatever later runs show, so
    // none of them starts: the bug costs one run, not the whole eval.
    expect(o.kind).toBe("failed");
    expect(o.kind === "failed" && o.why).toContain("await");
    expect(port.ran).toHaveLength(1);
    expect(o.kind === "failed" && o.run.bill.runs).toBe(1);
  });
});

describe("the bill", () => {
  it("counts unreported cost as unreported, never as 0", async () => {
    const { outcome } = run(def(), (request) =>
      fakeRun(
        "yes",
        request.prompt === "case 0" ? paidUsage(0.25) : silentUsage(),
      ),
    );
    const o = await outcome;
    // Guards: a run whose harness wrote no cost is counted apart, not added as free.
    expect(o.kind === "passed" && o.run.bill).toMatchObject({
      runs: 4,
      totalCostUsd: 0.5,
      costUnreportedRuns: 2,
      tokensUnreportedRuns: 2,
    });
  });

  it("bills a run that failed to start, with its cost unreported", async () => {
    const port = fakePort(() => {
      throw new Error("no sandbox");
    });
    const o = await runKitEval(def(), { port, io: fakeIo() });
    // Guards: a failed run is on the bill and is evidence of nothing.
    expect(o.kind).toBe("incomplete");
    expect(o.kind === "incomplete" && o.run.bill.costUnreportedRuns).toBe(4);
  });

  it("stops starting runs once the reported cost reaches maxCostUsd", async () => {
    const { port, outcome } = run(
      def({ cases: () => [{ n: 0 }], trials: 3, maxCostUsd: 1 }),
      () => fakeRun("yes", paidUsage(1)),
    );
    // Guards: the budget stops spending, and the runs it stopped are lost, not passed.
    expect((await outcome).kind).toBe("incomplete");
    expect(port.ran).toHaveLength(1);
  });
});

describe("runKitEval and runs the harness said errored", () => {
  it("names why the runs were lost on the incomplete line", async () => {
    const port = fakePort(() => {
      throw new Error("the project is not a git work tree");
    });
    const o = await runKitEval(def(), { port, io: fakeIo() });
    // Guards (P2): the cause of an incomplete eval is printed, each distinct reason once.
    expect(o.kind === "incomplete" && o.why).toMatch(
      /lost because the run failed: the project is not a git work tree$/,
    );
  });

  it("bills a run the harness said errored with the cost it reported, and charges the budget", async () => {
    const port = fakePort(() => {
      throw new LostRun("rate limited", paidUsage(1));
    });
    const o = await runKitEval(
      def({ cases: () => [{ n: 0 }], trials: 3, maxCostUsd: 1 }),
      { port, io: fakeIo() },
    );
    // Guards: an errored run is lost, its reported cost is on the bill, and
    // it counts against maxCostUsd, so a run of errors cannot spend past it.
    expect(o.kind).toBe("incomplete");
    expect(o.kind === "incomplete" && o.run.bill.totalCostUsd).toBe(1);
    expect(port.ran).toHaveLength(1);
  });
});

describe("the report rule", () => {
  it("fails a report with a number outside a Stat", async () => {
    const { outcome } = run(
      def({
        assert: undefined,
        report: (s, i) => Object.assign(report(s, i), { total: 3 }),
      }),
    );
    // Guards: a number no stat() counted the coverage of never reaches a gate or a lock.
    expect((await outcome).kind).toBe("failed");
  });

  it("fails a report that carries the agent's own text", async () => {
    const { outcome } = run(
      def({
        assert: undefined,
        report: (s, i) =>
          Object.assign(report(s, i), {
            note: s.scored.at(0)?.case.n === 0 ? "the agent said yes" : "",
          }),
      }),
      () => fakeRun("the agent said yes"),
    );
    // Guards: a gate over the agent's own words is a gate the agent can write.
    expect((await outcome).kind).toBe("failed");
  });

  it("fails when report throws", async () => {
    const { outcome } = run(
      def({
        report: () => {
          throw new Error("bad report");
        },
      }),
    );
    // Guards: an aggregator's exception fails the eval, never skips the gate.
    expect((await outcome).kind).toBe("failed");
  });
});

describe("before any run", () => {
  it("skips when skipIf says why, and runs nothing", async () => {
    const { port, outcome } = run(def({ skipIf: () => "no key" }));
    // Guards: a skip is loud and spends nothing.
    expect(await outcome).toEqual({ kind: "skipped", why: "no key" });
    expect(port.ran).toHaveLength(0);
  });

  it("refuses a definition that skipped defineEval's parse, and runs nothing", async () => {
    const { port, outcome } = run(def({ trials: 0 }));
    // Guards: the engine parses at its boundary too, for a runner of its own.
    expect((await outcome).kind).toBe("refused");
    expect(port.ran).toHaveLength(0);
  });

  it("refuses a task result that is not a RunRequest, and runs nothing", async () => {
    const typo = { prompt: "p", promt: "typo" };
    const { port, outcome } = run(
      def({
        task: () => typo,
      }),
    );
    // Guards: a bad request is refused at plan time, before anything spends.
    expect((await outcome).kind).toBe("refused");
    expect(port.ran).toHaveLength(0);
  });

  it("refuses a piece that met a promise, and runs nothing", async () => {
    const cases = (): readonly Case[] => {
      void syncOnly(Promise.resolve([]), "cases");
      return [];
    };
    const { port, outcome } = run(def({ cases }));
    const o = await outcome;
    // Guards: an async cases inside a battery escaped the plan as a throw.
    expect(o.kind === "refused" && o.why).toMatch(/cases returned a Promise/);
    expect(port.ran).toHaveLength(0);
  });
});

describe("the port's start", () => {
  const begun = (
    begin: (runs: number) => Promise<void>,
  ): ReturnType<typeof fakePort> & { readonly begin: typeof begin } => ({
    ...fakePort(() => fakeRun("yes")),
    begin,
  });

  it("is told how many runs the plan holds, after the plan and before the first run", async () => {
    const order: string[] = [];
    const port = begun((runs) => {
      order.push(`begin ${String(runs)}`);
      return Promise.resolve();
    });
    const outcome = await runKitEval(
      def({
        task: (c) => {
          order.push("plan");
          return { prompt: `case ${String(c.n)}` };
        },
      }),
      { port, io: fakeIo() },
    );
    // Guards: the place is readied once, for the whole plan, before anything spends.
    expect(outcome.kind).toBe("passed");
    expect(order).toEqual(["plan", "plan", "begin 4"]);
  });

  it("refuses the eval when the port cannot start, and runs nothing", async () => {
    const port = begun(() => Promise.reject(new Error("no sandbox here")));
    const outcome = await runKitEval(def(), { port, io: fakeIo() });
    // Guards (P0): a place that cannot be readied is a refusal, never a pass or a lost-run count.
    expect(outcome.kind).toBe("refused");
    expect(port.ran).toHaveLength(0);
  });

  it("is never started for an eval that skips", async () => {
    let started = false;
    const port = begun(() => {
      started = true;
      return Promise.resolve();
    });
    const outcome = await runKitEval(def({ skipIf: () => "not here" }), {
      port,
      io: fakeIo(),
    });
    // Guards: an eval that skips on this machine asks nothing of its sandbox.
    expect(outcome.kind).toBe("skipped");
    expect(started).toBe(false);
  });
});

/** A lock that records the first run it is handed and replays it after, as JSON. */
function recordingLock() {
  const state: { record: unknown; seen: unknown[] } = {
    record: undefined,
    seen: [],
  };
  const lock: KitLock = async (planned, go) => {
    state.seen.push(planned);
    if (state.record !== undefined)
      return { kind: "replayed", record: recordOfEntry(state.record) };
    const ran = await go();
    state.record = JSON.parse(JSON.stringify(ran.entry));
    return { kind: "ran", outcome: ran.outcome };
  };
  return { lock, state };
}

const half = (r: RunRequest): Run =>
  fakeRun(r.prompt === "case 0" ? "yes" : "no");

describe("runKitEval and the eval lock", () => {
  it("hands the lock the plan before any run, and runs nothing on a replay", async () => {
    const { lock, state } = recordingLock();
    await runKitEval(def(), { port: fakePort(half), io: fakeIo(), lock });
    const port = fakePort(half);
    const outcome = await runKitEval(def(), { port, io: fakeIo(), lock });
    // Guards (P0): the lock decides before a run starts; a replay spends nothing.
    expect(port.ran).toHaveLength(0);
    expect(outcome.kind === "failed" && outcome.run.replayed).toBe(true);
    expect(state.seen.at(-1)).toEqual({
      plan: {
        cases: [{ n: 0 }, { n: 1 }],
        // As resolved on the port's harness: the lock records what a run gets.
        requests: ["case 0", "case 1"].map((prompt) =>
          resolveRequest({ prompt }, {}, onFake()),
        ),
        trials: 2,
      },
      missing: 0,
      pieces: {
        score: { id: null, key: null },
        report: { id: null, key: null },
      },
    });
  });

  it("runs the plan when the lock asks it to", async () => {
    const port = fakePort(() => fakeRun("yes"));
    const outcome = await runKitEval(def(), {
      port,
      io: fakeIo(),
      lock: async (_planned, go) => ({
        kind: "ran",
        outcome: (await go()).outcome,
      }),
    });
    // Guards: a lock that records runs the eval exactly as an unlocked one.
    expect(outcome.kind).toBe("passed");
    expect(port.ran).toHaveLength(4);
  });
});

describe("runKitEval on a replay", () => {
  it.each([
    { bar: 0.4, kind: "passed" },
    { bar: 0.5, kind: "passed" },
    { bar: 0.9, kind: "failed" },
  ] as const)(
    "judges the current assert over the recorded statistics (bar $bar → $kind)",
    async ({ bar, kind }) => {
      const { lock } = recordingLock();
      const first = await runKitEval(def(), {
        port: fakePort(half),
        io: fakeIo(),
        lock,
      });
      const port = fakePort(half);
      const again = await runKitEval(
        def({ assert: (r) => r.rate.atLeast(bar) }),
        { port, io: fakeIo(), lock },
      );
      // Guards (P0): a bar changed after --update is judged on --check, never the recorded verdict.
      expect(first.kind).toBe("failed");
      expect(again.kind).toBe(kind);
      expect(port.ran).toHaveLength(0);
    },
  );

  it("keeps a statistic's coverage on replay", async () => {
    const { lock } = recordingLock();
    const flaky = (missing: number) =>
      def({
        missing,
        trials: 4,
        score: (_run, ctx) => (ctx.trial < 2 ? ctx.cannotTell("flaky") : 1),
      });
    const first = await runKitEval(flaky(0.5), {
      port: fakePort(half),
      io: fakeIo(),
      lock,
    });
    const again = await runKitEval(flaky(0.25), {
      port: fakePort(half),
      io: fakeIo(),
      lock,
    });
    // Guards (P0): the runs a statistic lost are recorded with it: judged against a
    // tighter share they are UNKNOWN, never a pass and never a false claim: the
    // eval is incomplete (the real lock also hashes `missing`, so there this
    // replay is stale before it is judged).
    expect(first.kind).toBe("passed");
    expect(again.kind).toBe("incomplete");
    expect(again.kind === "incomplete" ? again.why : "").toMatch(/no evidence/);
  });
});

describe("runKitEval on a lock it cannot read", () => {
  it("refuses a recorded report it cannot restore", async () => {
    const outcome = await runKitEval(def(), {
      port: fakePort(half),
      io: fakeIo(),
      lock: () =>
        Promise.resolve({
          kind: "replayed",
          record: {
            bill: billOf([]),
            report: { rate: { $stat: { of: 1 } } },
            rows: [],
          },
        }),
    });
    // Guards: a hand-edited lock never replays as a verdict.
    expect(outcome.kind).toBe("refused");
    expect(outcome.kind === "refused" ? outcome.why : "").toMatch(
      /report\.rate.*--update/,
    );
  });
});
