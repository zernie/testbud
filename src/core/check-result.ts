/**
 * The outcome of one check against one result, three-valued. Declared in
 * core so a harness-agnostic runner can read "cannot tell" without the check
 * vocabulary; `testbud/check` re-exports it.
 */

/**
 * The outcome of evaluating one check against one result: it held, it did
 * not, or the run carries no evidence either way. `unknown` has no score, so
 * a reader cannot fold it into a pass or a fail by accident: every matcher
 * and `assertChecks` throw {@link CannotTellError} on it, whatever `.not`
 * says, and a measured rate leaves it out of both numerator and denominator.
 *
 * New verdicts may be added in a minor release. The `~future` arm, which no
 * value holds, stands for them: a `switch` without a `default` branch does not
 * compile. Ask whether the verdict IS `pass`, never whether it is not `fail`:
 * a verdict you do not know has not held.
 *
 * @public
 */
export type CheckResult =
  | {
      readonly verdict: "pass" | "fail";
      /** 0..1 — 1 or 0 for a boolean check; a fraction for graded ones. */
      readonly score: number;
      /** A human message: confirming on pass, actionable on failure. */
      readonly message: string;
    }
  | {
      readonly verdict: "unknown";
      readonly message: string;
      /** The harness whose run could not show the fact. */
      readonly harness: string;
      /** Why the fact is not observable in this run. */
      readonly why: string;
    }
  | {
      readonly verdict: "~future";
      readonly message: string;
      readonly "~unconstructible": never;
    };
