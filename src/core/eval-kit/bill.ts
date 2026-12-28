/**
 * The bill: what an eval SPENT, totals over every run it started, and how many
 * runs reported nothing. No mean lives here: a mean over runs that errored at
 * once read them as fast, cheap zeros. A mean is a statistic, over the scored
 * runs, with its coverage.
 *
 * Pure.
 */
import { type Unsealed } from "../future.js";
import type { RunUsage } from "../eval-driver.js";
import { totalReported } from "../reported.js";

/**
 * Totals over the runs that REPORTED each field, and the count that did not.
 *
 * @public
 */
export interface Bill {
  readonly "~unconstructible": never;
  readonly runs: number;
  /**
   * What the runs reported spending. The judge is not in it: add
   * `judgeCostUsd` for all the eval cost, as the printed cost line does.
   */
  readonly totalCostUsd: number;
  readonly costUnreportedRuns: number;
  /** The engine's own clock times every run it started, so none lacks it. */
  readonly totalDurationMs: number;
  readonly totalInputTokens: number;
  readonly totalOutputTokens: number;
  readonly tokensUnreportedRuns: number;
  /**
   * What the judge calls of `ctx.judge` reported spending, beside the runs'
   * `totalCostUsd`; absent when no scorer called one.
   */
  readonly judgeCostUsd?: number;
}

declare const billBrand: unique symbol;

/**
 * The engine's bill, branded: the report rule lets its own keys through.
 *
 * @public
 */
export type UsageSummary = Bill & { readonly [billBrand]: true };

const BILLS = new WeakSet();

/** Whether `x` is a bill the engine made. */
export const isBill = (x: unknown): boolean =>
  typeof x === "object" && x !== null && BILLS.has(x);

const brand = (b: Unsealed<Bill>): UsageSummary => {
  const frozen = Object.freeze(b);
  BILLS.add(frozen);
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the brand is minted here only, beside its registration.
  return frozen as UsageSummary;
};

/**
 * The bill of these runs' usage, and of the judge calls their scorers made:
 * each entry of `judged` is one run's judge spend.
 */
export function billOf(
  usages: readonly RunUsage[],
  judged: readonly number[] = [],
): UsageSummary {
  const cost = totalReported(
    usages.map((u) => u.costUsd),
    (v) => v,
  );
  const tokens = usages.map((u) => u.tokens);
  const input = totalReported(tokens, (t) => t.input);
  const output = totalReported(tokens, (t) => t.output);
  return brand({
    runs: usages.length,
    totalCostUsd: cost.total,
    costUnreportedRuns: cost.unreported,
    totalDurationMs: usages.reduce((a, u) => a + u.durationMs, 0),
    totalInputTokens: input.total,
    totalOutputTokens: output.total,
    tokensUnreportedRuns: input.unreported,
    ...(judged.length === 0
      ? {}
      : { judgeCostUsd: judged.reduce((a, usd) => a + usd, 0) }),
  });
}

/** A bill the eval lock recorded, as the engine's own. */
export const restoredBill = (b: Unsealed<Bill>): UsageSummary =>
  brand({ ...b });
