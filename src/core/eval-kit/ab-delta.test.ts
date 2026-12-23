/**
 * Tests for `abDelta` (./ab-delta.ts): one run per arm, an arm
 * with no scored run and no A/B signal are each "cannot tell", never a
 * verdict, and the coverage is counted per arm.
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import * as R from "remeda";

import { runReport } from "./run-report.js";
import { errored, runs, times, untyped } from "./recorded.test-support.js";
import { abDelta } from "./ab-delta.js";
import { reportLines } from "./report-lines.js";
import type { Stat } from "./stat.js";

const json = (s: Stat<unknown>): Readonly<Record<string, unknown>> =>
  s.toJSON();

type Arm = { readonly arm: "before" | "after" };
/** Both arms ran one thing, so every run belongs to one case. */
const by = { arm: (c: Arm) => c.arm, case: () => "all" };
const ab = (
  before: readonly (number | boolean)[],
  after: readonly (number | boolean)[],
) => [
  ...runs<Arm, number | boolean>({ arm: "before" }, before),
  ...runs<Arm, number | boolean>({ arm: "after" }, after, {
    from: before.length,
  }),
];
const higher = abDelta(by, {
  baseline: "before",
  treatment: "after",
  better: "higher",
});

test("abDelta: a clear boolean improvement is a measured 'better' (C-ab-signal)", () => {
  const d = runReport(
    higher,
    ab(
      [...times(3, true), ...times(27, false)],
      [...times(27, true), ...times(3, false)],
    ),
    [],
  );
  const v = d.need();
  assert.equal(v.verdict, "better");
  assert.ok(Math.abs(v.delta - 0.8) < 1e-9);
});

test("abDelta: 'lower is better' flips the verdict", () => {
  const lower = abDelta(by, {
    baseline: "before",
    treatment: "after",
    better: "lower",
  });
  const d = runReport(lower, ab([10, 11, 10, 11], [1, 2, 1, 2]), []);
  assert.equal(d.need().verdict, "better");
  assert.equal(
    runReport(higher, ab([10, 11, 10, 11], [1, 2, 1, 2]), []).need().verdict,
    "worse",
  );
});

test("abDelta: one numeric run per arm is cannot-tell, never a verdict (A9)", () => {
  const d = runReport(higher, ab([0.49], [0.5]), []);
  assert.equal(json(d).state, "unmeasured");
  assert.throws(() => d.need(), /too few to decide at alpha 0.05/);
});

test("abDelta: runs too few to decide are no signal, so cannot-tell, not a verdict (B2, B2b)", () => {
  for (const [b, t] of [
    [[true], [false]],
    [times(3, true), times(3, false)],
  ] as const) {
    const d = runReport(higher, ab(b, t), []);
    assert.equal(json(d).state, "unmeasured");
    assert.throws(() => d.need(), /no signal/);
  }
});

test("abDelta: an arm with no scored run is cannot-tell, naming the arm", () => {
  const d = runReport(higher, ab(times(5, true), []), [
    errored<Arm>({ arm: "after" }, 9),
  ]);
  assert.throws(() => d.need(), /after: no scored run in this arm/);
});

test("abDelta: null scores in one arm are counted lost in that arm, never read as 0 (B3e)", () => {
  const d = runReport(
    higher,
    ab(times(30, true), times(30, untyped(null))),
    [],
  );
  assert.equal(json(d).state, "unmeasured");
  assert.equal(d.coverage.strata?.after?.cannotTell, 30);
});

test("abDelta: the coverage is counted per arm, so a one-sided loss is not diluted", () => {
  const d = runReport(
    higher,
    ab([...times(3, false), ...times(27, false)], times(27, true)),
    [0, 1, 2].map((i) => errored<Arm>({ arm: "after" }, 100 + i)),
  );
  assert.equal(d.need({ missing: 0.1 }).verdict, "better");
  assert.throws(() => d.need({ missing: 0.05 }), /stratum "after"/);
});

test("abDelta: a third arm's runs are not this delta's plan", () => {
  const three = abDelta(
    { arm: (c: { arm: string }) => c.arm, case: () => "all" },
    {
      baseline: "a",
      treatment: "b",
      better: "higher",
    },
  );
  const d = runReport(
    three,
    [
      ...runs({ arm: "a" }, times(30, false)),
      ...runs({ arm: "b" }, times(30, true), { from: 30 }),
    ],
    [errored({ arm: "c" }, 99)],
  );
  assert.equal(json(d).state, "measured");
});

test("abDelta parses its options when built: same arm, alpha outside (0, 1), an unknown option", () => {
  assert.throws(
    () =>
      abDelta(by, {
        baseline: "before",
        treatment: "before",
        better: "higher",
      }),
    /an A\/B compares two arms/,
  );
  // Guards: B2d / J-alpha-field, alpha 1 made every difference a signal.
  for (const alpha of [0, 1, 1.5, Number.NaN])
    assert.throws(
      () =>
        abDelta(by, {
          baseline: "before",
          treatment: "after",
          better: "higher",
          alpha,
        }),
      TypeError,
    );
  // Guards: P1-ab-alpha-typo, a typo ran at the default alpha.
  assert.throws(
    () =>
      abDelta(
        by,
        untyped({
          baseline: "before",
          treatment: "after",
          better: "higher",
          aplha: 0.01,
        }),
      ),
    /\["aplha"\] is not an option/,
  );
  assert.throws(
    () =>
      abDelta(
        by,
        untyped({
          baseline: "before",
          treatment: "after",
          better: "up",
        }),
      ),
    TypeError,
  );
});

test("abDelta: alpha undefined builds and keeps the default 0.05 in its lock key", () => {
  const d = abDelta(by, {
    baseline: "before",
    treatment: "after",
    better: "higher",
    alpha: undefined,
  });
  assert.deepEqual(d.meta?.key, {
    baseline: "before",
    treatment: "after",
    better: "higher",
    alpha: 0.05,
    test: "permute-within-case",
  });
  assert.ok(Object.isFrozen(d.meta?.key));
});

test("abDelta: numeric arms no further apart than chance are cannot-tell, not a verdict", () => {
  const d = runReport(
    higher,
    ab([1, 2, 3, 4, 5], [1.5, 2.5, 3.5, 4.5, 5.5]),
    [],
  );
  // Guards: a mean that moved inside the noise never reads as "better".
  assert.equal(json(d).state, "unmeasured");
  assert.throws(() => d.need(), /no signal: p = /);
});

test("abDelta: two short arms that each repeat one value are cannot-tell, not a verdict", () => {
  // Guards: turn counts 3,3 against 4,4 read as "better" on two runs per arm.
  for (const [b, t] of [
    [
      [4, 4],
      [3, 3],
    ],
    [
      [2, 2, 2],
      [2, 2, 2],
    ],
  ] as const)
    assert.throws(() => runReport(higher, ab(b, t), []).need(), /no signal/);
});

/** A run of case `k` under an arm. */
type Ran = Arm & { readonly k: number | string };
const byCase = abDelta(
  { arm: (c: Ran) => c.arm, case: (c) => c.k },
  { baseline: "before", treatment: "after", better: "higher" },
);
/** Samples from `[case, before scores, after scores]` rows. */
const table = (
  rows: readonly (readonly [
    number | string,
    readonly (number | boolean)[],
    readonly (number | boolean)[],
  ])[],
) =>
  rows.flatMap(([k, before, after], i) => [
    ...runs<Ran, number | boolean>({ arm: "before", k }, before, {
      from: 100 * i,
    }),
    ...runs<Ran, number | boolean>({ arm: "after", k }, after, {
      from: 100 * i + 50,
    }),
  ]);

test("abDelta: a small gain in every case is a verdict, though the cases differ far more", () => {
  // Guards: pooled over the arms these runs overlap, so the gain read as noise.
  const d = runReport(
    byCase,
    table([1, 50, 100, 150, 200, 250, 300].map((x) => [x, [x], [x + 1]])),
    [],
  ).need();
  assert.equal(d.verdict, "better");
  assert.equal(d.delta, 1);
  assert.deepEqual(
    [d.cases.better, d.cases.worse, d.cases.same, d.cases.unpaired],
    [7, 0, 0, 0],
  );
});

test("abDelta: the arm means, the difference and the verdict agree when runs were lost unevenly", () => {
  // Guards: pooled means said 0.857 against 0.714 beside a delta of +0.333 and "better".
  const easy = times(6, true);
  const d = runReport(
    byCase,
    table([
      ...R.range(0, 6).map((k) => [k, easy, [true]] as const),
      ...R.range(6, 18).map(
        (k) => [k, [false], [true, true, true, true, false, false]] as const,
      ),
    ]),
    [],
  ).need();
  assert.equal(d.verdict, "better");
  assert.ok(
    Math.abs(d.treatment.mean - d.baseline.mean - d.delta) < 1e-9 &&
      d.delta > 0,
  );
});

test("abDelta: a case with no scored run in one arm is left out and counted", () => {
  const d = runReport(
    byCase,
    table([
      ["kept", times(5, 1), times(5, 2)],
      ["lost", [900, 900], []],
    ]),
    [],
  ).need();
  assert.equal(d.cases.unpaired, 1);
  assert.equal(d.baseline.mean, 1);
});

test("abDelta: a case that lost every run in both arms is counted too", () => {
  // Guards: only cases with a scored run were counted, so the loss showed as 0.
  const d = runReport(
    byCase,
    table(R.range(0, 6).map((k) => [k, [1], [2]] as const)),
    [
      errored<Ran>({ arm: "before", k: "gone" }, 900),
      errored<Ran>({ arm: "after", k: "gone" }, 901),
    ],
  ).need({ missing: 0.2 });
  assert.equal(d.cases.unpaired, 1);
  assert.equal(d.cases.better, 6);
});

test('abDelta: 1 and "1" are two cases', () => {
  const d = runReport(
    byCase,
    table([
      [1, times(5, 1), times(5, 2)],
      ["1", times(5, 1), times(5, 2)],
    ]),
    [],
  ).need();
  assert.equal(d.cases.better, 2);
});

test("abDelta: a case key that matches no run across the arms says so", () => {
  const own = abDelta(
    { arm: (c: Arm) => c.arm, case: (c) => c.arm },
    { baseline: "before", treatment: "after", better: "higher" },
  );
  assert.throws(
    () => runReport(own, ab(times(9, false), times(9, true)), []).need(),
    /no case has a scored run in both before and after/,
  );
});

test("abDelta refuses to be built without the case key, by type and in JavaScript", () => {
  const options = {
    baseline: "before",
    treatment: "after",
    better: "higher",
  } as const;
  // Guards: the arms compared as two unmatched piles. `tsc` fails if either compiles.
  // @ts-expect-error -- the arm function alone, the older call
  assert.throws(() => abDelta((c: Arm) => c.arm, options), /\{ arm, case \}/);
  assert.throws(
    // @ts-expect-error -- no case key
    () => abDelta({ arm: (c: Arm) => c.arm }, options),
    /\{ arm, case \}/,
  );
});

test("abDelta: arms that scored the same on every case are told apart from too few runs", () => {
  for (const n of [2, 30]) {
    const why = (): unknown =>
      runReport(higher, ab(times(n, true), times(n, true)), []).need();
    // Guards (#1389): "raise trials" was the advice for two arms that agree
    // everywhere, and more of the same paid runs cannot part them.
    assert.throws(why, /scored the same on every case/, String(n));
    assert.throws(why, (e) => !/raise trials/.test(String(e)), String(n));
  }
  // Guards: arms that differ on some case still get the old advice.
  const cancelled = runReport(higher, ab([true, false], [false, true]), []);
  const differ = runReport(higher, ab([true], [false]), []);
  assert.throws(() => differ.need(), /raise trials/);
  assert.equal(json(cancelled).state, "unmeasured");
});

test("abDelta says its verdict, its signed difference and its p", () => {
  const [line = ""] = reportLines({
    d: runReport(higher, ab(times(30, false), times(30, true)), []),
  });
  // Guards: a p-value is never rounded to an impossible 0.
  assert.match(line, /d better, \+1\.00 \(p < 0\.001\)/);
  assert.doesNotMatch(line, /p = 0\.000/);
});
