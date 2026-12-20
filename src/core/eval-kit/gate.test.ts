/**
 * The gate: handed the report as handles, it returns claims the engine
 * judges. A promise, nothing, an empty list or an item that is not a claim
 * fails it; a list offers `every` only, and `every` over no item is UNKNOWN.
 */
import { seal } from "../future.js";
import { describe, expect, it } from "vitest";
import { billOf } from "./bill.js";
import { cannotTell } from "./cannot-tell.js";
import type { Claim } from "./claim.js";
import { callUntyped, fakeIo, paidUsage } from "./fake-run.test-support.js";
import { GateList, GateRecord, gateView, judgeGate } from "./gate.js";
import { makeSamples, type ReduceInput } from "./samples.js";
import { stat } from "./stat-build.js";
import type { Stat } from "./stat.js";

const info: ReduceInput = seal({
  trials: 1,
  usage: billOf([]),
  io: fakeIo(),
  cannotTell,
});
const plan = {};
const ctx = { root: plan, missing: 0 };

const one = stat<number, number>({ id: "t:one" }, () => 1)(
  makeSamples(
    [seal({ case: {}, index: 0, trial: 0, value: 1, usage: paidUsage(0.01) })],
    [],
    plan,
  ),
  info,
);

const verdict = (gate: (view: never) => unknown, report: unknown = { one }) =>
  judgeGate(gate, report, ctx);

const passing = (v: { readonly one: Stat<number> }): Claim => v.one.atLeast(1);

describe("judgeGate", () => {
  it("passes when every claim is TRUE", () => {
    // Guards: a true claim over a measured statistic is the one way to pass.
    expect(verdict(passing)).toEqual({ verdict: "pass", claims: 1 });
  });

  it("fails on a promise, nothing, an empty list or a non-claim", () => {
    const outcomes = [
      () => Promise.resolve(one.atLeast(1)),
      () => undefined,
      () => [],
      () => [one.atLeast(1), true],
    ].map((g) => verdict(g));
    // Guards: a gate that states nothing, or states it later, never passes.
    expect(
      outcomes.map((o) => (o.verdict === "fail" ? o.truth : "pass")),
    ).toEqual(["refused", "refused", "refused", "refused"]);
  });

  it("fails when the gate throws", () => {
    // Guards: an exception in the gate is a failure, never a skipped gate.
    expect(
      verdict(() => {
        throw new Error("boom");
      }),
    ).toMatchObject({ verdict: "fail", truth: "refused" });
  });

  it("fails as UNKNOWN on a claim with no evidence", () => {
    const none = stat<number, number>({ id: "t:none" }, () => 1)(
      makeSamples(
        [],
        [
          {
            case: {},
            index: 0,
            trial: 0,
            reason: "cannot-tell",
            why: "no evidence",
          },
        ],
        plan,
      ),
      info,
    );
    // Guards: "cannot tell" never passes a gate.
    expect(
      verdict((v: { none: Stat<number> }) => v.none.atLeast(0), { none }),
    ).toMatchObject({ verdict: "fail", truth: "unknown" });
  });
});

const everyRowAtLeastOne = (v: { rows: GateList<Stat<number>> }): Claim =>
  v.rows.every((s) => s.atLeast(1));

const everyTrue = (v: { rows: GateList<Stat<number>> }): unknown =>
  callUntyped(v.rows.every.bind(v.rows), () => true);

describe("judgeGate on an optional field", () => {
  it("fails a gate on an optional report field the report left out", () => {
    const v = verdict(
      (r: { readonly one?: Stat<number> }) => r.one?.atLeast(1),
      {},
    );
    // Guards (P0): the view types an optional field as present (gate-types.ts);
    // when it is absent at run time the gate fails, it never passes.
    expect(v.verdict).toBe("fail");
  });
});

describe("the gate's view", () => {
  it("offers a list as every() only: no index, no map, not iterable", () => {
    const view = gateView({ rows: [one] }, "report");
    const rows: unknown = Reflect.get(Object(view), "rows");
    // Guards: a claim list built with .map over an empty list cannot read as all passed.
    expect(rows).toBeInstanceOf(GateList);
    expect([
      Reflect.get(Object(rows), 0),
      Reflect.get(Object(rows), "map"),
      Reflect.get(Object(rows), Symbol.iterator),
    ]).toEqual([undefined, undefined, undefined]);
  });

  it("makes every() over no item UNKNOWN", () => {
    // Guards: a claim over each of nothing is not TRUE.
    expect(verdict(everyRowAtLeastOne, { rows: [] })).toMatchObject({
      verdict: "fail",
      truth: "unknown",
    });
  });

  it("refuses a non-claim from every()", () => {
    // Guards: every() cannot drop an item whose check returned nothing.
    expect(verdict(everyTrue, { rows: [one] })).toMatchObject({
      verdict: "fail",
      truth: "refused",
    });
  });

  it("keeps a record's statistic keys, frozen", () => {
    const view = gateView({ one, note: "text", n: { deeper: one } }, "report");
    // Guards: the gate sees handles, never a plain object it could fill in.
    expect(view).toBeInstanceOf(GateRecord);
    expect(
      (view instanceof GateRecord ? Object.keys(view) : []).sort((a, b) =>
        a.localeCompare(b),
      ),
    ).toEqual(["n", "one"]);
    expect(Object.isFrozen(view)).toBe(true);
  });

  it("refuses a report key named every", () => {
    // Guards: a statistic named `every` cannot shadow the gate's claim.
    expect(() => gateView({ every: one }, "report")).toThrow(TypeError);
  });
});

describe("judgeGate's claim count", () => {
  it("counts each claim it judged, so a pass is never a gate that checked nothing", () => {
    const two = (v: { readonly one: Stat<number> }): readonly Claim[] => [
      v.one.atLeast(1),
      v.one.atMost(1),
    ];
    // Guards: the runner counts these as the file's checks.
    expect(verdict(two)).toEqual({ verdict: "pass", claims: 2 });
    expect(verdict(() => undefined)).toMatchObject({ claims: 0 });
  });
});
