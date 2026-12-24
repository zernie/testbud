/**
 * `abDelta`: where a treatment arm stands against a baseline arm on one
 * metric, written only with the kit, like every built-in statistic.
 *
 * It compares the arms CASE BY CASE (`./permute.ts`), so it cannot be built
 * without saying which case a run belongs to. The difference it shows, the two
 * arm means and the verdict all come from the same paired runs.
 *
 * It gives a verdict only when the test found a signal: too few runs to decide,
 * or a difference chance explains, is "cannot tell", never "better", "worse"
 * or a third label a gate could negate into a pass. Its coverage is counted
 * PER ARM, so a loss in one arm cannot hide in the pooled count.
 *
 * Pure.
 */
import { seal } from "../future.js";
import * as Schema from "effect/Schema";
import * as R from "remeda";
import type { Scored } from "./cannot-tell.js";
import { aggregator, type Aggregator } from "./def.js";
import { parsedMeta } from "./piece.js";
import type { Dropped, ReduceInput, Sample, Samples } from "./samples.js";
import { stat } from "./stat-build.js";
import type { Stat } from "./stat.js";
import { gap, permute, type PairedCase, type Permuted } from "./permute.js";
import { isNumOrBool, num, only, type MeanValue } from "./statistics.js";
import { pText, signed } from "./value-text.js";

/**
 * Which way is an improvement. Required: a cost that falls is "better" only because the eval says so.
 *
 * @public
 */
export type Better = "higher" | "lower";
/**
 * How many cases the treatment did better on, worse on, and the same on, by
 * the case's own means. `unpaired` cases lost every run of an arm (or of
 * both), so nothing was compared on them. Fields may be added in a minor release.
 *
 * @public
 */
export interface AbCases {
  readonly "~unconstructible": never;
  readonly better: number;
  readonly worse: number;
  readonly same: number;
  readonly unpaired: number;
}
/**
 * What an A/B found, when it found a signal. New verdicts may be added in a
 * minor release; "no signal" is a cannot-tell, never one of them. The
 * `~future` arm, which no value holds, stands for them: a `switch` without a
 * `default` branch does not compile.
 *
 * @public
 */
export type AbVerdict =
  | "better"
  | "worse"
  | ("~future" & { readonly "~unconstructible": never });

/**
 * Where `treatment` stands against `baseline` ON THE CASES THAT RAN, when the
 * test found a signal. Both means and `delta` are averages over the compared
 * cases, each case counting once; `cases` says how many moved each way, since
 * better on these cases is not better on every case like them. Fields may be
 * added in a minor release, and so may verdicts ({@link AbVerdict}).
 *
 * @public
 */
export interface AbDeltaValue {
  readonly "~unconstructible": never;
  readonly baseline: MeanValue;
  readonly treatment: MeanValue;
  readonly delta: number;
  /** The test's two-sided p-value, below the level. */
  readonly p: number;
  readonly cases: AbCases;
  readonly better: Better;
  readonly verdict: AbVerdict;
}

/**
 * How a run is matched to the one it is compared with: its arm, and the case
 * both arms ran. Two runs are compared only when their `case` is the same.
 *
 * @public
 */
export interface AbDeltaBy<C, A extends string> {
  /** The arm a case ran under. */
  readonly arm: (c: C) => A;
  /**
   * What both arms ran: one name or number per case, the same in both arms.
   * Over `cross` or `abTest` cases it is `(c) => c.caseIndex`; when the arms
   * ran one thing only, a constant.
   */
  readonly case: (c: C) => string | number;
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
const AbDeltaOptionsKey = Schema.toStandardSchemaV1(AbOptions);
/**
 * The test's name, part of the lock key of every piece that holds an A/B
 * verdict: a lock recorded under another test is stale, never replayed as if
 * this one had judged it. Change it whenever the same runs could get another
 * verdict.
 */
export const AB_TEST = "permute-within-case";
const AbDeltaKey = Schema.toStandardSchemaV1(
  Schema.Struct({ ...AbOptions.fields, test: Schema.Literal(AB_TEST) }),
);

/** The parsed options, with the functions that match a run. */
type Plan<C> = {
  readonly baseline: string;
  readonly treatment: string;
  readonly better: Better;
  readonly alpha: number;
  readonly by: AbDeltaBy<C, string>;
};
/**
 * What one run scores for {@link abDelta}: a number (a duration, a count) or a
 * pass/fail, which counts as 1 or 0.
 *
 * @public
 */
export type Score = number | boolean;
type Runs<C> = readonly Sample<C, Score>[];
type Planned<C> = readonly (Sample<C, Score> | Dropped<C>)[];

const scoresOf = <C>(runs: Runs<C>): readonly number[] =>
  R.sortBy(runs, (x) => x.trial).map((x) => num(x.value));

/**
 * Each PLANNED case's scored runs, matched one to one: a run past the other
 * arm's count has nothing to stand against, and a case that lost every run is
 * an empty list, never a missing one.
 */
function pairCases<C>(
  o: Plan<C>,
  s: Samples<C, Score>,
): readonly (readonly (readonly [number, number])[])[] {
  const ordered = R.sortBy([...s.scored, ...s.dropped], (x) => x.index);
  // The key as JSON, so the case 1 and the case "1" stay two cases.
  const groups = R.groupBy(ordered, (x) => JSON.stringify(o.by.case(x.case)));
  const of = (g: Planned<C>, arm: string): readonly number[] =>
    scoresOf(
      g.filter((x) => "value" in x).filter((x) => o.by.arm(x.case) === arm),
    );
  return Object.values(groups).map((g) =>
    R.zip(of(g, o.baseline), of(g, o.treatment)),
  );
}

/** Why the runs carry no verdict, or undefined when they do. */
function noVerdict<C>(
  o: Plan<C>,
  cases: readonly PairedCase[],
  t: Permuted,
): string | undefined {
  const runs = R.sumBy(cases, (c) => c.length);
  const over = `${String(runs)} run(s) per arm over ${String(cases.length)} case(s)`;
  if (cases.every((c) => gap(c) === 0))
    return `no signal: both arms scored the same on every case (${over}), so more trials are unlikely to part them; try a case the baseline gets wrong and the treatment should get right`;
  if (t.least >= o.alpha)
    return `no signal: ${over} are too few to decide at alpha ${String(o.alpha)}, whatever they score (the smallest possible p is ${t.least.toFixed(3)}), so raise trials or add cases`;
  if (t.p >= o.alpha)
    return `no signal: p = ${t.p.toFixed(3)} is not below alpha ${String(o.alpha)} (${over}); a difference the test cannot tell from noise is not a verdict, so raise trials or add cases`;
  return undefined;
}

/** One arm's mean, each case counting once. */
const armMean = (cases: readonly PairedCase[], side: 0 | 1): MeanValue =>
  seal<MeanValue>({
    mean:
      R.sumBy(cases, (c) => R.sumBy([...c], (x) => x[side]) / c.length) /
      cases.length,
    n: R.sumBy(cases, (c) => c.length),
  });

function valueOf<C>(
  o: Plan<C>,
  cases: readonly PairedCase[],
  { t, unpaired }: { readonly t: Permuted; readonly unpaired: number },
): AbDeltaValue {
  const sign = o.better === "higher" ? 1 : -1;
  const moved = R.countBy(cases, (c) => Math.sign(gap(c) * sign));
  return seal<AbDeltaValue>({
    baseline: armMean(cases, 0),
    treatment: armMean(cases, 1),
    delta: t.delta,
    p: t.p,
    cases: seal<AbCases>({
      better: moved[1] ?? 0,
      worse: moved[-1] ?? 0,
      same: moved[0] ?? 0,
      unpaired,
    }),
    better: o.better,
    verdict: t.delta * sign > 0 ? "better" : "worse",
  });
}

/** The arm with no scored run, if one has none. */
const emptyArm = <C>(o: Plan<C>, s: Runs<C>): string | undefined =>
  [o.baseline, o.treatment].find((a) => !s.some((x) => o.by.arm(x.case) === a));

function compare<C>(
  o: Plan<C>,
  s: Samples<C, Score>,
  info: ReduceInput,
): Scored<AbDeltaValue> {
  const empty = emptyArm(o, s.scored);
  if (empty !== undefined)
    return info.cannotTell(`${empty}: no scored run in this arm`);
  const all = pairCases(o, s);
  const cases = all.filter((c) => R.hasAtLeast(c, 1));
  if (!R.hasAtLeast(cases, 1))
    return info.cannotTell(
      `no case has a scored run in both ${o.baseline} and ${o.treatment}: \`case\` must name what both arms ran, the same in each`,
    );
  const test = permute(cases);
  const why = noVerdict(o, cases, test);
  return why === undefined
    ? valueOf(o, cases, { t: test, unpaired: all.length - cases.length })
    : info.cannotTell(why);
}

/** A JavaScript caller can pass anything, and the older first argument was the arm function alone. */
function refuseUnmatched(by: unknown): void {
  const has = (k: string): boolean =>
    typeof by === "object" &&
    by !== null &&
    typeof Object.entries(by).find(([n]) => n === k)?.[1] === "function";
  if (has("arm") && has("case")) return;
  throw new TypeError(
    `${ID}: the first argument is { arm, case }, two functions of a case: an A/B compares the runs of one case, so it needs to know which case a run belongs to`,
  );
}

/** The options parsed: refused with the piece's id first, then decoded to their type. */
function planOf<C>(
  by: AbDeltaBy<C, string>,
  key: Readonly<Record<string, string | number>>,
): Plan<C> {
  parsedMeta({ id: ID, key, schema: AbDeltaOptionsKey });
  const o = Schema.decodeUnknownSync(AbOptions)(key);
  // abDelta puts the default into the key; a direct caller may still omit it.
  return { ...o, alpha: o.alpha ?? DEFAULT_ALPHA, by };
}

/**
 * Where `treatment` stands against `baseline` on one metric. Its options are
 * parsed when it is built (an arm against itself, an alpha outside (0, 1), an
 * option it does not know: a `TypeError`). The coverage is counted PER ARM.
 *
 * The arms are compared case by case, for pass/fail and numbers alike: were
 * the arm labels swapped at random inside each case, how often would the arms
 * differ this much? Below `alpha` is a verdict; anything else, and too few
 * runs to decide, is "cannot tell". Each case uses equally many runs of each
 * arm, the earliest trials first. The verdict is about the cases that ran.
 *
 * @param by - the case's arm, and what both arms ran
 * @param by.arm - the case's arm label
 * @param by.case - what both arms ran, the same name or number in each arm
 * @param given - the two arms, which way is better, and the test's level
 * @param given.baseline - the arm compared against
 * @param given.treatment - the arm under test
 * @param given.better - which way is an improvement
 * @param given.alpha - the test's level, 0 < alpha < 1 (default 0.05)
 *
 * @public
 */
export function abDelta<C, const A extends string>(
  by: AbDeltaBy<C, A>,
  given: AbDeltaOptions<NoInfer<A>>,
): Aggregator<Score, Stat<AbDeltaValue>, C> {
  refuseUnmatched(by);
  // `alpha: undefined` type-checks (exactOptionalPropertyTypes is off), so it means "not given";
  // the default goes into the key, so the lock records the level the test ran at.
  const { alpha, ...rest } = given;
  const key = { ...rest, alpha: alpha ?? DEFAULT_ALPHA };
  const o = planOf(by, key);
  const meta = { id: ID, key: { ...key, test: AB_TEST }, schema: AbDeltaKey };
  const show = (v: AbDeltaValue): string =>
    `${v.verdict}, ${signed(v.delta)} (${pText(v.p)})`;
  const delta = stat<Score, AbDeltaValue, C>(
    { ...meta, show },
    (_scored, s, info) => compare(o, s, info),
    by.arm,
  );
  // Only the two compared arms are its plan: a third arm's lost runs are not this delta's missing evidence.
  return aggregator<Score, Stat<AbDeltaValue>, C>(meta, (s, info) =>
    delta(
      s
        .where((c) => [o.baseline, o.treatment].includes(by.arm(c)))
        .map(only("a number or a boolean", isNumOrBool, info)),
      info,
    ),
  );
}
