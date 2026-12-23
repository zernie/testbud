/**
 * How a six-concept eval ENDED, and the gate step that turns a report into a
 * verdict. Every way it can end is a variant, so no caller reads "no report"
 * as "passed"; only a TRUE claim passes.
 *
 * A variant that started runs holds what they left in ONE required field,
 * `run`: a caller prints the bill and the scores of every one of them with one
 * read, and a new variant cannot leave them out.
 *
 * Pure.
 */
import type { UsageSummary } from "./bill.js";
import { judgeGate } from "./gate.js";

/** What the runs left: what they spent and the report over them. `R` holds `undefined` where there may be none. */
export interface RunFacts<R> {
  readonly bill: UsageSummary;
  readonly report: R;
  /** Read from what the eval lock recorded: nothing ran. */
  readonly replayed?: true;
}

/** How a six-concept eval ended. Every way is a variant: no caller reads "no report" as "passed". */
export type KitOutcome<R> =
  | { readonly kind: "skipped"; readonly why: string }
  | { readonly kind: "refused"; readonly why: string }
  /** Evidence was LOST: no claim was judged. The report, when it could be built, is over what is left. */
  | {
      readonly kind: "incomplete";
      readonly why: string;
      readonly run: RunFacts<R | undefined>;
    }
  /** The runs are there, and the statistics gave no answer: no claim was judged. */
  | {
      readonly kind: "inconclusive";
      readonly why: string;
      readonly run: RunFacts<R>;
    }
  | {
      readonly kind: "failed";
      readonly why: string;
      readonly run: RunFacts<R | undefined>;
      /** The claims the gate judged: 0 when it never reached one. */
      readonly claims: number;
    }
  | { readonly kind: "measured"; readonly run: RunFacts<R> }
  | {
      readonly kind: "passed";
      readonly run: RunFacts<R>;
      /** The claims the gate judged, each TRUE. */
      readonly claims: number;
    };

/**
 * Judge `gate` over `run`'s report: measured with no gate, else passed,
 * failed, or not judged. An UNKNOWN claim had no evidence to judge, so it is
 * never failed: 1 is kept for a claim that is false, "the harness got worse".
 * It is incomplete when the evidence was lost, and inconclusive when the runs
 * are there and gave no answer (no signal, an `every` over nothing).
 */
export function gated<R>(
  gate: ((view: never) => unknown) | undefined,
  run: RunFacts<R>,
  ctx: { readonly root: object; readonly missing: number },
): Exclude<KitOutcome<R>, { readonly kind: "skipped" | "refused" }> {
  if (gate === undefined) return { kind: "measured", run };
  const v = judgeGate(gate, run.report, ctx);
  if (v.verdict === "pass") return { kind: "passed", run, claims: v.claims };
  if (v.truth !== "unknown") {
    const why = `${v.truth}: ${v.why}`;
    return { kind: "failed", why, run, claims: v.claims };
  }
  const unjudged = "no claim could be judged";
  return v.cause === "lost"
    ? {
        kind: "incomplete",
        why: `${unjudged}, its evidence is missing: ${v.why}`,
        run,
      }
    : { kind: "inconclusive", why: `${unjudged}: ${v.why}`, run };
}
