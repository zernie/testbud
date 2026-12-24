/**
 * How a run of one eval description ended, and the exit code each ending
 * gives. `./eval-run.ts` produces it; `testbud eval` and `paid_runEval` read
 * it.
 */
import type { RunEnd } from "./check-count.js";
import { futureArm } from "./core/future.js";

/**
 * The exit code of an eval that judged no claim: `incomplete`, its evidence was
 * lost (runs beyond the declared `missing` share), or `inconclusive`, the runs
 * are there and gave no answer. Apart from 1, a claim that is FALSE, so CI can
 * tell "the harness got worse" from "nothing was decided". 2 is the verb's
 * usage error, 77 a skip.
 */
export const INCOMPLETE_EXIT_CODE = 3;

/** The exit code of an eval its author skipped. */
const SKIPPED_EXIT_CODE = 77;

/**
 * How a run of one eval description ended. Every way it can end is a variant, so
 * a caller cannot read "no report" as "passed": `skipped` and `refused` carry
 * their reason, `failed` its exit code, and `measured` is a run whose
 * description declares no `assert` — it measured, and nothing could fail it
 * (testbud#422), so it is not `passed` either. Exit 0, like `passed`.
 * `incomplete` is a run whose evidence was lost: more runs were lost (a
 * judge with no verdict, a run that failed) than its `missing` share allows,
 * so no claim was judged. Its report is over the runs that are left, and
 * `undefined` when it could not be built. `inconclusive` is a run whose
 * evidence is there and gave no answer (an A/B with no signal, an `every` over
 * no case). Both exit 3, never read as a failed claim.
 * `R` is the report: what the eval's `report` built. New ways to end may be added in a minor
 * release. Its `~future` arm, which no value holds, stands for them: a
 * `switch` without a `default` branch does not compile.
 *
 * @public
 */
export type EvalOutcome<R = unknown> =
  | { readonly kind: "passed"; readonly report: R }
  | { readonly kind: "measured"; readonly report: R }
  | {
      readonly kind: "failed";
      readonly code: number;
      readonly message: string;
      readonly report: R | undefined;
    }
  | {
      readonly kind: "incomplete";
      readonly message: string;
      readonly report: R | undefined;
    }
  | {
      readonly kind: "inconclusive";
      readonly message: string;
      readonly report: R;
    }
  | { readonly kind: "skipped"; readonly reason: string }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "~future"; readonly "~unconstructible": never };

/** The exit code `testbud eval` gives each outcome. Pure. */
export function exitCodeOf(outcome: EvalOutcome): number {
  switch (outcome.kind) {
    case "passed":
    case "measured":
      return 0;
    case "failed":
      return outcome.code;
    case "incomplete":
    case "inconclusive":
      return INCOMPLETE_EXIT_CODE;
    case "skipped":
      return SKIPPED_EXIT_CODE;
    case "refused":
      return 1;
    case "~future":
      return futureArm(outcome);
  }
}

/**
 * The exit code of several outcomes together: a failure outranks an unjudged
 * claim, which outranks a pass, which outranks a skip. Pure.
 */
export function worstExitOf(outcomes: readonly EvalOutcome[]): number {
  const codes = outcomes.map(exitCodeOf);
  const failed = codes.find(
    (c) => ![0, INCOMPLETE_EXIT_CODE, SKIPPED_EXIT_CODE].includes(c),
  );
  if (failed !== undefined) return failed;
  return (
    [INCOMPLETE_EXIT_CODE, 0].find((c) => codes.includes(c)) ??
    SKIPPED_EXIT_CODE
  );
}

/** A file's end as the verb reads it: its exit code, and what its run reported when it judged no claim. */
interface FileEnd {
  readonly file: string;
  readonly code: number | null;
  readonly end?: RunEnd;
}

/** Why each kind of unjudged file judged no claim. */
const UNJUDGED = {
  incomplete:
    "runs were lost beyond the declared `missing` share, so no claim was judged",
  inconclusive:
    "the runs are there and gave no answer, so no claim was judged; each file's own line says what to change",
} as const;

/** A file that exited 3 without a readable report is counted as lost evidence. */
const unjudgedKind = (r: FileEnd): keyof typeof UNJUDGED =>
  r.end === "inconclusive" ? "inconclusive" : "incomplete";

/**
 * The lines `testbud eval` prints for the files that exited
 * {@link INCOMPLETE_EXIT_CODE}, one per reason: evidence lost, or no answer in
 * evidence that is there. None when no file did. Pure.
 */
export function unjudgedNotes(results: readonly FileEnd[]): readonly string[] {
  const unjudged = results.filter((r) => r.code === INCOMPLETE_EXIT_CODE);
  return (["incomplete", "inconclusive"] as const).flatMap((kind) => {
    const files = unjudged.filter((r) => unjudgedKind(r) === kind);
    if (files.length === 0) return [];
    const names = files.map((r) => r.file).join(", ");
    return [
      `\n✗ testbud eval: ${kind}, not a failed claim: ${names} — ${UNJUDGED[kind]}. ` +
        `(Each file exited ${String(INCOMPLETE_EXIT_CODE)}.)`,
    ];
  });
}

/**
 * How the failing files of a `testbud eval` run end the verb. `claim`: a file
 * failed for a reason other than an unjudged claim (exit 1). `unjudged`: no
 * failing file judged a claim, its evidence lost or without an answer (exit
 * 3), the code the eval's own outcome gives. `none`: nothing failed. A false
 * claim outranks an unjudged one, so 3 never hides a 1. Pure.
 */
export function failingEnd(
  results: readonly {
    readonly status: string;
    readonly code: number | null;
  }[],
): "claim" | "unjudged" | "none" {
  const failing = results.filter((r) => r.status === "fail");
  if (failing.some((r) => r.code !== INCOMPLETE_EXIT_CODE)) return "claim";
  return failing.length > 0 ? "unjudged" : "none";
}

/** An error as the text a person reads: its stack when it has one. Pure. */
export function errorText(err: unknown): string {
  return err instanceof Error ? (err.stack ?? err.message) : String(err);
}
