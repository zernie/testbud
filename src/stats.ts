/**
 * testbud — Welch's t-test between two arms' summary stats (mean, se, n): is
 * the gap between them real, or noise? No raw rows needed; it yields a
 * two-sided p-value and a significance verdict. Pure + model-free, so it is
 * unit-tested against known t-table values. The benchmarks under
 * `bench/ecosystem/` read it; the t-distribution numerics live in
 * `core/t-distribution.ts`.
 */
import { tPValueTwoSided } from "./core/t-distribution.js";

export {
  regularizedIncompleteBeta,
  tPValueTwoSided,
} from "./core/t-distribution.js";

/** The verdict on one arm-vs-baseline comparison for a single metric. */
export interface Comparison {
  /** mean(arm) − mean(baseline). */
  readonly delta: number;
  /** Combined standard error of the difference. */
  readonly seDelta: number;
  /** Welch t statistic (delta / seDelta). */
  readonly t: number;
  /** Welch–Satterthwaite degrees of freedom. */
  readonly df: number;
  /** Two-sided p-value for the difference. */
  readonly pValue: number;
  /** p < alpha — the difference is unlikely to be noise. */
  readonly significant: boolean;
}

type Summary = {
  readonly mean: number;
  readonly se: number;
  readonly n: number;
};

// Variance contribution of one arm to the Welch df denominator. Guarded by v > 0
// (se > 0 ⇒ n ≥ 2, so n − 1 ≥ 1); a deterministic arm (se = 0) contributes 0.
const dfTerm = (v: number, n: number): number =>
  v > 0 ? (v * v) / (n - 1) : 0;

/** Welch's unequal-variance t-test between two arms' summary stats. */
export function welchTTest(
  arm: Summary,
  baseline: Summary,
  alpha = 0.05,
): Comparison {
  const delta = arm.mean - baseline.mean;
  const va = arm.se ** 2;
  const vb = baseline.se ** 2;
  const seDelta = Math.sqrt(va + vb);
  if (Math.min(arm.n, baseline.n) < 2) {
    // One trial on a side has no spread to measure: nothing here is evidence.
    return { delta, seDelta, t: 0, df: 0, pValue: 1, significant: false };
  }
  if (seDelta === 0) {
    // Both arms repeated one value over n ≥ 2 trials: the difference, if any,
    // is exact.
    const significant = delta !== 0;
    return {
      delta,
      seDelta,
      t: 0,
      df: 0,
      pValue: significant ? 0 : 1,
      significant,
    };
  }
  const t = delta / seDelta;
  const df = (va + vb) ** 2 / (dfTerm(va, arm.n) + dfTerm(vb, baseline.n));
  const pValue = tPValueTwoSided(t, df);
  return { delta, seDelta, t, df, pValue, significant: pValue < alpha };
}
