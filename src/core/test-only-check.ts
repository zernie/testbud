/**
 * A check that judges a harness test's result and that no eval's run can
 * answer: its mark, and the two places that refuse it. The types keep such a
 * check off an eval; this is for a JavaScript one.
 *
 * Pure.
 */
import { isEvalRun } from "./run-facts.js";

/** The mark of a check no eval's run can answer; registered, so every copy of testbud reads it. */
const TEST_ONLY: unique symbol = Symbol.for("testbud.check.testOnly");

/**
 * `check`, marked as one that no eval's run can answer, with `why` as the
 * clause that ends the refusal. The types keep it off an eval; a JavaScript
 * eval is refused where it hands the check to `passes`, before a run is paid
 * for, and wherever the check meets an eval's run.
 */
export function testOnly<
  T,
  R,
  C extends { readonly kind: string; readonly eval: (target: T) => R },
>(check: C & { readonly eval: (target: T) => R }, why: string): C {
  const message = `check.${check.kind} cannot score an eval's run: ${why}`;
  return {
    ...check,
    [TEST_ONLY]: message,
    eval: (target: T): R => {
      if (isEvalRun(target)) throw new TypeError(message);
      return check.eval(target);
    },
  };
}

/** Refuse a check marked {@link testOnly}, by its own message. */
export function refuseTestOnly(check: {
  readonly kind: string;
  readonly [TEST_ONLY]?: string;
}): void {
  const message = check[TEST_ONLY];
  if (message !== undefined) throw new TypeError(message);
}
