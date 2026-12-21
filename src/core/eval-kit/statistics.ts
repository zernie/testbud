/**
 * Built-in STATISTICS, written only with the kit (`stat`, `aggregator`), so a
 * user's statistic has exactly what a built-in has.
 *
 * Missing evidence never becomes a number here:
 * - every built-in checks the TYPE of each value through the engine's `map`,
 *   so a `null` (a JavaScript scorer, a judge that failed soft) or a string is
 *   a cannot-tell run the engine counts, never 0 and never a miss;
 * - a statistic over no scored run is unmeasured (`stat()` never calls its
 *   function on an empty sample);
 * - `abDelta` (`./ab-delta.ts`) gives a verdict only when the test found
 *   a signal.
 *
 * Pure.
 */
import { seal } from "../future.js";
import type { Interval } from "../evidence.js";
import type { CannotTell, Scored } from "./cannot-tell.js";
import { aggregator, type Aggregator } from "./def.js";
import { sameMeta } from "./pieces.js";
import { isSamples, type ReduceInput, type Sample } from "./samples.js";
import { stat, type NonEmpty } from "./stat-build.js";
import type { Stat } from "./stat.js";
import { wilsonBounds } from "./wilson.js";
import { reportedOr } from "../reported.js";

const shown = (x: unknown): string =>
  typeof x === "string" ? JSON.stringify(x) : String(x);

/** A score as a number: a boolean counts 1 for true, 0 for false. */
export const num = (v: number | boolean): number =>
  typeof v === "boolean" ? Number(v) : v;

/** A value of the type a statistic reads, or a cannot-tell naming what came instead. */
export const only =
  <V>(what: string, ok: (v: unknown) => v is V, info: ReduceInput) =>
  (v: unknown): Scored<V> =>
    ok(v)
      ? v
      : info.cannotTell(
          `the score is ${shown(v)}, not ${what}: a value of the wrong type is not evidence`,
        );
const isBool = (v: unknown): v is boolean => typeof v === "boolean";
export const isNumOrBool = (v: unknown): v is number | boolean =>
  typeof v === "number" || typeof v === "boolean";

/** A statistic over values of one type: the type check runs first, as an engine projection. */
export const typed = <V, R, C>(
  ok: (v: unknown) => v is V,
  what: string,
  inner: Aggregator<V, R, C>,
): Aggregator<V, R, C> =>
  aggregator<V, R, C>(sameMeta(inner.meta), (s, info) =>
    // anything but the engine's own collection goes to `inner` untouched, so stat() refuses it by name
    inner(isSamples(s) ? s.map(only(what, ok, info)) : s, info),
  );

// ---------------------------------------------------------------- rate

/**
 * A fraction with its Wilson interval.
 *
 * @public
 */
export interface RateValue {
  readonly "~unconstructible": never;
  readonly rate: number;
  readonly k: number;
  readonly n: number;
  readonly interval: Interval;
}
/**
 * The share of boolean scores that are true, with its Wilson interval; over no scored run it is unmeasured.
 *
 * @public
 */
export const rate = <C = unknown>(): Aggregator<boolean, Stat<RateValue>, C> =>
  typed<boolean, Stat<RateValue>, C>(
    isBool,
    "a boolean",
    stat<boolean, RateValue, C>({ id: "testbud:rate" }, (s) => {
      const k = s.filter((x) => x.value).length;
      return seal<RateValue>({
        rate: k / s.length,
        k,
        n: s.length,
        interval: wilsonBounds(k, s.length),
      });
    }),
  );

// ---------------------------------------------------------------- summary of one arm

/**
 * Mean, spread and counts of one set of numeric or boolean scores. `std` and
 * `se` are ABSENT over one run (a spread needs two values), never 0;
 * `successes` exists only when every score is boolean. Fields may be added in
 * a minor release.
 *
 * @public
 */
export interface MetricValue {
  readonly "~unconstructible": never;
  readonly mean: number;
  readonly std?: number;
  readonly se?: number;
  readonly n: number;
  readonly successes?: number;
  readonly passK: number;
}
/** The metric of a non-empty set of scores. */
export const metric = <C, V extends number | boolean>(
  s: NonEmpty<Sample<C, V>>,
): MetricValue => {
  const xs = s.map((x) => num(x.value));
  const n = xs.length;
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const std = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
  const binary = s.every((x) => typeof x.value === "boolean");
  return seal<MetricValue>({
    mean,
    ...(n > 1 ? { std, se: std / Math.sqrt(n) } : {}),
    n,
    passK: xs.every((x) => x > 0) ? 1 : 0,
    ...(binary ? { successes: xs.filter((x) => x === 1).length } : {}),
  });
};

// ---------------------------------------------------------------- usage

/**
 * A mean over the runs that reported the quantity.
 *
 * @public
 */
export interface MeanValue {
  readonly "~unconstructible": never;
  readonly mean: number;
  readonly n: number;
}
/**
 * The run means as STATISTICS over the scored runs, one per quantity: a run
 * whose harness reported no cost is a cannot-tell run of `cost` only.
 *
 * @public
 */
export interface UsageValue {
  readonly "~unconstructible": never;
  readonly cost: Stat<MeanValue>;
  readonly duration: Stat<MeanValue>;
}
const meanOf = <C>(id: string) =>
  stat<number, MeanValue, C>({ id }, (s) =>
    seal<MeanValue>({
      mean: s.reduce((a, x) => a + x.value, 0) / s.length,
      n: s.length,
    }),
  );
/**
 * Mean cost and mean duration over the scored runs; totals over every run are the engine's bill.
 *
 * @public
 */
export const usage = <C = unknown>(): Aggregator<unknown, UsageValue, C> =>
  aggregator<unknown, UsageValue, C>({ id: "testbud:usage" }, (s, info) =>
    seal<UsageValue>({
      cost: meanOf<C>("testbud:usage.cost")(
        s.map((_v, x) =>
          reportedOr<number | CannotTell>(x.usage.costUsd, (r) =>
            info.cannotTell(r.why),
          ),
        ),
        info,
      ),
      duration: meanOf<C>("testbud:usage.duration")(
        s.map((_v, x) => x.usage.durationMs),
        info,
      ),
    }),
  );
