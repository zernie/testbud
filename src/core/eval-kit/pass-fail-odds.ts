/**
 * The A/B test's p for pass/fail scores, counted rather than drawn, however
 * many arrangements there are (`./permute.ts` says what is tested).
 *
 * WHY IT IS CHEAP: with scores of 0 and 1, an arrangement of one case is told
 * by one number, how many passes landed in the baseline, and that number
 * follows the hypergeometric distribution. So a case has at most `m + 1`
 * outcomes instead of every way to split `2m` runs, and cases are independent,
 * so their outcomes add up one case at a time.
 *
 * WHY A LATTICE: a case's gap is a whole number over its runs per arm, so on
 * the common multiple of those counts every sum is a whole number, and "at
 * least as far apart" compares integers, never rounded ones.
 *
 * Pure.
 */
import * as R from "remeda";

/** One case of pass/fail scores: runs per arm, and passes in both arms and in the baseline. */
export interface PassFailCase {
  readonly runs: number;
  readonly passes: number;
  readonly baselinePasses: number;
}

/** How likely each summed gap is, on the lattice. */
type Odds = ReadonlyMap<number, number>;

/** The most additions a count may take, in all and over one case (each is held at once); past either the test draws. */
const MOST_STEPS = { all: 5_000_000, oneCase: 500_000 };

const divisor = (a: number, b: number): number =>
  b === 0 ? a : divisor(b, a % b);
const multiple = (a: number, b: number): number => (a / divisor(a, b)) * b;

/** Weights from `from` towards `to`, each the last times `ratio`; `from` weighs 1. */
const weightsAlong = (
  steps: readonly number[],
  ratio: (b: number) => number,
): readonly (readonly [number, number])[] =>
  steps.reduce<readonly (readonly [number, number])[]>(
    (got, b) => [...got, [b, (got.at(-1)?.[1] ?? 1) * ratio(b)]],
    [],
  );

/**
 * How likely each count of passes in the baseline is, when `m` of `2m` runs
 * are the baseline's. Weighed outwards from the likeliest count, so a large
 * case never overflows.
 */
function passOdds({ runs: m, passes: k }: PassFailCase): Odds {
  const low = Math.max(0, k - m);
  const high = Math.min(k, m);
  const top = Math.floor((k + 1) / 2);
  // The weight of `b` passes over the weight of `b - 1`.
  const step = (b: number): number =>
    ((k - b + 1) * (m - b + 1)) / (b * (m - k + b));
  const weights = [
    [top, 1] as const,
    ...weightsAlong(R.range(top + 1, high + 1), step),
    ...weightsAlong(R.reverse(R.range(low, top)), (b) => 1 / step(b + 1)),
  ];
  const all = R.sumBy(weights, ([, w]) => w);
  return new Map(weights.map(([b, w]) => [b, w / all]));
}

/** A case's gap times `unit`, with `baseline` of its passes in the baseline: a whole number. */
const gapOn = (unit: number, c: PassFailCase, baseline: number): number =>
  (unit / c.runs) * (c.passes - 2 * baseline);

/** Weights that landed on one sum, added up. */
const gathered = (parts: readonly (readonly [number, number])[]): Odds => {
  const bySum = R.groupBy(parts, ([sum]) => String(sum));
  return new Map(
    Object.values(bySum).map((same) => [
      same[0][0],
      R.sumBy(same, ([, p]) => p),
    ]),
  );
};

/** `odds` with one more case added to every sum. */
function plusCase(odds: Odds, c: PassFailCase, unit: number): Odds {
  const gaps = [...passOdds(c)].map(
    ([b, p]) => [gapOn(unit, c, b), p] as const,
  );
  return gathered(
    [...odds].flatMap(([sum, p]) =>
      gaps.map(([gap, q]) => [sum + gap, p * q] as const),
    ),
  );
}

/** Whether adding up `cases` could pass {@link MOST_STEPS}. */
function tooLong(cases: readonly PassFailCase[], unit: number): boolean {
  const steps = cases.map(({ runs }, i) => {
    const before = cases.slice(0, i).map((c) => c.runs + 1);
    const sums = Math.min(R.product(before), 2 * unit * i + 1);
    return sums * (runs + 1);
  });
  return (
    R.sum(steps) > MOST_STEPS.all || steps.some((n) => n > MOST_STEPS.oneCase)
  );
}

/**
 * The share of arrangements at least as far apart as the observed one, or
 * undefined when counting them would take too long.
 */
export function passFailP(cases: readonly PassFailCase[]): number | undefined {
  const unit = cases.reduce((n, c) => multiple(n, c.runs), 1);
  if (tooLong(cases, unit)) return undefined;
  if (!Number.isSafeInteger(2 * unit * cases.length)) return undefined;
  const seen = Math.abs(
    R.sumBy(cases, (c) => gapOn(unit, c, c.baselinePasses)),
  );
  const odds = cases.reduce<Odds>(
    (sofar, c) => plusCase(sofar, c, unit),
    new Map([[0, 1]]),
  );
  const far = [...odds].filter(([sum]) => Math.abs(sum) >= seen);
  // The parts are rounded, so a whole may come to a hair over 1.
  return Math.min(
    1,
    R.sumBy(far, ([, p]) => p),
  );
}
