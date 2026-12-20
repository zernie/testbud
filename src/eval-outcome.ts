/**
 * How a run of one eval description ended, and the exit code each ending
 * gives. `./eval-run.ts` produces it; `testbud eval` and `paid_runEval` read
 * it.
 */
import {
  UNANSWERED_STUB_EXIT_CODE,
  UNANSWERED_STUB_VERB_EXIT,
  type AnyReport,
} from "./eval-entry.js";
import { CannotTellError } from "./core/cannot-tell-error.js";
import { futureArm } from "./core/future.js";

/**
 * The exit code of an `incomplete` eval: its evidence is missing (runs were
 * lost beyond the declared `missing` share), so its claims were never judged.
 * Apart from 1, a claim that is not TRUE, so CI can tell "the harness got
 * worse" from "the measurement did not happen" (a judge outage, a run that
 * timed out). 2 is the verb's usage error, 77 a skip, 78 the unanswered-stub
 * sentinel.
 */
export const INCOMPLETE_EXIT_CODE = 3;

/**
 * How a run of one eval description ended. Every way it can end is a variant, so
 * a caller cannot read "no report" as "passed": `skipped` and `refused` carry
 * their reason, `failed` its exit code, and `measured` is a run whose
 * description declares no `assert` — it measured, and nothing could fail it
 * (testbud#422), so it is not `passed` either. Exit 0, like `passed`.
 * `incomplete` is a run whose evidence is missing: more runs were lost (a
 * judge with no verdict, a run that failed) than its `missing` share allows,
 * so no claim was judged. Exit 3, never read as a failed claim.
 * `R` is the report: one of the measurements' reports, or what a
 * six-concept eval's `report` built. New ways to end may be added in a minor
 * release. Its `~future` arm, which no value holds, stands for them: a
 * `switch` without a `default` branch does not compile.
 *
 * @public
 */
export type EvalOutcome<R = AnyReport> =
  | { readonly kind: "passed"; readonly report: R }
  | { readonly kind: "measured"; readonly report: R }
  | {
      readonly kind: "failed";
      readonly code: number;
      readonly message: string;
      readonly report: R | undefined;
    }
  | { readonly kind: "incomplete"; readonly message: string }
  | { readonly kind: "skipped"; readonly reason: string }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "~future"; readonly "~unconstructible": never };

/** The exit code `testbud eval` gives each outcome. Pure. */
export function exitCodeOf(outcome: EvalOutcome<unknown>): number {
  switch (outcome.kind) {
    case "passed":
    case "measured":
      return 0;
    case "failed":
      return outcome.code;
    case "incomplete":
      return INCOMPLETE_EXIT_CODE;
    case "skipped":
      return 77;
    case "refused":
      return 1;
    case "~future":
      return futureArm(outcome);
  }
}

/**
 * The exit code a CALLER of the eval sees. Equal to {@link exitCodeOf} except
 * for the unanswered-stub sentinel: the eval program exits 78 so `testbud eval`
 * can tell that failure apart, and the CLI then exits 2. The programmatic door
 * is the caller's process, so it gives the 2 directly. Pure.
 */
export function publicExitCodeOf(outcome: EvalOutcome<unknown>): number {
  const code = exitCodeOf(outcome);
  return code === UNANSWERED_STUB_EXIT_CODE ? UNANSWERED_STUB_VERB_EXIT : code;
}

/**
 * The line `testbud eval` prints for the files that exited
 * {@link INCOMPLETE_EXIT_CODE}: their evidence was lost beyond the declared
 * `missing` share, so no claim was judged. None when no file did. Pure.
 */
export function incompleteNote(
  results: readonly { readonly file: string; readonly code: number | null }[],
): readonly string[] {
  const files = results
    .filter((r) => r.code === INCOMPLETE_EXIT_CODE)
    .map((r) => r.file);
  return files.length === 0
    ? []
    : [
        `\n✗ testbud eval: incomplete, not a failed claim: ${files.join(", ")} — ` +
          "runs were lost beyond the declared `missing` share, so no claim was judged. " +
          `(Each file exited ${String(INCOMPLETE_EXIT_CODE)}.)`,
      ];
}

/**
 * How the failing files of a `testbud eval` run end the verb. `claim`: a file
 * failed for a reason other than lost evidence (exit 1). `incomplete`: every
 * failing file lost its evidence, so no claim was judged (exit 3), the code a
 * six-concept eval's own outcome gives. `none`: nothing failed. A false claim
 * outranks lost evidence, so 3 never hides a 1. Pure.
 */
export function failingEnd(
  results: readonly {
    readonly status: string;
    readonly code: number | null;
  }[],
): "claim" | "incomplete" | "none" {
  const failing = results.filter((r) => r.status === "fail");
  if (failing.some((r) => r.code !== INCOMPLETE_EXIT_CODE)) return "claim";
  return failing.length > 0 ? "incomplete" : "none";
}

/** An error as the text a person reads: its stack when it has one. Pure. */
export function errorText(err: unknown): string {
  return err instanceof Error ? (err.stack ?? err.message) : String(err);
}

/**
 * How a description's `assert` that threw ends the run: `failed`, exit 1,
 * except a `CannotTellError` (a claim with no evidence: `assertRates` over
 * lost runs, a check that could not tell), which is `incomplete`, exit 3, as
 * no claim was judged. Pure.
 */
export function thrownOutcome<R>(
  err: unknown,
  label: string,
  report: R,
): Extract<EvalOutcome<R>, { readonly kind: "failed" | "incomplete" }> {
  return err instanceof CannotTellError
    ? {
        kind: "incomplete",
        message: `✗ ${label}: incomplete, no claim judged — ${err.message}`,
      }
    : {
        kind: "failed",
        code: 1,
        message: `✗ ${label}: assert failed — ${errorText(err)}`,
        report,
      };
}
