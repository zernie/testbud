/**
 * `abDelta`: where a treatment arm stands against a baseline arm on one
 * metric, written only with the kit, like every built-in statistic.
 *
 * It gives a verdict only when the test found a signal: one run per arm (no
 * variance) or overlapping intervals is "cannot tell", never "better",
 * "worse" or a third label a gate could negate into a pass. Its coverage is
 * counted PER ARM, so a loss in one arm cannot hide in the pooled count.
 *
 * Pure.
 */
import { seal } from "../future.js";
import * as Schema from "effect/Schema";
import { hasAtLeast } from "remeda";
import type { Interval } from "../evidence.js";
import type { Scored } from "./cannot-tell.js";
import { aggregator, type Aggregator } from "./def.js";
import { parsedMeta } from "./piece.js";
import type { ReduceInput, Sample } from "./samples.js";
import { stat, type NonEmpty } from "./stat-build.js";
import type { Stat } from "./stat.js";
import { isNumOrBool, metric, num, only } from "./statistics.js";
import type { MetricValue } from "./statistics.js";
import { welch } from "./welch.js";
import { wilsonBounds } from "./wilson.js";

/**
 * Which way is an improvement. Required: a cost that falls is "better" only because the eval says so.
 *
 * @public
 */
export type Better = "higher" | "lower";
/**
 * Where `treatment` stands against `baseline`, when the test found a signal.
 * Fields may be added in a minor release; `verdict` stays `better` or `worse`,
 * since "no signal" is a cannot-tell, never a third verdict.
 *
 * @public
 */
export interface AbDeltaValue {
  readonly "~unconstructible": never;
  readonly baseline: MetricValue;
  readonly treatment: MetricValue;
  readonly delta: number;
  readonly better: Better;
  readonly verdict: "better" | "worse";
}

/**
 * The two arms an A/B compares, which way is better, and the test's level.
 *
 * @public
 */
export interface AbDeltaOptions<A extends string> {
  /** The arm compared against. */
  readonly baseline: A;
  /** The arm under test. */
  readonly treatment: A;
  /** Which way is an improvement. */
  readonly better: Better;
  /** The test's level, 0 < alpha < 1 (default 0.05). */
  readonly alpha?: number;
}

const ID = "testbud:abDelta";
const DEFAULT_ALPHA = 0.05;

const twoArms = Schema.makeFilter(
  (o: { readonly baseline: string; readonly treatment: string }) =>
    o.baseline === o.treatment
      ? `baseline and treatment are both "${o.baseline}": an A/B compares two arms`
      : undefined,
);
const Alpha = Schema.Finite.check(
  Schema.isGreaterThan(0),
  Schema.isLessThan(1),
);
const AbOptions = Schema.Struct({
  baseline: Schema.String,
  treatment: Schema.String,
  better: Schema.Literals(["higher", "lower"]),
  alpha: Schema.optionalKey(Alpha),
}).check(twoArms);
const AbDeltaKey = Schema.toStandardSchemaV1(AbOptions);

/** The parsed options, with the function that names a case's arm. */
type Plan<C> = {
  readonly baseline: string;
  readonly treatment: string;
  readonly better: Better;
  readonly alpha: number;
  readonly arm: (c: C) => string;
};
/**
 * What one run scores for {@link abDelta}: a number (a duration, a count) or a
 * pass/fail, which counts as 1 or 0.
 *
 * @public
 */
export type Score = number | boolean;
type Arms<C> = {
  readonly b: readonly Sample<C, Score>[];
  readonly t: readonly Sample<C, Score>[];
  readonly bm: MetricValue;
  readonly tm: MetricValue;
};

const disjoint = (x: Interval, y: Interval): boolean =>
  x.lo > y.hi || y.lo > x.hi;

const ratio = (arm: string, m: MetricValue): string =>
  `${arm} ${String(m.successes)}/${String(m.n)}`;

/** Whether the arms differ beyond noise, and if not, why. */
function signal<C>(
  o: Plan<C>,
  { b, t, bm, tm }: Arms<C>,
): { readonly signal: boolean; readonly how: string } {
  if (bm.successes !== undefined && tm.successes !== undefined)
    return {
      signal: disjoint(
        wilsonBounds(tm.successes, tm.n, o.alpha),
        wilsonBounds(bm.successes, bm.n, o.alpha),
      ),
      how: `the Wilson intervals at alpha ${String(o.alpha)} overlap (${ratio(o.baseline, bm)}, ${ratio(o.treatment, tm)})`,
    };
  const p = welch(
    t.map((x) => num(x.value)),
    b.map((x) => num(x.value)),
  ).pValue;
  return {
    signal: p < o.alpha,
    how: `Welch p = ${p.toFixed(3)} is not below alpha ${String(o.alpha)} (n ${String(b.length)} and ${String(t.length)})`,
  };
}

/** Why Welch cannot run on a numeric metric, or undefined: too few runs, or no variance. */
function tooThin<C>(o: Plan<C>, arms: Arms<C>): string | undefined {
  const binary =
    arms.bm.successes !== undefined && arms.tm.successes !== undefined;
  return binary ? undefined : (fewRuns(o, arms) ?? flat(o, arms));
}

/** A numeric arm with fewer than 2 runs has no variance. */
function fewRuns<C>(o: Plan<C>, arms: Arms<C>): string | undefined {
  const fewest = Math.min(arms.b.length, arms.t.length);
  if (fewest >= 2) return undefined;
  const thin = arms.b.length < 2 ? o.baseline : o.treatment;
  return `${thin}: Welch needs at least 2 scored runs per arm for a variance, got ${String(fewest)}`;
}

const oneValue = <C>(x: readonly Sample<C, Score>[]): boolean =>
  new Set(x.map((v) => num(v.value))).size === 1;

/** Both arms repeat one value each (3,3 against 4,4): no noise to test a difference against. */
function flat<C>(o: Plan<C>, arms: Arms<C>): string | undefined {
  if (!oneValue(arms.b) || !oneValue(arms.t)) return undefined;
  return `no signal: zero variance, ${o.baseline} and ${o.treatment} each repeat one value (n ${String(arms.b.length)} and ${String(arms.t.length)}), so the test has no noise to measure a difference against; raise trials`;
}

function verdictOf<C>(
  o: Plan<C>,
  arms: Arms<C>,
  info: ReduceInput,
): Scored<AbDeltaValue> {
  const test = signal(o, arms);
  if (!test.signal)
    return info.cannotTell(
      `no signal: ${test.how}; a difference the test cannot tell from noise is not a verdict, so raise trials`,
    );
  const delta = arms.tm.mean - arms.bm.mean;
  const improved = o.better === "higher" ? delta > 0 : delta < 0;
  return seal<AbDeltaValue>({
    baseline: arms.bm,
    treatment: arms.tm,
    delta,
    better: o.better,
    verdict: improved ? "better" : "worse",
  });
}

function compare<C>(
  o: Plan<C>,
  s: NonEmpty<Sample<C, Score>>,
  info: ReduceInput,
): Scored<AbDeltaValue> {
  const b = s.filter((x) => o.arm(x.case) === o.baseline);
  const t = s.filter((x) => o.arm(x.case) === o.treatment);
  if (!hasAtLeast(b, 1) || !hasAtLeast(t, 1))
    return info.cannotTell(
      `${hasAtLeast(b, 1) ? o.treatment : o.baseline}: no scored run in this arm`,
    );
  const arms = { b, t, bm: metric(b), tm: metric(t) };
  const thin = tooThin(o, arms);
  return thin === undefined ? verdictOf(o, arms, info) : info.cannotTell(thin);
}

/** The options parsed: refused with the piece's id first, then decoded to their type. */
function planOf<C>(
  arm: (c: C) => string,
  key: Readonly<Record<string, string | number>>,
): Plan<C> {
  parsedMeta({ id: ID, key, schema: AbDeltaKey });
  const o = Schema.decodeUnknownSync(AbOptions)(key);
  // abDelta puts the default into the key; a direct caller may still omit it.
  return { ...o, alpha: o.alpha ?? DEFAULT_ALPHA, arm };
}

/**
 * Where `treatment` stands against `baseline` on one metric. Its options are
 * parsed when it is built (an arm against itself, an alpha outside (0, 1), an
 * option it does not know: a `TypeError`). The coverage is counted PER ARM.
 * The test follows the score's type: Wilson-disjoint at `alpha` for booleans,
 * Welch p < alpha otherwise (at least 2 runs per arm, and some variance: two
 * arms that each repeat one value are "cannot tell"). No signal is "cannot
 * tell", never a verdict.
 *
 * @param arm - the case's arm label
 * @param given - the two arms, which way is better, and the test's level
 * @param given.baseline - the arm compared against
 * @param given.treatment - the arm under test
 * @param given.better - which way is an improvement
 * @param given.alpha - the test's level, 0 < alpha < 1 (default 0.05)
 *
 * @public
 */
export function abDelta<C, const A extends string>(
  arm: (c: C) => A,
  given: AbDeltaOptions<NoInfer<A>>,
): Aggregator<Score, Stat<AbDeltaValue>, C> {
  // `alpha: undefined` type-checks (exactOptionalPropertyTypes is off), so it means "not given";
  // the default goes into the key, so the lock records the level the test ran at.
  const { alpha, ...rest } = given;
  const key = { ...rest, alpha: alpha ?? DEFAULT_ALPHA };
  const o = planOf(arm, key);
  const meta = { id: ID, key, schema: AbDeltaKey };
  const delta = stat<Score, AbDeltaValue, C>(
    meta,
    (s, _from, info) => compare(o, s, info),
    arm,
  );
  // Only the two compared arms are its plan: a third arm's lost runs are not this delta's missing evidence.
  return aggregator<Score, Stat<AbDeltaValue>, C>(meta, (s, info) =>
    delta(
      s
        .where((c) => arm(c) === o.baseline || arm(c) === o.treatment)
        .map(only("a number or a boolean", isNumOrBool, info)),
      info,
    ),
  );
}
