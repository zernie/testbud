/**
 * Type-level constraint: an outcome that started runs holds the bill and the
 * report together, in one required `run`. So code that prints one prints both,
 * and an outcome that forgets either does not compile.
 *
 * Compiled with `tsc --noEmit` (npm run test:types); never executed.
 * `// @ts-expect-error` marks must-NOT-compile cases.
 */
import type { UsageSummary } from "../../dist/core/eval-kit/bill.js";
import type { KitOutcome, RunFacts } from "../../dist/core/eval-kit/outcome.js";
import type { EvalOutcome } from "../../dist/entries/eval.js";
import { stat } from "../../dist/entries/eval.js";

declare const bill: UsageSummary;
declare const report: { readonly n: 1 };
type Report = typeof report;

const whole: KitOutcome<Report> = { kind: "measured", run: { bill, report } };

// @ts-expect-error -- the report is required beside the bill.
const noReport: KitOutcome<Report> = { kind: "measured", run: { bill } };

const unsaid: KitOutcome<Report> = {
  kind: "incomplete",
  why: "w",
  // @ts-expect-error -- lost runs too: "no report" is said, never left out.
  run: { bill },
};

// @ts-expect-error -- a bill outside `run` is not an outcome.
const outside: KitOutcome<Report> = { kind: "measured", bill, report };

// Guards: every kind that is not decided before a run has the run's facts, so
// a new kind that carries a bill of its own fails here.
type Started = Exclude<KitOutcome<Report>, { kind: "skipped" | "refused" }>;
const factsOf = (o: Started): RunFacts<Report | undefined> => o.run;

// Guards: a caller of paid_runEval must handle a report that could not be built.
const read = (o: Extract<EvalOutcome<Report>, { kind: "incomplete" }>): 1 =>
  // @ts-expect-error -- the report of an incomplete eval may be undefined.
  o.report.n;
const sure = (o: Extract<EvalOutcome<Report>, { kind: "inconclusive" }>): 1 =>
  o.report.n;

// Guards: `show` is handed the statistic's own value type.
const worded = stat(
  { id: "t:x", show: (v: { readonly k: number }) => String(v.k) },
  () => ({ k: 1 }),
);
// @ts-expect-error -- a show returns text.
const wordless = stat({ id: "t:x", show: (v: number) => v }, () => 1);

export {
  whole,
  noReport,
  unsaid,
  outside,
  factsOf,
  read,
  sure,
  worded,
  wordless,
};
