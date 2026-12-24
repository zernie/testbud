/**
 * Tests for the combinators (./pieces.ts): each builds one piece
 * from others, passes "cannot tell" through rather than into a value, and
 * folds its members' data (ids, keys, capabilities) into its own meta.
 */
import { seal } from "../future.js";
import { test } from "vitest";
import assert from "node:assert/strict";

import { isCannotTell } from "./cannot-tell.js";
import { scorer } from "./def.js";
import { context as ctx, field, untyped } from "./recorded.test-support.js";
import {
  cross,
  groupBy,
  onCase,
  over,
  passes,
  summary,
  where,
} from "./pieces.js";
import { fakeRun } from "./fake.js";
import type { Run } from "./run.js";
import { runReport } from "./run-report.js";
import { mean, rate } from "./statistics.js";
import type { RunUsage } from "../eval-driver.js";
import { reported, unreported } from "../reported.js";
import type { PassCheck } from "./pieces.js";
import type { InputReader, Sample } from "./samples.js";
import type { Stat } from "./stat.js";

const U: RunUsage = {
  costUsd: reported(0),
  durationMs: 1,
  tokens: unreported("h", "x"),
  cacheTokens: unreported("h", "x"),
};
const sample = <C, V>(c: C, index: number, value: V): Sample<C, V> =>
  seal({
    case: c,
    index,
    trial: 0,
    value,
    usage: U,
  });
const state = (s: Stat<unknown>): unknown => s.toJSON()["state"];
const io: InputReader = seal({
  skillNames: () => [],
  pluginName: () => "",
  read: () => "",
  skills: () => [],
  instructionFile: "RULES.md",
});

const check = (verdict: "pass" | "fail" | "unknown"): PassCheck<Run> => ({
  kind: "t",
  requires: ["skillFiring"],
  eval: () =>
    verdict === "unknown" ? { verdict, why: "cannot observe" } : { verdict },
  toJSON: () => ({ kind: "t", verdict }),
});

test("passes: pass → true, fail → false, unknown → cannot tell; the check's capabilities ride on the scorer", async () => {
  assert.equal(await passes(check("pass"))(fakeRun(), ctx({})), true);
  assert.equal(await passes(check("fail"))(fakeRun(), ctx({})), false);
  // Guards: an unobservable check is never a fail.
  assert.ok(isCannotTell(await passes(check("unknown"))(fakeRun(), ctx({}))));
  // Guards: a check that reads the run's files answers through a promise.
  const reading: PassCheck<Run> = {
    ...check("pass"),
    eval: () => Promise.resolve({ verdict: "fail" }),
  };
  assert.equal(await passes(reading)(fakeRun(), ctx({})), false);
  assert.deepEqual(passes(check("pass")).meta?.requires, ["skillFiring"]);
});

test("summary: one report record under the user's names, each member over the same samples", () => {
  const r = runReport(
    summary({ a: rate(), b: rate() }),
    [sample({}, 0, true)],
    [],
  );
  assert.equal(r.a.need().rate, 1);
  assert.equal(r.b.need().n, 1);
});

test("summary folds its members' ids and capabilities into its meta", () => {
  const need = scorer({ id: "me:x", requires: ["me:workspace"] }, () => true);
  const s = summary({ r: rate(), x: untyped(need) });
  assert.equal(s.meta?.id, "testbud:summary");
  assert.deepEqual(s.meta?.requires, ["me:workspace"]);
  assert.deepEqual(field(s.meta?.key, "of"), {
    r: { id: "testbud:rate", key: null },
    x: { id: "me:x", key: null },
  });
});

test("onCase: the inner scorer sees the narrow case, and keeps cannotTell", () => {
  const inner = scorer<string, { readonly p: string }, unknown>(
    { id: "me:p" },
    (_r, c) => c.case.p,
  );
  const wide = onCase(
    inner,
    (d: { readonly case: { readonly p: string } }) => d.case,
  );
  assert.equal(wide({}, ctx({ case: { p: "hi" } })), "hi");
  const ct = onCase(
    scorer<string, number, unknown>({ id: "me:ct" }, (_r, c) =>
      c.cannotTell("no"),
    ),
    (d: number) => d,
  );
  assert.ok(isCannotTell(ct({}, ctx(1))));
});

test("cross keeps two cases with the same content apart", () => {
  const same = { prompt: "fix the bug" };
  // Guards: an A/B that matched cases by content or identity merged these two.
  assert.deepEqual(
    cross(() => [same, same], ["x", "y"])(io).map((c) => c.caseIndex),
    [0, 0, 1, 1],
  );
});

test("cross: every case once per variant", () => {
  const cases = cross(() => ["a", "b"], ["x", "y"] as const);
  assert.deepEqual(cases(io), [
    { case: "a", arm: "x", caseIndex: 0 },
    { case: "a", arm: "y", caseIndex: 0 },
    { case: "b", arm: "x", caseIndex: 1 },
    { case: "b", arm: "y", caseIndex: 1 },
  ]);
});

test("where: a subset's dropped runs go with it", () => {
  const only0 = where((c: { readonly i: number }) => c.i === 0, rate());
  const r = runReport(
    only0,
    [sample({ i: 0 }, 0, true), sample({ i: 1 }, 1, false)],
    [
      {
        case: { i: 0 },
        index: 2,
        trial: 0,
        reason: "errored",
        cause: { kind: "harness-error" },
        why: "x",
      },
    ],
  );
  assert.deepEqual(r.coverage, {
    planned: 2,
    scored: 1,
    errored: 1,
    cannotTell: 0,
    excluded: 0,
  });
});

test("groupBy: one aggregate per group; a group no case carries is unmeasured, never left out (B14)", () => {
  const g = groupBy(
    (c: { readonly arm: "before" | "after" }) => c.arm,
    ["before", "after"],
    rate(),
  );
  const r = runReport(g, [sample({ arm: "before" as const }, 0, true)], []);
  assert.equal(r.before?.need().rate, 1);
  const after = r.after;
  assert.ok(after !== undefined);
  assert.equal(state(after), "unmeasured");
  assert.deepEqual(field(g.meta?.key, "extra"), ["before", "after"]);
});

test("over: a statistic reads one field of a record score, and its lost runs stay counted", () => {
  const r = runReport(
    summary({ solved: over("solved", rate()), cost: over("cost", mean()) }),
    [
      sample({}, 0, { solved: true, cost: 1 }),
      sample({}, 1, { solved: false, cost: 3 }),
    ],
    [],
  );
  assert.equal(r.solved.need().rate, 0.5);
  assert.equal(r.cost.need().mean, 2);
});

test("over: a score without the field is cannot tell, never a value or a crash", () => {
  const solved: unknown = over("solved", rate());
  const scores: readonly unknown[] = [{ slved: true }, null, "solved"];
  for (const score of scores) {
    // Guards: a misspelt field in JavaScript never reads as a rate of 0.
    const r = runReport(untyped(solved), [sample({}, 0, score)], []);
    assert.equal(state(untyped(r)), "unmeasured");
  }
});

test("over: the field is part of the lock key", () => {
  // Guards: reading another field is another measurement.
  assert.notDeepEqual(over("a", rate()).meta?.key, over("b", rate()).meta?.key);
});
