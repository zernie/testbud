/**
 * The engine's Samples: scored and dropped runs travel together through every
 * narrowing, a score that is not evidence is an errored run, the values are
 * frozen, and nothing but the engine builds one.
 */
import { seal } from "../future.js";
import { describe, expect, it } from "vitest";
import { cannotTell } from "./cannot-tell.js";
import { paidUsage } from "./fake-run.test-support.js";
import { isSamples, makeSamples, rootOf, type Sample } from "./samples.js";

interface Case {
  readonly tier: string;
}

const sample = <V>(index: number, value: V, tier = "a"): Sample<Case, V> =>
  seal({
    case: { tier },
    index,
    trial: 0,
    value,
    usage: paidUsage(0.01),
  });

describe("makeSamples", () => {
  it("turns a score that is not evidence into an errored run", () => {
    const s = makeSamples(
      [
        sample<unknown>(0, 1),
        sample<unknown>(1, Number.NaN),
        sample<unknown>(2, { inner: [Number.POSITIVE_INFINITY] }),
        sample<unknown>(3, undefined),
      ],
      [],
      undefined,
    );
    // Guards: NaN, ±Infinity and undefined never reach a statistic as a value.
    expect(s.scored.map((x) => x.index)).toEqual([0]);
    expect(s.dropped.map((x) => [x.index, x.reason])).toEqual([
      [1, "errored"],
      [2, "errored"],
      [3, "errored"],
    ]);
  });

  it("freezes every value all the way down", () => {
    const s = makeSamples([sample(0, { list: [{ n: 1 }] })], [], undefined);
    const value = s.scored.at(0)?.value;
    // Guards: an aggregator cannot rewrite a score after the scorer gave it.
    expect(Object.isFrozen(value?.list.at(0))).toBe(true);
  });

  it("is built by the engine only", () => {
    // Guards: a hand-made Samples cannot carry a coverage the engine did not count.
    expect(() => {
      const handle: unknown = Object.getPrototypeOf(
        makeSamples([], [], undefined),
      );
      const ctor: unknown =
        typeof handle === "object" && handle !== null
          ? Reflect.get(handle, "constructor")
          : undefined;
      if (typeof ctor !== "function") throw new Error("no constructor");
      Reflect.construct(ctor, [Symbol("engine"), { scored: [], dropped: [] }]);
    }).toThrow(TypeError);
  });

  it("is told apart from a copy", () => {
    const s = makeSamples([sample(0, 1)], [], undefined);
    // Guards: a spread copy or a plain array is not the engine's Samples.
    expect([
      isSamples(s),
      isSamples({ scored: s.scored, dropped: s.dropped }),
      isSamples(s.scored),
    ]).toEqual([true, false, false]);
  });
});

describe("narrowing keeps the losses", () => {
  const plan = {};
  const all = makeSamples(
    [sample(0, 1, "a"), sample(1, 0, "b"), sample(2, 1, "b")],
    [
      {
        case: { tier: "b" },
        index: 3,
        trial: 0,
        reason: "errored",
        cause: { kind: "harness-error" },
        why: "the run failed",
      },
    ],
    plan,
  );

  it("where() narrows the plan by case: the subset's losses come along", () => {
    const b = all.where((c) => c.tier === "b");
    // Guards: a subset keeps its own errored runs in its coverage.
    expect([b.scored.length, b.dropped.length]).toEqual([2, 1]);
  });

  it("filter() keeps removed runs planned, as excluded", () => {
    const kept = all.filter((x) => x.value === 1, "only the ones");
    // Guards: a run filtered out still counts as planned, never as never-run.
    expect(kept.dropped.map((x) => x.reason)).toEqual(["errored", "excluded"]);
  });

  it("map() drops a run whose projection cannot tell, or is not finite", () => {
    const m = all.map((v, x) =>
      x.index === 0 ? cannotTell("no field") : v / 0,
    );
    // Guards: a projection cannot turn missing evidence into a value.
    expect(m.scored).toEqual([]);
    expect(
      m.dropped.map((x) => x.reason).sort((a, b) => a.localeCompare(b)),
    ).toEqual(["cannot-tell", "errored", "errored", "errored"]);
  });

  it("byCase() lists a case whose runs all dropped", () => {
    // Guards: a case with no evidence is visible, never left out of the partition.
    expect(all.byCase().map((g) => g.index)).toEqual([0, 1, 2, 3]);
    expect(all.byCase().at(3)?.samples.scored).toEqual([]);
  });

  it("every narrowing keeps the plan it came from", () => {
    // Guards: a statistic over a narrowed Samples is still evidence for this plan.
    expect(
      [
        all.where(() => true),
        all.filter(() => true),
        all.map((v) => v),
        all.byCase().at(0)?.samples ?? all,
      ].every((s) => rootOf(s) === plan),
    ).toBe(true);
  });
});
