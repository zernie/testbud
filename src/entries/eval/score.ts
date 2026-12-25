// 🔴 PUBLIC ENTRY POINT `testbud/eval/score` — every export here is a promise to users. The default
// for a symbol is INTERNAL. It is exported only if (a) a NAMED external consumer uses it, or (b) it
// is a deliberate extension point listed in docs/contributing/api-stability.md. Review point: the diff of
// `api-surface/testbud-eval-score.api.md`, which `npm run api:check` fails on.
/**
 * `testbud/eval/score` — the pieces an eval scores and reduces its runs with:
 * scorers (one run → one value), statistics (every run → one `Stat` with its
 * coverage), the combinators that build one piece from others, and the two
 * tests behind a verdict (`wilson`, `welch`).
 *
 * Every piece is built from the same kit a user's own piece is, so a built-in
 * has no privilege. Missing evidence never becomes a number: a run that left
 * none is "cannot tell", counted by the engine, and a statistic over no scored
 * run is unmeasured, never 0.
 *
 * Nothing here runs a model or spends money but `paid_judged`, which grades
 * each run's reply with a model through the engine's judge; everything else
 * reads runs that already happened.
 */
export { abDelta } from "../../core/eval-kit/ab-delta.js";
// The value types a statistic returns (`AbDeltaValue`, `RateValue`, …) are
// exported from `testbud/eval`, beside `Stat`, `Scorer` and `Aggregator`: a
// name has one home, and the kit's types live there.
export type {
  AbDeltaBy,
  AbDeltaOptions,
  Score,
} from "../../core/eval-kit/ab-delta.js";
export {
  cross,
  groupBy,
  onCase,
  over,
  passes,
  summary,
  where,
} from "../../core/eval-kit/pieces.js";
export type { PassCheck, PassVerdict } from "../../core/eval-kit/pieces.js";
export {
  cost,
  experimental_skillFired,
  whichSkill,
} from "../../core/eval-kit/scorers.js";
export { paid_judged } from "../../core/eval-kit/judged.js";
export type { JudgedOptions } from "../../core/eval-kit/judged.js";
export { mean, median, rate, usage } from "../../core/eval-kit/statistics.js";
export { welch } from "../../core/eval-kit/welch.js";
export { wilsonBounds as wilson } from "../../core/eval-kit/wilson.js";
