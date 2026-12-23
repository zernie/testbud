/**
 * `paid_judged` (`./judged.ts`): the run's reply goes to the judge with the
 * rubric, bar and model it was built with, the verdict's pass is the score,
 * bad options are refused when it is built, and a harness with no judge
 * refuses the eval at plan.
 */
import { describe, expect, it } from "vitest";

import { fakeJudgeResult, type JudgeOptions } from "../judge-result.js";
import type { EvalCapability } from "../live-driver.js";
import type { EvalDef } from "./def.js";
import { fakeContext, fakeIo, fakeRun } from "./fake.js";
import { onFake } from "./fake-run.test-support.js";
import { JUDGE_CAPABILITY } from "./judge.js";
import { paid_judged } from "./judged.js";
import { plan } from "./plan.js";

/** A context whose judge records what it was asked and scores `score`. */
function judging(score: number) {
  const asked: JudgeOptions[] = [];
  const ctx = fakeContext(null, 0, {
    judge: (o) => {
      asked.push(o);
      return fakeJudgeResult({ score, pass: score >= (o.threshold ?? 0.5) });
    },
  });
  return { asked, ctx };
}

describe("paid_judged", () => {
  it("hands the judge the run's reply with its rubric, bar and model, and scores the verdict's pass", async () => {
    const yes = judging(0.9);
    const s = paid_judged("lists the steps in order", {
      threshold: 0.8,
      model: "opus",
    });
    // Guards: the score is the verdict's pass, graded on this run's reply.
    expect(await s(fakeRun({ output: "1. read 2. edit" }), yes.ctx)).toBe(true);
    expect(yes.asked).toEqual([
      {
        output: "1. read 2. edit",
        rubric: "lists the steps in order",
        threshold: 0.8,
        model: "opus",
      },
    ]);
    const no = judging(0.2);
    expect(await paid_judged("r")(fakeRun({ output: "x" }), no.ctx)).toBe(
      false,
    );
    // Guards: no model named leaves the judge on the harness's own.
    expect(no.asked[0]).not.toHaveProperty("model");
  });

  it("refuses a blank rubric, a bar outside [0, 1] and a blank model when it is built", () => {
    // Guards: a bad option is refused before any run spends.
    expect(() => paid_judged(" ")).toThrow(/rubric/);
    expect(() => paid_judged("r", { threshold: 1.5 })).toThrow();
    expect(() => paid_judged("r", { threshold: -0.1 })).toThrow();
    expect(() => paid_judged("r", { model: "" })).toThrow(/model/);
  });

  it("is refused at plan on a harness that offers no judge", () => {
    const def: EvalDef<null, boolean, unknown> = {
      cases: () => [null],
      trials: 1,
      task: () => ({ prompt: "p" }),
      score: paid_judged("lists the steps in order"),
      report: () => ({}),
    };
    const on = (capabilities: readonly EvalCapability[]) =>
      plan(def, fakeIo(), onFake({ capabilities }));
    // Guards (P1): an eval that needs a judge never spends a run where none can run.
    expect("why" in on([])).toBe(true);
    expect("plan" in on([JUDGE_CAPABILITY])).toBe(true);
  });
});
