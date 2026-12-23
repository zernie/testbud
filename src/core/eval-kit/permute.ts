/**
 * The A/B's test: were the arm labels swapped at random INSIDE each case, how
 * often would the arms differ at least this much?
 *
 * WHY THIS TEST: both arms run the same cases, and cases differ far more than
 * arms do (one always passes, one never does). Pooling the runs counts that
 * spread as noise and hides a real effect; swapping labels only inside a case
 * leaves it out. It assumes no distribution, takes pass/fail and numbers
 * alike, and works from one case up.
 *
 * WHY PAIRS: with a different number of runs per arm, a noisier arm alone
 * reads as a difference (a quarter of no-effect comparisons, simulated). A
 * case is a list of [baseline, treatment] scores, so an unbalanced one cannot
 * be written down.
 *
 * Deterministic: every arrangement is counted when there are few or when every
 * score is 0 or 1 (`./pass-fail-odds.ts`), else a fixed sequence of draws, so
 * one set of scores has one p-value. Pure.
 */
import * as R from "remeda";
import type { NonEmpty } from "../harness-evidence.js";
import { passFailP } from "./pass-fail-odds.js";

/** One case's scores, equally many per arm by construction: [baseline, treatment]. */
export type PairedCase = NonEmpty<readonly [number, number]>;

/** What the test found. */
export interface Permuted {
  /** The mean over the cases of (treatment mean − baseline mean). */
  readonly delta: number;
  /** The two-sided p-value. */
  readonly p: number;
  /** The smallest p-value this many runs could give, whatever they scored. */
  readonly least: number;
}

/** Up to this many arrangements every one is counted; above it, this many are drawn, unless the scores are pass/fail. */
const LIMIT = 10_000;
const SEED = 1;

const baselines = (c: PairedCase): readonly number[] => c.map(([b]) => b);
const treatments = (c: PairedCase): readonly number[] => c.map(([, t]) => t);

/**
 * A case with its lowest score taken off every score. The arms stay as far
 * apart, and what the scores have in common (a timestamp's offset) no longer
 * costs the sums their precision.
 */
interface Centred {
  readonly pairs: PairedCase;
  /** The sum of the centred scores. */
  readonly size: number;
  /** The rounding its sums may carry: equal sums added in another order differ by less. */
  readonly slack: number;
}

function centre(c: PairedCase): Centred {
  const all = c.flat();
  const low = Math.min(...all);
  const off = ([b, t]: readonly [number, number]): readonly [
    number,
    number,
  ] => [b - low, t - low];
  const [first, ...rest] = c;
  const pairs: PairedCase = [off(first), ...rest.map(off)];
  // One rounding per score as it came in, and one per addition of the centred scores.
  const size = R.sum(pairs.flat());
  const slack = Number.EPSILON * (R.sumBy(all, Math.abs) + all.length * size);
  return { pairs, size, slack };
}

const gapOf = ({ pairs, slack }: Centred): number => {
  const apart = R.sum(treatments(pairs)) - R.sum(baselines(pairs));
  return Math.abs(apart) <= slack ? 0 : apart / pairs.length;
};

/** How far one case's arms are apart: treatment mean − baseline mean, 0 when only rounding parts them. */
export const gap = (c: PairedCase): number => gapOf(centre(c));

/** How many ways 2m runs split into two arms of m. */
const splits = (m: number): number =>
  R.range(1, m + 1).reduce((n, i) => (n * (m + i)) / i, 1);

/** The sum of every choice of `m` of `xs`. */
function choiceSums(xs: readonly number[], m: number): readonly number[] {
  if (m === 0) return [0];
  if (xs.length < m) return [];
  const [first, ...rest] = xs;
  return [
    ...choiceSums(rest, m - 1).map((s) => s + first),
    ...choiceSums(rest, m),
  ];
}

/** One case's gap under every split of its runs. */
function everyGap(c: PairedCase): readonly number[] {
  const all = c.flat();
  const total = R.sum(all);
  return choiceSums(all, c.length).map((b) => (total - 2 * b) / c.length);
}

/** The summed gap under every arrangement of every case. */
const everyTotal = (cases: readonly PairedCase[]): readonly number[] =>
  cases
    .map(everyGap)
    .reduce<
      readonly number[]
    >((totals, gaps) => totals.flatMap((t) => gaps.map((g) => t + g)), [0]);

/** The `k`-th number, in [0, 1), of one fixed sequence (mulberry32, by position). */
function fixedNumber(k: number): number {
  const state = (SEED + Math.imul(k, 0x6d2b79f5)) | 0;
  const a = Math.imul(state ^ (state >>> 15), 1 | state);
  const b = (a + Math.imul(a ^ (a >>> 7), 61 | a)) ^ a;
  return ((b ^ (b >>> 14)) >>> 0) / 2 ** 32;
}

/** The sum of `m` of `xs`, every choice equally likely; `from` is where in the sequence it reads. */
const drawnSum = (xs: readonly number[], m: number, from: number): number =>
  xs.reduce(
    (got, x, i) =>
      fixedNumber(from + i) * (xs.length - i) < got.need
        ? { sum: got.sum + x, need: got.need - 1 }
        : got,
    { sum: 0, need: m },
  ).sum;

/** The summed gap under `LIMIT` − 1 drawn arrangements, and under the observed one. */
function drawnTotals(
  cases: readonly PairedCase[],
  seen: number,
): readonly number[] {
  const flat = cases.map((c, i) => ({
    all: c.flat(),
    m: c.length,
    before: 2 * R.sumBy(cases.slice(0, i), (x) => x.length),
  }));
  const runs = 2 * R.sumBy(cases, (c) => c.length);
  const drawn = R.times(LIMIT - 1, (draw) =>
    R.sumBy(
      flat,
      (c) =>
        (R.sum(c.all) - 2 * drawnSum(c.all, c.m, draw * runs + c.before)) / c.m,
    ),
  );
  return [seen, ...drawn];
}

/** The exact p of `cases` whose every score is 0 or 1, or undefined. */
const passFailOf = (cases: readonly PairedCase[]): number | undefined =>
  cases.every((c) => c.flat().every((x) => x === 0 || x === 1))
    ? passFailP(
        cases.map((c) => ({
          runs: c.length,
          passes: R.sum(c.flat()),
          baselinePasses: R.sum(baselines(c)),
        })),
      )
    : undefined;

/** The share of the listed (or drawn) arrangements at least as far apart as `seen`. */
function listedP(
  centred: readonly Centred[],
  seen: number,
  ways: number,
): number {
  const pairs = centred.map((c) => c.pairs);
  const totals = ways <= LIMIT ? everyTotal(pairs) : drawnTotals(pairs, seen);
  // Each case's own rounding, and one more per case for adding the cases up.
  const slack =
    R.sumBy(centred, (c) => c.slack) +
    Number.EPSILON * centred.length * R.sumBy(centred, (c) => c.size);
  const far = totals.filter((x) => Math.abs(x) >= Math.abs(seen) - slack);
  return far.length / totals.length;
}

/**
 * Test the arms of `cases` against each other.
 *
 * @param cases - each case's paired scores
 */
export function permute(cases: NonEmpty<PairedCase>): Permuted {
  const centred = R.map(cases, centre);
  const seen = R.sumBy(centred, gapOf);
  const ways = cases.reduce((n, c) => n * splits(c.length), 1);
  const counted =
    ways <= LIMIT ? undefined : passFailOf(centred.map((c) => c.pairs));
  const p = counted ?? listedP(centred, seen, ways);
  return { delta: seen / cases.length, p, least: 2 / ways };
}
