/**
 * The report rule at run time (a number outside a Stat, the agent's own text)
 * and at the type level (`Lockable`, `NotAny`, `Encodable`).
 */
import { seal } from "../future.js";
import { describe, expect, expectTypeOf, it } from "vitest";
import { billOf } from "./bill.js";
import { cannotTell } from "./cannot-tell.js";
import { fakeIo, paidUsage } from "./fake-run.test-support.js";
import {
  agentTextPath,
  bareNumberPath,
  type Encodable,
  type Lockable,
  type NotAny,
} from "./report-rule.js";
import type { AgentText } from "./run.js";
import { makeSamples, type ReduceInput } from "./samples.js";
import { stat } from "./stat-build.js";
import type { Stat } from "./stat.js";

const info = seal<ReduceInput>({
  trials: 1,
  usage: billOf([]),
  io: fakeIo(),
  cannotTell,
});
const one = stat<number, number>({ id: "t:one" }, () => 1)(
  makeSamples(
    [seal({ case: {}, index: 0, trial: 0, value: 1, usage: paidUsage(0.01) })],
    [],
    {},
  ),
  info,
);

describe("bareNumberPath", () => {
  it("finds a number or a boolean outside a Stat", () => {
    // Guards: a value no stat() counted the coverage of cannot reach a gate.
    expect(bareNumberPath({ s: one, rows: [{ n: 1 }] }, "report")).toBe(
      "report.rows[].n",
    );
    expect(bareNumberPath({ ok: true }, "report")).toBe("report.ok");
  });

  it("lets a Stat and the engine's bill through", () => {
    // Guards: the coverage inside a Stat and the bill's totals are the engine's own numbers.
    expect(
      bareNumberPath({ s: one, bill: billOf([paidUsage(1)]) }, "report"),
    ).toBeUndefined();
  });

  it("does not let a copy of the bill through", () => {
    const bill = billOf([paidUsage(1)]);
    // Guards: only the bill the engine made is exempt, never a lookalike.
    expect(bareNumberPath({ bill: { ...bill } }, "report")).toBeDefined();
  });
});

describe("agentTextPath", () => {
  const agent = new Set(["the agent said yes"]);

  it("finds the agent's own string anywhere in the report", () => {
    // Guards: a gate over the agent's own words is one the agent can write.
    expect(
      agentTextPath({ notes: ["x", "the agent said yes"] }, "report", agent),
    ).toBe("report.notes[]");
  });

  it("ignores the empty string and text that is not the agent's", () => {
    // Guards: the rule refuses provenance, not every string.
    expect(
      agentTextPath({ a: "", b: "mine" }, "report", new Set(["", "x"])),
    ).toBeUndefined();
  });
});

describe("the report type guards", () => {
  it("accept a report of statistics and labels", () => {
    // Guards: the intended report shape type-checks.
    expectTypeOf<
      Lockable<{ rate: Stat<number>; label: string }>
    >().toEqualTypeOf<unknown>();
  });

  it("refuse a bare number, agent text and a function", () => {
    // Guards: each is a type error on the report, not a run-time surprise.
    expectTypeOf<Lockable<{ n: number }>>().not.toEqualTypeOf<unknown>();
    expectTypeOf<Lockable<{ t: AgentText }>>().not.toEqualTypeOf<unknown>();
    expectTypeOf<Lockable<{ f: () => void }>>().not.toEqualTypeOf<unknown>();
  });

  it("refuse a report typed any", () => {
    // Guards: `any` satisfies every bound, so it is caught by its own guard.
    expectTypeOf<
      NotAny<ReturnType<typeof JSON.parse>>
    >().not.toEqualTypeOf<unknown>();
    expectTypeOf<NotAny<{ s: Stat<number> }>>().toEqualTypeOf<unknown>();
  });

  it("refuse a case that holds a function", () => {
    // Guards: a case encodes into the lock, so a function in it is a type error.
    expectTypeOf<Encodable<{ id: string }>>().toEqualTypeOf<unknown>();
    expectTypeOf<Encodable<{ f: () => void }>>().not.toEqualTypeOf<unknown>();
  });
});
