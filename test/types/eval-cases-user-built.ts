/**
 * Type-level constraint: a battery's CASE is data a user writes, so a test of
 * their own scorer or report over a built-in battery's cases builds one as a
 * literal and hands it to the doubles in `testbud/eval/testing`. Cases are
 * not sealed outputs (`sealed-outputs.ts`): sealing one leaves no way to write
 * it, since only the battery's own `cases` returns it.
 *
 * Compiled with `tsc --noEmit` (npm run test:types); never executed.
 */
import type {
  Aggregator,
  ArmedCase,
  Sample,
  ScoreContext,
  Scorer,
  TriggerCase,
} from "../../dist/entries/eval.js";
import { fakeContext, fakeSample } from "../../dist/entries/eval/testing.js";

// Guards: a trigger-rate case written as a literal is a TriggerCase, so a
// trigger-rate report's input and a scorer's context can be faked from one.
export const triggerSample: Sample<TriggerCase, boolean> = fakeSample({
  case: { set: "relevant", prompt: "p" },
  value: true,
});
export const triggerContext: ScoreContext<TriggerCase> = fakeContext({
  set: "irrelevant",
  prompt: "p",
});

// Guards: the same for an A/B case under one arm.
export const armedContext: ScoreContext<
  ArmedCase<{ readonly n: number }, "a">
> = fakeContext({ case: { n: 1 }, arm: "a", caseIndex: 0 });

// Guards: the fakes reach a battery's own pieces, typed over its case.
export const scoreTrigger = (
  s: Scorer<boolean, TriggerCase>,
  r: Parameters<Scorer<boolean, TriggerCase>>[0],
): ReturnType<Scorer<boolean, TriggerCase>> =>
  s(r, fakeContext({ set: "relevant", prompt: "p" }));
export type TriggerAggregator = Aggregator<boolean, unknown, TriggerCase>;
