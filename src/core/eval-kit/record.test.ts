/**
 * What the eval lock records of a six-concept outcome (`./record.ts`): the bill
 * and the report, each statistic as everything a claim reads of it, through
 * the lock's one encoder; and how `--check` restores the statistics.
 */
import { seal } from "../future.js";
import { describe, expect, it } from "vitest";
import { billOf } from "./bill.js";
import { cannotTell } from "./cannot-tell.js";
import { fakeIo, silentUsage } from "./fake-run.test-support.js";
import { judgeGate, type GateVerdict } from "./gate.js";
import { comparedEntry, lockEntryOf, recordOfEntry } from "./record.js";
import { restoredReport } from "./restored-report.js";
import { reportLines } from "./report-lines.js";
import { makeSamples, type ReduceInput, type Sample } from "./samples.js";
import { stat } from "./stat-build.js";
import { innerOf } from "./stat-store.js";
import type { Stat } from "./stat.js";

const bill = billOf([]);
const root = {};
/** The plan the reports below stand on; the rows are `./rows.test.ts`. */
const under = { root, rows: [] };

const sample = (value: number, index: number): Sample<null, number> =>
  seal({
    case: null,
    index,
    trial: 0,
    usage: silentUsage(),
    value,
  });

const mean = stat<number, number, null>(
  { id: "t:mean" },
  (xs) => xs.reduce((a, x) => a + x.value, 0) / xs.length,
);

const reportOver = (value: number, under: object) => ({
  rate: mean(
    makeSamples([sample(value, 0)], [], under),
    seal<ReduceInput>({
      trials: 1,
      usage: bill,
      io: fakeIo(),
      cannotTell,
    }),
  ),
  label: "plain",
});

/** The restored report as a gate reads it. */
interface Rated {
  readonly rate: Stat<number>;
}

/** The record JSON would write, read back as `--check` reads it. */
const roundTrip = (entry: ReturnType<typeof lockEntryOf>) =>
  recordOfEntry(JSON.parse(JSON.stringify(entry)));

describe("lockEntryOf", () => {
  it("records each statistic as what a claim reads of it, and the rest as JSON", () => {
    const entry = lockEntryOf(
      {
        kind: "passed",
        claims: 1,
        run: { bill, report: reportOver(0.5, root) },
      },
      under,
    );
    // Guards: --check re-judges claims, so the record keeps the result, the
    // coverage and the per-case ledger, not the plain form a reader sees.
    expect(entry).toMatchObject({
      kind: "recorded",
      record: {
        bill: { ...bill },
        report: {
          label: "plain",
          rate: {
            $$stat: {
              of: "t:mean",
              own: true,
              result: { state: "measured", value: 0.5 },
              coverage: { planned: 1, scored: 1 },
              cases: [[0, { planned: 1, lost: 0, excluded: 0 }]],
            },
          },
        },
      },
    });
  });

  it("refuses to record a report value JSON would write lossily, naming its path", () => {
    const entry = lockEntryOf(
      {
        kind: "passed",
        claims: 1,
        run: { bill, report: { ...reportOver(1, root), at: () => 1 } },
      },
      under,
    );
    // Guards (P0): JSON drops a function, so --check would judge a report that never was.
    expect(entry.kind).toBe("unrecorded");
    expect(entry.kind === "unrecorded" ? entry.why : "").toContain("report.at");
  });
});

describe("lockEntryOf on a run that judged nothing", () => {
  it.each([
    {
      kind: "incomplete",
      why: "no evidence",
      run: { bill, report: reportOver(1, root) },
    },
    {
      kind: "inconclusive",
      why: "no signal",
      run: { bill, report: reportOver(1, root) },
    },
    { kind: "refused", why: "no sandbox" },
    {
      kind: "failed",
      why: "report threw",
      run: { bill, report: undefined },
      claims: 0,
    },
  ] as const)("records no measurement for a $kind run", (outcome) => {
    // Guards: a lock claims a judged measurement; a run that judged nothing
    // writes none, though it has a report to print.
    expect(lockEntryOf(outcome, under).kind).toBe("unrecorded");
  });
});

describe("a report's own `$` keys", () => {
  it("refuses a report whose own key is the statistic marker, and restores other `$` keys as written", () => {
    const spoof = lockEntryOf(
      {
        kind: "passed",
        claims: 1,
        run: {
          bill,
          report: { ...reportOver(1, root), x: { $stat: { of: "t:mean" } } },
        },
      },
      under,
    );
    // Guards (P2): a key of the report's own never comes back as a statistic.
    expect(spoof.kind).toBe("unrecorded");
    const entry = lockEntryOf(
      {
        kind: "passed",
        claims: 1,
        run: {
          bill,
          report: {
            ...reportOver(1, root),
            meta: { $schema: "s", $regexp: ["a", ""], $$stat: 1 },
          },
        },
      },
      under,
    );
    const back = restoredReport(roundTrip(entry).report, {});
    // Guards: a report's `$` keys replay as the report had them.
    expect(back).toMatchObject({
      meta: { $schema: "s", $regexp: ["a", ""], $$stat: 1 },
    });
  });
});

describe("restoredReport", () => {
  it("restores statistics a claim judges as it judged the run's", () => {
    const entry = lockEntryOf(
      {
        kind: "passed",
        claims: 1,
        run: { bill, report: reportOver(0.5, root) },
      },
      under,
    );
    const fresh = {};
    const report = restoredReport(roundTrip(entry).report, fresh);
    const judge = (bar: number) =>
      judgeGate((r: Rated) => r.rate.atLeast(bar), report, {
        root: fresh,
        missing: 0,
      }).verdict;
    // Guards (P0): a bar changed after --update is judged over the recorded value.
    expect(judge(0.5)).toBe("pass");
    expect(judge(0.6)).toBe("fail");
    expect(Reflect.get(Object(report), "label")).toBe("plain");
    expect(innerOf(Reflect.get(Object(report), "rate"))?.coverage).toEqual(
      innerOf(reportOver(0.5, root).rate)?.coverage,
    );
  });

  it("restores a statistic of another plan as foreign, so a claim on it is UNKNOWN", () => {
    const entry = lockEntryOf(
      { kind: "passed", claims: 1, run: { bill, report: reportOver(1, {}) } },
      under,
    );
    const fresh = {};
    const report = restoredReport(roundTrip(entry).report, fresh);
    const v = judgeGate((r: Rated) => r.rate.atLeast(0.5), report, {
      root: fresh,
      missing: 0,
    });
    // Guards (P0): lineage survives the record; a borrowed statistic never passes on replay.
    expect(v.verdict === "fail" ? v.why : "").toMatch(/did not plan/);
  });

  it("refuses a recorded statistic it cannot read, naming its path and the fix", () => {
    // Guards: a hand-edited lock never replays as a verdict.
    expect(() => restoredReport({ a: [{ $stat: { of: "x" } }] }, {})).toThrow(
      /report\.a\[0\].*--update/,
    );
  });
});

describe("a statistic's own words in the record", () => {
  const worded = stat<number, number, null>(
    { id: "t:worded", show: (v) => `about ${String(v)}` },
    () => 0.5,
  );
  const live = {
    s: worded(
      makeSamples([sample(1, 0)], [], root),
      seal<ReduceInput>({ trials: 1, usage: bill, io: fakeIo(), cannotTell }),
    ),
  };
  const entry = lockEntryOf(
    { kind: "passed", claims: 1, run: { bill, report: live } },
    under,
  );
  const verdict = (report: unknown, under: object): string =>
    judgeGate((r: { readonly s: Stat<number> }) => r.s.atLeast(0.5), report, {
      root: under,
      missing: 0,
    }).verdict;

  it("replays the line the run printed", () => {
    // Guards: --check has no `show` to call, and prints what the run printed.
    expect(reportLines(live).join()).toContain("about 0.5");
    expect(reportLines(restoredReport(roundTrip(entry).report, {}))).toEqual(
      reportLines(live),
    );
  });

  it("replays a record written before it existed: same verdict, the value's fields", () => {
    const text = JSON.stringify(entry);
    const old: unknown = JSON.parse(text.replace(',"text":"about 0.5"', ""));
    const fresh = {};
    const report = restoredReport(recordOfEntry(old).report, fresh);
    // The text really was in the record, so removing it tests something.
    expect(text).toContain("about 0.5");
    // Guards (P0): a committed lock keeps its verdict, and still prints a value.
    expect(verdict(report, fresh)).toBe(verdict(live, root));
    expect(reportLines(report).join()).toMatch(/ s 0\.5/);
  });
});

const verdictOf = (g: GateVerdict): string => g.verdict;
const whyOf = (g: GateVerdict): string => (g.verdict === "fail" ? g.why : "");

describe("live and --check agree on a claim reading inside a statistic's value", () => {
  /** The verdict of `claim` over a report of one custom statistic, live and replayed. */
  function bothWays<T>(
    value: T,
    claim: (s: Stat<T>) => ReturnType<Stat<T>["atLeast"]>,
  ): readonly [GateVerdict, GateVerdict] {
    const custom = stat<number, T, null>({ id: "t:custom" }, () => value);
    const live = {
      s: custom(
        makeSamples([sample(1, 0)], [], root),
        seal<ReduceInput>({ trials: 1, usage: bill, io: fakeIo(), cannotTell }),
      ),
    };
    const judge = (r: unknown, under: object) =>
      judgeGate((x: { readonly s: Stat<T> }) => claim(x.s), r, {
        root: under,
        missing: 0,
      });
    const entry = lockEntryOf(
      { kind: "passed", claims: 1, run: { bill, report: live } },
      under,
    );
    const fresh = {};
    const replayed = restoredReport(roundTrip(entry).report, fresh);
    return [judge(live, root), judge(replayed, fresh)];
  }

  it("reads a nested field of a frozen value", () => {
    const value = Object.freeze({ nested: Object.freeze({ n: 1 }) });
    // Guards (P2): a deep-frozen value is readable through the strict view;
    // its read never throws a Proxy invariant TypeError and turns UNKNOWN.
    expect(
      bothWays(value, (s) => s.atLeast(1, (v) => v.nested.n)).map(verdictOf),
    ).toEqual(["pass", "pass"]);
    const typo = (v: typeof value) => Number(Reflect.get(v.nested, "m"));
    // Guards: a field the nested value lacks still signals, live and on replay.
    expect(bothWays(value, (s) => s.atLeast(0, typo)).map(whyOf)).toEqual([
      expect.stringMatching(/has no field m/),
      expect.stringMatching(/has no field m/),
    ]);
  });

  it("reads a `$` key of the value as the statistic returned it", () => {
    // Guards (P2): the lock's key escape is undone inside a value, so
    // `v.$score` replays under --check as it read live.
    expect(
      bothWays({ $score: 1, $$x: 2 }, (s) =>
        s.atLeast(3, (v) => v.$score + v.$$x),
      ).map(verdictOf),
    ).toEqual(["pass", "pass"]);
  });
});

describe("recordOfEntry", () => {
  it("reads back what lockEntryOf recorded", () => {
    const entry = lockEntryOf(
      { kind: "measured", run: { bill, report: { n: "x" } } },
      under,
    );
    // Guards: a written lock replays as the record it was.
    expect(roundTrip(entry)).toEqual(
      entry.kind === "recorded" ? entry.record : undefined,
    );
  });

  it("records the runs' rows, and leaves them out of what --update compares", () => {
    const rows = [{ case: "c", caseIndex: 0, trial: 0, value: 1 }];
    const entry = lockEntryOf(
      { kind: "measured", run: { bill, report: { n: "x" } } },
      { root, rows },
    );
    expect(roundTrip(entry).rows).toEqual(rows);
    // Guards: the printed delta is the report's, not a line per run that moved.
    expect(comparedEntry(entry)).toEqual({
      record: { bill: { ...bill }, report: { n: "x" } },
    });
    expect(comparedEntry({ rate: 1 })).toEqual({ rate: 1 });
  });

  it("refuses a lock entry that is not a record, with the fix", () => {
    // Guards: a hand-edited or foreign lock never replays as a verdict.
    expect(() => recordOfEntry({ kind: "recorded", record: {} })).toThrow(
      /--update/,
    );
    expect(() => recordOfEntry({ ok: 1 })).toThrow(/--update/);
  });
});
