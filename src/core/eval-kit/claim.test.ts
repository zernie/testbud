/**
 * Claims are judged in three-valued logic, and only TRUE passes: a statistic
 * with no evidence, from another plan, over a lost case or with a field the
 * selector reads but the value lacks makes its claim UNKNOWN, never TRUE.
 * Every bar, selector and share is parsed when the claim is built.
 */
import { seal } from "../future.js";
import { describe, expect, it } from "vitest";
import { billOf } from "./bill.js";
import { cannotTell } from "./cannot-tell.js";
import { and, judgeClaim, type ClaimCtx } from "./claim.js";
import { callUntyped, fakeIo, paidUsage } from "./fake-run.test-support.js";
import {
  makeSamples,
  type Dropped,
  type ReduceInput,
  type Sample,
} from "./samples.js";
import { stat } from "./stat-build.js";

interface Case {
  readonly id: number;
}

const info: ReduceInput = seal({
  trials: 2,
  usage: billOf([]),
  io: fakeIo(),
  cannotTell,
});

const ok = (index: number, trial = 0): Sample<Case, number> =>
  seal({
    case: { id: index },
    index,
    trial,
    value: 1,
    usage: paidUsage(0.01),
  });

const lost = (
  index: number,
  trial = 1,
  reason: Dropped<Case>["reason"] = "errored",
): Dropped<Case> => ({
  case: { id: index },
  index,
  trial,
  ...(reason === "errored"
    ? { reason, cause: { kind: "harness-error" } }
    : { reason }),
  why: "no evidence",
});

const rate = stat<number, { rate: number }, Case>({ id: "t:rate" }, (xs) => ({
  rate: xs.filter((x) => x.value === 1).length / xs.length,
}));

const plan = {};
const at = (missing = 0): ClaimCtx => ({ root: plan, missing });
const truth = (c: Parameters<typeof judgeClaim>[0], ctx = at()) =>
  judgeClaim(c, ctx).v;

const sel = (v: { rate: number }): number => v.rate;
/** Reads a field the value does not have. */
const typoSel = (v: { rate: number }): number => Number(Reflect.get(v, "rte"));

const full = rate(makeSamples([ok(0), ok(1)], [], plan), info);

describe("a claim's truth", () => {
  it("is TRUE or FALSE over a fully measured statistic", () => {
    // Guards: a claim reads the value the engine holds, through its selector.
    expect(truth(full.atLeast(0.9, (v) => v.rate))).toBe("true");
    expect(truth(full.atMost(0.5, (v) => v.rate))).toBe("false");
  });

  it("is UNKNOWN over an unmeasured statistic", () => {
    const none = rate(makeSamples([], [lost(0)], plan), info);
    // Guards: no evidence never passes, whatever the bar.
    expect(truth(none.atLeast(0, (v) => v.rate))).toBe("unknown");
  });

  it("is UNKNOWN over a statistic from another plan", () => {
    const other = rate(makeSamples([ok(0)], [], {}), info);
    // Guards: a report built inside the aggregator from its own runs is not evidence here.
    expect(truth(other.atLeast(0.5, (v) => v.rate))).toBe("unknown");
  });

  it("is UNKNOWN when one case lost its evidence, whatever the pooled share", () => {
    const runs = [ok(0), ok(0, 1), ok(1), ok(1, 1), ok(2), ok(2, 1), ok(3)];
    const s = rate(makeSamples(runs, [lost(3)], plan), info);
    // Guards: pooled 1 of 8 is within 0.2, but case 3 lost half of its runs.
    expect(
      truth(
        s.atLeast(0.5, (v) => v.rate),
        at(0.2),
      ),
    ).toBe("unknown");
    expect(
      truth(
        s.atLeast(0.5, (v) => v.rate),
        at(0.5),
      ),
    ).toBe("true");
  });

  it("is UNKNOWN over excluded runs unless the claim accepts the share", () => {
    const s = rate(
      makeSamples([ok(0), ok(1)], [lost(1, 1, "excluded")], plan),
      info,
    );
    // Guards: an aggregator's filter is not a free way to drop failures.
    expect(truth(s.atLeast(0.5, (v) => v.rate))).toBe("unknown");
    expect(
      truth(
        s.atLeast(0.5, (v) => v.rate, { excluded: 0.5 }),
        at(),
      ),
    ).toBe("true");
  });

  it("is UNKNOWN when the selector reads a field the value does not have", () => {
    // Guards: a typo in a selector is not undefined >= bar (false), and never true.
    expect(truth(full.atLeast(0, typoSel))).toBe("unknown");
  });

  it("is UNKNOWN when the selector gives anything but a finite number", () => {
    // Guards: NaN >= bar is false in JavaScript; here it is "cannot tell".
    expect(truth(full.atMost(1, () => Number.NaN))).toBe("unknown");
  });
});

describe("claims beside atLeast", () => {
  it("compares a label with equals()", () => {
    const label = stat<number, string, Case>({ id: "t:label" }, () => "high")(
      makeSamples([ok(0)], [], plan),
      info,
    );
    // Guards: a string statistic is gated by equality, not by a number.
    expect(truth(label.equals("high", (v) => v))).toBe("true");
    expect(truth(label.equals("low", (v) => v))).toBe("false");
  });

  it("joins statistics with with()", () => {
    const none = rate(makeSamples([], [lost(0)], plan), info);
    const pair = (a: { rate: number }, b: { rate: number }): number =>
      a.rate - b.rate;
    // Guards: a joint claim is UNKNOWN when any statistic it reads has no evidence.
    expect(truth(full.with(full).atLeast(0, pair))).toBe("true");
    expect(truth(full.with(none).atLeast(0, pair))).toBe("unknown");
  });
});

describe("Kleene AND", () => {
  const yes = full.atLeast(0.5, (v) => v.rate);
  const no = full.atLeast(2, (v) => v.rate);
  const unknown = rate(makeSamples([], [lost(0)], plan), info).atLeast(
    0,
    (v) => v.rate,
  );

  it("is FALSE on any FALSE, else UNKNOWN on any UNKNOWN", () => {
    // Guards: an unknown claim cannot hide behind a true one.
    expect(truth(and([yes, no, unknown]))).toBe("false");
    expect(truth(and([yes, unknown]))).toBe("unknown");
    expect(truth(and([yes, yes]))).toBe("true");
  });

  it("is UNKNOWN over no claim", () => {
    // Guards: an empty list of claims is never "all passed".
    expect(truth(and([]))).toBe("unknown");
  });
});

describe("why a claim is UNKNOWN", () => {
  const cause = (c: Parameters<typeof judgeClaim>[0], ctx = at()) => {
    const r = judgeClaim(c, ctx);
    return r.v === "unknown" ? r.cause : r.v;
  };
  const over = (runs: Sample<Case, number>[], gone: Dropped<Case>[]) =>
    rate(makeSamples(runs, gone, plan), info).atLeast(0.5, (v) => v.rate);
  const lostAll = over([], [lost(0)]);
  const silent = stat<number, number, Case>({ id: "t:tie" }, (_x, _s, i) =>
    i.cannotTell("no signal"),
  );
  const tie = silent(makeSamples([ok(0)], [], plan), info).atLeast(0);
  const no = full.atLeast(2, (v) => v.rate);

  it("is lost when runs left no evidence, inconclusive when they are all there", () => {
    // Guards (#1389): the two have opposite cures: run again, or change the
    // cases. One word for both sent readers to the wrong one.
    expect(cause(lostAll)).toBe("lost");
    expect(cause(over([ok(0)], [lost(0)]))).toBe("lost");
    expect(cause(over([ok(0)], [lost(0, 1, "cannot-tell")]))).toBe("lost");
    expect(cause(tie)).toBe("inconclusive");
    expect(cause(and([]))).toBe("inconclusive");
    expect(cause(full.atLeast(0, typoSel))).toBe("inconclusive");
    // A run an aggregator filtered out is there; nothing was lost.
    expect(cause(over([ok(0)], [lost(0, 1, "excluded")]))).toBe("inconclusive");
  });

  it("is inconclusive when the lost share was accepted and there is still no answer", () => {
    const s = silent(makeSamples([ok(0)], [lost(0)], plan), info).atLeast(0);
    // Guards: a loss the author declared acceptable is not the reason.
    expect(cause(s, at(0.5))).toBe("inconclusive");
    expect(cause(s, at(0.4))).toBe("lost");
  });

  it("is lost when both are present, in either order, and FALSE outranks both", () => {
    // Guards: an outage is never reported as "your cases show no difference".
    expect(cause(and([tie, lostAll]))).toBe("lost");
    expect(cause(and([lostAll, tie]))).toBe("lost");
    // Guards (P0): a false claim is never hidden behind one nobody judged.
    expect(cause(and([tie, lostAll, no]))).toBe("false");
    const joined = silent(makeSamples([ok(0)], [], plan), info)
      .with(rate(makeSamples([], [lost(0)], plan), info))
      .atLeast(0, (a) => a);
    expect(cause(joined)).toBe("lost");
  });
});

describe("a claim is parsed when built", () => {
  it("refuses a bar that is not a finite number", () => {
    // Guards: `x >= NaN` is always false and `x <= NaN` too: a NaN bar would gate nothing.
    expect(() => full.atLeast(Number.NaN, sel)).toThrow(RangeError);
    expect(() => callUntyped(full.atMost.bind(full), "1", sel)).toThrow(
      RangeError,
    );
  });

  it("refuses a selector that is not a function and a share that is not one", () => {
    // Guards: a wrong argument fails where it is written, not at judgment.
    expect(() => callUntyped(full.atLeast.bind(full), 0.5, "rate")).toThrow(
      TypeError,
    );
    expect(() => full.atLeast(0.5, sel, { excluded: Number.NaN })).toThrow(
      RangeError,
    );
  });

  it("refuses a joint claim with no selector", () => {
    // Guards: over several statistics the first one's number never answers for all.
    const n = stat({ id: "test:n" }, () => 1)(makeSamples([], [], plan), info);
    const joint = n.with(n);
    expect(() => callUntyped(joint.atLeast.bind(joint), 1)).toThrow(TypeError);
    expect(() => callUntyped(joint.atMost.bind(joint), 1)).toThrow(TypeError);
  });

  it("refuses with() over something that is not a Stat", () => {
    // Guards: a joint claim reads statistics only.
    expect(() => callUntyped(full.with.bind(full), { rate: 1 })).toThrow(
      TypeError,
    );
  });
});
