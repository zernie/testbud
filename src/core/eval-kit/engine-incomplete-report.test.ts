/**
 * The report an INCOMPLETE eval still prints (`./engine.ts`): built over the
 * runs that are left, saying how many, and never judged.
 */
import { describe, expect, it } from "vitest";
import type { EvalDef, ScoreContext } from "./def.js";
import { runKitEval } from "./engine.js";
import { fakeIo, fakePort, fakeRun } from "./fake-run.test-support.js";
import { reportLines } from "./report-lines.js";
import type { Run } from "./run.js";
import { stat } from "./stat-build.js";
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

/** The outcome's kind and its report's lines, for two cases of two trials. */
async function ended(
  patch: Pick<EvalDef<Case, number, Report>, "score"> &
    Partial<EvalDef<Case, number, Report>>,
) {
  const o = await runKitEval<Case, number, Report>(
    {
      cases: () => [{ n: 0 }, { n: 1 }],
      trials: 2,
      task: () => ({ prompt: "p" }),
      report: (s, i) => ({ rate: rate(s, i) }),
      assert: (r) => r.rate.atLeast(0),
      ...patch,
    },
    { port: fakePort(() => fakeRun("yes")), io: fakeIo() },
  );
  return {
    kind: o.kind,
    lines: "run" in o ? reportLines(o.run.report) : undefined,
  };
}

const halfLost = (_run: Run, ctx: ScoreContext<Case>) =>
  ctx.trial === 1 ? ctx.cannotTell("flaky") : 1;

describe("the report of an incomplete eval", () => {
  it("is built over the runs that are left, and says how many", async () => {
    let judged = 0;
    const { kind, lines } = await ended({
      score: halfLost,
      assert: (r) => {
        judged += 1;
        return r.rate.atLeast(0);
      },
    });
    expect(kind).toBe("incomplete");
    // Guards (#1388): what the paid runs scored is printed, and never as if
    // it were over every planned run.
    expect(lines).toEqual([expect.stringContaining("rate 1 (2 of 4 runs)")]);
    // Guards (P0): it is for printing only, no claim is judged over it.
    expect(judged).toBe(0);
  });

  it("says no statistic has a value when every run is lost", async () => {
    const { lines } = await ended({
      score: (_run, ctx) => ctx.cannotTell("no field"),
    });
    // Guards: no number is printed for a statistic over no run.
    expect(lines).toEqual([expect.stringMatching(/rate no verdict: /)]);
  });

  it("is left out when it cannot be built over what is left", async () => {
    const { kind, lines } = await ended({
      score: halfLost,
      report: () => {
        throw new Error("needs every run");
      },
    });
    // Guards: the lost runs stay the reason; a report that needs them all does
    // not turn an outage into a failed eval.
    expect(kind).toBe("incomplete");
    expect(lines).toEqual([]);
  });
});
