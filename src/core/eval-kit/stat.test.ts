/**
 * A statistic: built by `stat(meta, fn)` over the engine's Samples only, its
 * coverage counted by the engine, its value never on the handle, and `need()`
 * refusing a run with no evidence unless the share is accepted by name.
 */
import { seal } from "../future.js";
import { describe, expect, it } from "vitest";
import { billOf } from "./bill.js";
import { cannotTell } from "./cannot-tell.js";
import { callUntyped, fakeIo, paidUsage } from "./fake-run.test-support.js";
import { makeSamples, type ReduceInput, type Sample } from "./samples.js";
import { stat } from "./stat-build.js";
import { whileGating } from "./stat-store.js";
import type { Stat } from "./stat.js";

interface Case {
  readonly tier: string;
}

const info: ReduceInput = seal({
  trials: 1,
  usage: billOf([]),
  io: fakeIo(),
  cannotTell,
});

const sample = (index: number, value: number, tier = "a") =>
  seal<Sample<Case, number>>({
    case: { tier },
    index,
    trial: 0,
    value,
    usage: paidUsage(0.01),
  });

const lostRun = (index: number, tier = "a") => ({
  case: { tier },
  index,
  trial: 0,
  reason: "errored" as const,
  cause: { kind: "harness-error" as const },
  why: "the run failed",
});

const mean = stat<number, number, Case>(
  { id: "t:mean" },
  (xs) => xs.reduce((a, x) => a + x.value, 0) / xs.length,
  (c) => c.tier,
);

describe("stat()", () => {
  it("is measured over every planned run, partial over some", () => {
    const full = mean(makeSamples([sample(0, 1), sample(1, 0)], [], {}), info);
    const part = mean(makeSamples([sample(0, 1)], [lostRun(1)], {}), info);
    // Guards: a value over a subset of the runs is marked as such.
    expect([full.toJSON().state, part.toJSON().state]).toEqual([
      "measured",
      "partial",
    ]);
  });

  it("is unmeasured when no run was scored, and never calls fn", () => {
    const s = stat<number, number, Case>({ id: "t:never" }, () => {
      throw new Error("fn ran over no run");
    })(makeSamples([], [lostRun(0)], {}), info);
    // Guards: an empty list never becomes a number (a mean of nothing is not 0).
    expect(s.toJSON().state).toBe("unmeasured");
  });

  it("is unmeasured when fn cannot tell or returns NaN", () => {
    const told = stat<number, number, Case>({ id: "t:told" }, (_xs, _s, i) =>
      i.cannotTell("no field"),
    )(makeSamples([sample(0, 1)], [], {}), info);
    const nan = stat<number, number, Case>({ id: "t:nan" }, () => Number.NaN)(
      makeSamples([sample(0, 1)], [], {}),
      info,
    );
    // Guards: "cannot tell" and NaN are never a statistic's value.
    expect([told.toJSON().state, nan.toJSON().state]).toEqual([
      "unmeasured",
      "unmeasured",
    ]);
  });
});

describe("stat() refuses", () => {
  it("an array or a copy in place of the engine's Samples", () => {
    const s = makeSamples([sample(0, 1)], [lostRun(1)], {});
    // Guards: a statistic cannot be handed the scored runs without their losses.
    expect(() => callUntyped(mean, s.scored, info)).toThrow(TypeError);
    expect(() =>
      callUntyped(mean, { scored: s.scored, dropped: s.dropped }, info),
    ).toThrow(TypeError);
  });

  it("a Stat inside its value", () => {
    const inner = mean(makeSamples([sample(0, 1)], [], {}), info);
    const outer = stat<number, unknown, Case>({ id: "t:outer" }, () => ({
      inner,
    }));
    // Guards: a statistic's value is data; a Stat in it would hide the inner coverage.
    expect(() => outer(makeSamples([sample(0, 1)], [], {}), info)).toThrow(
      TypeError,
    );
  });
});

describe("stat() and meta.show", () => {
  it("is refused when it is not a function, before any run", () => {
    // Guards: a JavaScript typo is loud where it was written.
    const typo = { id: "t:x", show: "k/n" };
    expect(() => callUntyped(stat, typo, Number)).toThrow(
      /show must be a function/,
    );
  });

  it("changes neither the value nor the piece's lock key", () => {
    const fn = (): number => 1;
    const bare = stat<number, number, Case>({ id: "t:x" }, fn);
    const worded = stat<number, number, Case>(
      { id: "t:x", show: () => "one" },
      fn,
    );
    const over = makeSamples([sample(0, 1)], [], {});
    // Guards (P0): wording a statistic must not make every committed lock stale.
    expect(worded.meta).toEqual(bare.meta);
    expect(worded(over, info).toJSON()).toEqual(bare(over, info).toJSON());
  });
});

describe("stat() coverage", () => {
  it("is counted pooled and per stratum", () => {
    const s = mean(
      makeSamples(
        [sample(0, 1, "a"), sample(1, 1, "b")],
        [lostRun(2, "b")],
        {},
      ),
      info,
    );
    // Guards: the engine counts what was planned, scored and lost, per stratum too.
    expect(s.coverage).toMatchObject({
      planned: 3,
      scored: 2,
      errored: 1,
      strata: { a: { planned: 1, scored: 1 }, b: { planned: 2, scored: 1 } },
    });
  });
});

const needOf = (s: Stat<number>) => (): number => s.need();

describe("the Stat handle", () => {
  const full = mean(makeSamples([sample(0, 1), sample(1, 0)], [], {}), info);
  const part = mean(
    makeSamples([sample(0, 1, "a"), sample(1, 1, "b")], [lostRun(2, "b")], {}),
    info,
  );

  it("has no readable value", () => {
    // Guards: a reader cannot take a number off a statistic and skip its coverage.
    expect(() => Reflect.get(full, "value")).toThrow(TypeError);
    expect(() => Reflect.get(full, "kind")).toThrow(TypeError);
  });

  it("writes value only when measured, valueOverScored when partial", () => {
    // Guards: JSON readers that take `.value` get nothing over a subset of the runs.
    expect(full.toJSON()).toHaveProperty("value", 0.5);
    expect(part.toJSON()).not.toHaveProperty("value");
    expect(part.toJSON()).toHaveProperty("valueOverScored", 1);
  });

  it("need() throws on a lost run unless the share is accepted, in every stratum", () => {
    // Guards: a script reading the number accepts missing evidence by name only.
    expect(full.need()).toBe(0.5);
    expect(() => part.need()).toThrow(Error);
    expect(() => part.need({ missing: 0.34 })).toThrow(Error);
    expect(part.need({ missing: 0.5 })).toBe(1);
  });

  it("need()'s advice names a share that, passed back, is accepted", () => {
    const third = mean(
      makeSamples([sample(0, 1), sample(1, 1)], [lostRun(2)], {}),
      info,
    );
    const advice = (): string => {
      try {
        third.need();
        return "";
      } catch (e) {
        return String(e);
      }
    };
    const advised = /missing: ([\d.]+)/.exec(advice())?.[1];
    // Guards: 1 of 3 is 0.333…; advice rounded down (0.33) would itself be refused.
    expect(advised).toBe("0.34");
    expect(third.need({ missing: Number(advised) })).toBe(1);
  });

  it("need() refuses a share that is not one", () => {
    // Guards: a NaN share would switch the check off.
    expect(() => full.need({ missing: Number.NaN })).toThrow(RangeError);
  });

  it("need() is refused inside a gate", () => {
    // Guards: a gate states claims; it never takes the bare number.
    expect(() => whileGating(needOf(full))).toThrow(TypeError);
  });
});
