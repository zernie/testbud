/**
 * Tests for the built-in statistics (./statistics.ts): missing
 * evidence never becomes a number. An empty set or a wrong-typed value is
 * "cannot tell" (an unmeasured Stat whose `need()` throws), never 0.
 */
import { test } from "vitest";
import assert from "node:assert/strict";

import { runReport } from "./run-report.js";
import {
  errored,
  runs,
  times,
  untyped,
  usageOf,
} from "./recorded.test-support.js";
import { mean, median, rate, usage } from "./statistics.js";
import type { Dropped, Sample } from "./samples.js";
import type { Stat } from "./stat.js";
import { reportLines } from "./report-lines.js";

const json = (s: Stat<unknown>): Readonly<Record<string, unknown>> =>
  s.toJSON();

// ---------------------------------------------------------------- rate

test("rate: k of n with its Wilson interval", () => {
  const r = runReport(rate(), runs({}, [true, true, false, true]), []);
  const v = r.need();
  assert.deepEqual([v.rate, v.k, v.n], [0.75, 3, 4]);
  assert.ok(v.interval.lo < 0.75 && v.interval.hi > 0.75);
});

test("rate over no scored run is unmeasured, never 0", () => {
  const r = runReport(rate(), [], [errored({}, 0), errored({}, 1)]);
  assert.equal(json(r).state, "unmeasured");
  assert.throws(() => r.need(), /unmeasured/);
});

test("rate over null scores is unmeasured: a null is not a miss (B3b)", () => {
  const r = runReport(rate(), runs({}, times(10, untyped(null))), []);
  assert.equal(json(r).state, "unmeasured");
  assert.equal(r.coverage.cannotTell, 10);
  assert.throws(() => r.need(), /not a boolean/);
});

test("rate: one null in ten is one lost run, accepted by name inside the share (C-null-tolerated)", () => {
  const r = runReport(rate(), runs({}, [...times(9, true), untyped(null)]), []);
  assert.throws(() => r.need(), /no evidence for 1 of 10/);
  assert.equal(r.need({ missing: 0.1 }).rate, 1);
});

test("rate: a string or a number is not a boolean", () => {
  const r = runReport(
    rate(),
    runs<unknown, boolean>({}, untyped(["yes", 1])),
    [],
  );
  assert.equal(r.coverage.cannotTell, 2);
});

// ---------------------------------------------------------------- mean, median

test("mean and median: hand-computed over an odd and an even number of runs", () => {
  const odd = runs({}, [1, 100, 4]);
  assert.deepEqual(runReport(mean(), odd, []).need(), { mean: 35, n: 3 });
  assert.deepEqual(runReport(median(), odd, []).need(), { median: 4, n: 3 });
  const even = runs({}, [10, 2, 3, 1]);
  assert.deepEqual(runReport(mean(), even, []).need(), { mean: 4, n: 4 });
  assert.deepEqual(runReport(median(), even, []).need(), {
    median: 2.5,
    n: 4,
  });
});

// Guards: a default sort() compares as text, which puts 10 before 9
test("median orders scores as numbers, and leaves the runs in their order", () => {
  const given = runs({}, [10, 9, -1]);
  assert.equal(runReport(median(), given, []).need().median, 9);
  assert.deepEqual(
    given.map((x) => x.value),
    [10, 9, -1],
  );
});

type Recorded = [Sample<unknown, number>[], Dropped<unknown>[]];
for (const [name, reduce] of [
  [
    "mean",
    (...a: Recorded) => runReport<number, Stat<object>, unknown>(mean(), ...a),
  ],
  [
    "median",
    (...a: Recorded) =>
      runReport<number, Stat<object>, unknown>(median(), ...a),
  ],
] as const) {
  test(`${name} of one run is that run`, () => {
    assert.deepEqual(reduce(runs({}, [7]), []).need(), { [name]: 7, n: 1 });
  });

  test(`${name} over no scored run is unmeasured, never 0`, () => {
    const r = reduce([], [errored({}, 0)]);
    assert.equal(json(r).state, "unmeasured");
    assert.throws(() => r.need(), /unmeasured/);
  });

  test(`${name}: an errored run is lost, never a zero`, () => {
    const r = reduce(runs({}, times(9, 5)), [errored({}, 9)]);
    assert.throws(() => r.need(), /no evidence for 1 of 10/);
    assert.deepEqual(r.need({ missing: 0.1 }), { [name]: 5, n: 9 });
  });

  test(`${name}: a score that is not a number is a lost run, never coerced`, () => {
    const bad = [true, "3", null, Number.NaN, Number.POSITIVE_INFINITY];
    for (const x of bad) {
      const r = reduce(runs({}, untyped([1, x])), []);
      assert.throws(() => r.need(), /no evidence for 1 of 2/, String(x));
      assert.deepEqual(r.need({ missing: 0.5 }), { [name]: 1, n: 1 });
    }
  });
}

// ---------------------------------------------------------------- usage

test("usage: mean cost over the SCORED runs; errored runs never average in as zeros (V-bill-mean)", () => {
  const u = runReport(usage(), runs({}, times(9, true), { u: usageOf(0.55) }), [
    errored({}, 9),
  ]);
  assert.ok(Math.abs(u.cost.need({ missing: 0.1 }).mean - 0.55) < 1e-9);
  assert.equal(u.cost.coverage.errored, 1);
  assert.equal(u.duration.need({ missing: 0.1 }).n, 9);
});

test("usage over no scored run: both statistics unmeasured (V-bill-none)", () => {
  const u = runReport(usage(), [], [errored({}, 0)]);
  assert.equal(json(u.cost).state, "unmeasured");
  assert.equal(json(u.duration).state, "unmeasured");
});

test("usage: a run with no reported cost is a cannot-tell run of cost only, never $0 (B4)", () => {
  const u = runReport(
    usage(),
    runs({}, times(4, true), { u: usageOf(undefined, 2000) }),
    [],
  );
  assert.equal(json(u.cost).state, "unmeasured");
  assert.equal(u.cost.coverage.cannotTell, 4);
  assert.deepEqual(u.duration.need(), { mean: 2000, n: 4 });
});

// ---------------------------------------------------------------- the words

test("each built-in says its value in a few words", () => {
  const n = runs({}, [1, 2, 6]);
  const u = runReport(
    usage(),
    runs({}, [1], { u: usageOf(0.0034, 14100) }),
    [],
  );
  const said = reportLines({
    rate: runReport(rate(), runs({}, [true, true, false]), []),
    mean: runReport(mean(), n, []),
    median: runReport(median(), n, []),
    small: runReport(mean(), runs({}, [0.00012]), []),
    usage: u,
  }).join("\n");
  // Guards (#1388): the numbers a run paid for, read at a glance, with units.
  assert.match(said, /rate 2\/3/);
  assert.match(said, /mean mean 3\.00/);
  assert.match(said, /median median 2\.00/);
  assert.match(said, /cost \$0\.0034 · duration 14\.1s/);
  const tiny = runs({}, [1], { u: usageOf(0.000012, 17) });
  const [cheap = ""] = reportLines({ u: runReport(usage(), tiny, []) });
  // Guards: a small number is never shown as 0.
  assert.match(said, /small mean 0\.000120/);
  assert.match(cheap, /cost \$0\.000012 · duration 17ms/);
});
