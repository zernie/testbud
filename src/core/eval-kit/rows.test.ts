/**
 * The rows of a lock (`./rows.ts`): one per planned run, that let two locks be
 * compared case by case and scored again, and that hold no text a prompt, a
 * file or the agent wrote.
 */
import { describe, expect, it } from "vitest";

import { reported, unreported } from "../reported.js";
import { fakeIo, paidUsage, silentUsage } from "./fake-run.test-support.js";
import { cross } from "./pieces.js";
import { rowsOf } from "./rows.js";
import type { Sound } from "./sound.js";

const base = (index: number, trial: number) => ({
  index,
  trial,
  usage: silentUsage(),
  agent: [],
});
const scored = (value: unknown, index = 0, trial = 0): Sound => ({
  ...base(index, trial),
  kind: "scored",
  value,
});

/** The value one scored run leaves in its row. */
const kept = (value: unknown, agent: readonly string[] = []): unknown =>
  rowsOf([{ ...base(0, 0), kind: "scored", value, agent }], [{}])
    .map((r) => ("value" in r ? r.value : r))
    .at(0);

describe("which run a row is", () => {
  it("is one row per planned run, by case then trial, whatever order they ended in", () => {
    const rows = rowsOf(
      [scored(3, 1, 0), scored(2, 0, 1), scored(1, 0, 0)],
      [{ p: "a" }, { p: "b" }],
    );
    expect(rows.map((r) => [r.caseIndex, r.trial])).toEqual([
      [0, 0],
      [0, 1],
      [1, 0],
    ]);
    expect(rows.map((r) => ("value" in r ? r.value : r))).toEqual([1, 2, 3]);
  });

  it("names a case by its content, so it is found again when cases are added or moved", () => {
    const of = (cases: readonly unknown[]) =>
      rowsOf(
        cases.map((_, i) => scored(true, i)),
        cases,
      ).map((r) => r.case);
    const [a, b] = of([{ p: "a", n: 1 }, { p: "b" }]);
    // Guards: a run is matched with the same case in another lock, never by place alone.
    expect(of([{ p: "new" }, { p: "b" }, { n: 1, p: "a" }]).slice(1)).toEqual([
      b,
      a,
    ]);
    expect(a).not.toBe(b);
  });

  it("gives the two arms of an A/B's case one hash and one place, and names the arm", () => {
    const cases = cross(
      () => [{ p: "a" }, { p: "b" }],
      ["with", "without"],
    )(fakeIo());
    const rows = rowsOf(
      cases.map((_, i) => scored(1, i)),
      cases,
    );
    expect(rows.map((r) => [r.caseIndex, r.arm])).toEqual([
      [0, "with"],
      [0, "without"],
      [1, "with"],
      [1, "without"],
    ]);
    // Guards: arms are paired by case, and an armed case is the case a plain eval has.
    expect(rows.at(0)?.case).toBe(rows.at(1)?.case);
    expect(rows.at(0)?.case).toBe(
      rowsOf([scored(1)], [{ p: "a" }]).at(0)?.case,
    );
  });
});

describe("what a row never holds", () => {
  it("holds no text of the case", () => {
    const secret = "the prompt nobody may read in a public lock";
    // Guards (P0): locks are committed to public repositories.
    expect(
      JSON.stringify(rowsOf([scored(1)], [{ prompt: secret }])),
    ).not.toContain("nobody");
  });
});

describe("how a run ended", () => {
  it("says why a run has no score, by kind and never in the reason's words", () => {
    const why = "stderr: /home/me/project said no";
    const rows = rowsOf(
      [
        { ...base(0, 0), kind: "errored", cause: { kind: "timed-out" }, why },
        { ...base(0, 1), kind: "not-run", cause: { kind: "over-budget" }, why },
        { ...base(0, 2), kind: "cannot-tell", why },
        // A score the samples refuse too (`unusable`): never recorded as one.
        scored(NaN, 0, 3),
        scored(undefined, 0, 4),
      ],
      [{}],
    );
    // Guards: a lost run is a row, never a missing one or a zero.
    expect(rows.map((r) => ("lost" in r ? r.lost : r))).toEqual([
      "timed-out",
      "over-budget",
      "cannot-tell",
      "not-evidence",
      "not-evidence",
    ]);
    expect(JSON.stringify(rows)).not.toContain("project");
  });
});

describe("what a run reported spending", () => {
  it("is in its row, turns included", () => {
    const o: Sound = {
      ...base(0, 0),
      kind: "scored",
      value: 1,
      usage: paidUsage(0.25, 1200),
      turns: reported(3),
    };
    // Guards: a paid run's numbers cannot be read again once its lock is written.
    expect(rowsOf([o], [{}]).at(0)?.usage).toEqual({
      costUsd: { state: "reported", value: 0.25 },
      durationMs: 1200,
      tokens: { state: "reported", value: { input: 100, output: 20 } },
      cacheTokens: { state: "reported", value: { creation: 0, read: 0 } },
      turns: { state: "reported", value: 3 },
    });
  });

  it("is unreported where the harness said nothing, never a zero, and without its words", () => {
    const why = "stderr: /home/me/project said no";
    const usage = {
      ...paidUsage(0.25),
      costUsd: unreported<number>("a harness", why),
    };
    const rows = rowsOf(
      [{ ...base(0, 0), kind: "scored", value: 1, usage }],
      [{}],
    );
    // Guards: a run of unknown cost never reads as a free one.
    expect(rows.at(0)?.usage?.costUsd).toEqual({ state: "unreported" });
    // Guards (P0): the reason may quote a path or the agent.
    expect(JSON.stringify(rows)).not.toMatch(/project|a harness/);
  });
});

describe("what a lost run reported spending", () => {
  it("is kept, and absent for a run that never started", () => {
    const usage = paidUsage(0.5);
    const why = "x";
    const rows = rowsOf(
      [
        {
          ...base(0, 0),
          kind: "errored",
          cause: { kind: "timed-out" },
          why,
          usage,
        },
        { ...base(0, 1), kind: "cannot-tell", why, usage },
        { ...base(0, 2), kind: "not-run", cause: { kind: "over-budget" }, why },
      ],
      [{}],
    );
    // Guards: a lost run is billed, so its row says what it spent.
    expect(rows.map((r) => r.usage?.costUsd)).toEqual([
      { state: "reported", value: 0.5 },
      { state: "reported", value: 0.5 },
      undefined,
    ]);
  });
});

describe("the value a scored run leaves", () => {
  it("keeps a scored value as data: numbers, booleans, null, lists and labels", () => {
    const value = {
      fired: true,
      share: 0.25,
      none: null,
      skill: "demo:tdd",
      hits: [1, 2],
    };
    // Guards: a report can be built again from the rows, without a run.
    expect(kept(value)).toEqual(value);
  });

  it.each([
    ["a sentence", "it said the password is hunter2"],
    ["a path", "src/secret/plan.md"],
    ["a long token", "k".repeat(33)],
    ["two lines", "a\nb"],
    ["other letters", "секрет"],
  ])("leaves %s out of a value and of its keys, by hash", (_what, text) => {
    const row = kept({ why: text, by: { [text]: 1 } });
    // Guards (P0): a scorer that returns a text does not publish it.
    expect(JSON.stringify(row)).not.toContain(text);
    // Guards: two equal texts still compare equal.
    expect(row).toEqual(kept({ why: text, by: { [text]: 1 } }));
    expect(row).not.toEqual(kept({ why: `${text}!`, by: { [text]: 1 } }));
  });

  it("leaves out the agent's own words even when they look like a label", () => {
    // Guards (P0): an answer of one word is still the agent's text.
    expect(
      JSON.stringify(kept({ said: "hunter2" }, ["hunter2"])),
    ).not.toContain("hunter2");
    expect(kept({ said: "ok" }, ["hunter2"])).toEqual({ said: "ok" });
  });

  it.each([
    ["not plain data", { at: new Date(0) }],
    ["longer than", Array.from({ length: 4000 }, (_, i) => i)],
  ])("says when a value is %s, rather than recording another one", (why, v) => {
    const row = rowsOf([scored(v)], [{}]).at(0);
    expect(
      row !== undefined && "unstored" in row ? row.unstored : "",
    ).toContain(why);
  });
});
