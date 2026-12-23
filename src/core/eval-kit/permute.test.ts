/**
 * Tests for `permute` (./permute.ts): the p-values that can be counted by hand,
 * one p per set of scores, and how often it calls a difference where there is
 * none, on the shapes that broke other tests.
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import * as R from "remeda";

import type { NonEmpty } from "../harness-evidence.js";
import { passFailP } from "./pass-fail-odds.js";
import { permute, type PairedCase } from "./permute.js";

const near = (a: number, b: number): void => {
  assert.ok(Math.abs(a - b) < 1e-9, `${String(a)} is not ${String(b)}`);
};
/** One case: `n` runs per arm, the baseline all `b`, the treatment all `t`. */
const flat = (n: number, b: number, t: number): PairedCase => [
  [b, t],
  ...R.times(n - 1, (): readonly [number, number] => [b, t]),
];

test("the p-value is the counted share of arrangements", () => {
  // One case, 4 against 4: 2 of the 70 ways to split 8 runs are as far apart.
  near(permute([flat(4, 0, 1)]).p, 2 / 70);
  // Six cases of one pair: 2 of the 64 ways to swap the labels.
  const six: PairedCase = [[0, 1]];
  near(permute([six, six, six, six, six, six]).p, 2 / 64);
  near(permute([six, six, six, six, six]).least, 2 / 32);
  // No difference: every arrangement is as far apart.
  assert.equal(permute([flat(3, 5, 5)]).p, 1);
});

test("what the scores have in common changes nothing, and rounding is not a difference", () => {
  // Guards: a tolerance as wide as the offset read [1e12, 1e12 + 1] as "the same" (delta 0, p 1).
  const at = (low: number): PairedCase => [[low, low + 1]];
  const far = R.times(6, () => at(1e12));
  const all = permute([at(1e12), ...far]);
  near(all.delta, 1);
  near(all.p, 2 / 128);
  const mixed = permute([at(1e12), ...R.times(12, () => at(0))]);
  near(mixed.delta, 1);
  // Guards: 0.1 + 0.2 against 0.3 is one number written two ways.
  assert.equal(permute([[[0.1 + 0.2, 0.3]]]).delta, 0);
});

test("a drawn p-value agrees with the counted one", () => {
  // 1 case, 8 against 8 has 12,870 arrangements, and scores of 0 and 2 are not
  // pass/fail, so they are drawn; Fisher's exact test gives the answer.
  const c: PairedCase = [
    [0, 2],
    [0, 2],
    [0, 2],
    [0, 2],
    [0, 2],
    [0, 2],
    [2, 0],
    [2, 0],
  ];
  // Guards: a draw that prefers some arrangements. 2 × (C(8,6)·C(8,2) + C(8,7)·C(8,1) + 1) / 12870.
  assert.ok(Math.abs(permute([c]).p - (2 * (28 * 28 + 64 + 1)) / 12870) < 0.02);
});

/** One case of pass/fail scores: `b` of `n` baseline runs passed, and `t` of `n` treatment runs. */
const passed = (n: number, b: number, t: number): PairedCase => {
  const pair = (i: number): readonly [number, number] => [
    Number(i < b),
    Number(i < t),
  ];
  return [pair(0), ...R.times(n - 1, (i) => pair(i + 1))];
};

test("pass/fail is counted exactly, however many arrangements there are", () => {
  // Guards (P1): 3 of 10 against 8 of 10 was estimated from draws; Fisher's exact
  // test: 2 × (C(11,1)·C(9,9) + C(11,2)·C(9,8) + C(11,3)·C(9,7)) / C(20,10).
  near(permute([passed(10, 3, 8)]).p, (2 * (11 + 55 * 9 + 165 * 36)) / 184_756);
  // Every pass on one side: 2 of the 184,756 arrangements.
  near(permute([passed(10, 0, 10)]).p, 2 / 184_756);
  // No difference, over a case far too large to write its arrangements down.
  near(permute([passed(2_000, 900, 900)]).p, 1);
});

test("over cases of unlike sizes, the pass/fail count is the one every arrangement gives", () => {
  const cases: NonEmpty<PairedCase> = [
    passed(4, 0, 3),
    passed(3, 1, 2),
    passed(2, 0, 1),
  ];
  // 8,400 arrangements: `permute` writes every one down.
  const listed = permute(cases).p;
  const odds = passFailP([
    { runs: 4, passes: 3, baselinePasses: 0 },
    { runs: 3, passes: 3, baselinePasses: 1 },
    { runs: 2, passes: 1, baselinePasses: 0 },
  ]);
  // Guards (P0): the two ways of counting are one test, so a verdict never depends on which ran.
  near(odds ?? Number.NaN, listed);
});

test("a count that would take too long is drawn, never awaited", () => {
  // Runs per arm with no common factor: the sums fall on a lattice too fine to list.
  const sizes = [101, 103, 107, 109, 113] as const;
  const runs = sizes.map((n) => ({ runs: n, passes: n, baselinePasses: 40 }));
  // Guards: the count refuses rather than hang an eval that already paid for its runs.
  assert.equal(passFailP(runs), undefined);
});

/** A fixed stream of numbers, so the measured rates are the same on every run. */
function* stream(): Generator<number, never> {
  for (let s = 7; ; s = (s * 48271) % 2147483647) yield s / 2147483647;
}

const swapped = ([[b, t], ...rest]: PairedCase): PairedCase => [
  [t, b],
  ...rest.map(([x, y]): readonly [number, number] => [y, x]),
];

test("swapping the arms flips the difference and keeps the p-value", () => {
  const source = stream();
  const pair = (): readonly [number, number] => [
    source.next().value * 1000,
    source.next().value * 1000,
  ];
  for (const trials of [1, 2, 3])
    for (const extra of [0, 1, 2]) {
      const one = (): PairedCase => [pair(), ...R.times(trials - 1, pair)];
      const cases: NonEmpty<PairedCase> = [one(), ...R.times(extra, one)];
      const [first, ...rest] = cases;
      const [p, q] = [
        permute(cases),
        permute([swapped(first), ...rest.map(swapped)]),
      ];
      near(p.delta, -q.delta);
      near(p.p, q.p);
    }
});

test("one set of scores has one p-value, also when the arrangements are drawn", () => {
  const c = R.times(12, (k): PairedCase => [[k, k + (k % 3)]]);
  const cases: NonEmpty<PairedCase> = [flat(9, 1, 2), ...c];
  assert.equal(permute(cases).p, permute(cases).p);
});

test("with no difference between the arms, a verdict is rare", () => {
  const source = stream();
  const next = (): number => source.next().value;
  const gauss = (): number =>
    Math.sqrt(-2 * Math.log(next())) * Math.cos(2 * Math.PI * next());
  const pass = (p: number): number => Number(next() < p);
  const shapes: Readonly<Record<string, () => PairedCase[]>> = {
    "easy and hard cases, pass or fail": () =>
      R.times(8, (k) => {
        const p = k % 2 === 0 ? 0.05 : 0.75;
        return [
          [pass(p), pass(p)],
          [pass(p), pass(p)],
          [pass(p), pass(p)],
        ];
      }),
    // The shape a quarter of the verdicts were false on when the arms kept 2 and 6 runs.
    "one arm six times noisier": () =>
      R.times(8, () => {
        const at = 5 * gauss();
        const pair = (): readonly [number, number] => [
          at + 3 * gauss(),
          at + 0.5 * gauss(),
        ];
        return [pair(), pair()];
      }),
  };
  const REPEATS = 200;
  for (const [name, make] of Object.entries(shapes)) {
    const hits = R.times(REPEATS, () => {
      const c = make();
      return R.hasAtLeast(c, 1) && permute(c).p < 0.05 ? 1 : 0;
    });
    // Guards: a test that calls noise a result. 5% is the level; 10% is over three standard errors above it.
    assert.ok(R.sum(hits) / REPEATS < 0.1, `${name}: ${String(R.sum(hits))}`);
  }
});
