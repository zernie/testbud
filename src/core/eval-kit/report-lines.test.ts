/**
 * What `testbud eval` prints of a report (`./report-lines.ts`): every
 * statistic of any report, by its own path and in its own words, and never a
 * number over some runs as if it were over all of them.
 */
import { describe, expect, it } from "vitest";
import { seal } from "../future.js";
import { billOf } from "./bill.js";
import { cannotTell } from "./cannot-tell.js";
import { fakeIo } from "./fake-run.test-support.js";
import { at, errored } from "./recorded.test-support.js";
import { reportLines } from "./report-lines.js";
import { makeSamples, type ReduceInput } from "./samples.js";
import { stat, type StatMeta } from "./stat-build.js";
import type { Stat } from "./stat.js";

const info: ReduceInput = seal({
  trials: 1,
  usage: billOf([]),
  io: fakeIo(),
  cannotTell,
});

/** A statistic whose value is `value`, over `scored` runs of `scored + lost` planned. */
function of<T>(
  value: T,
  { show }: Pick<StatMeta<T>, "show"> = {},
  n: { readonly scored: number; readonly lost: number } = {
    scored: 1,
    lost: 0,
  },
): Stat<T> {
  const scored = Array.from({ length: n.scored }, (_, i) => at(i, 1));
  const lost = Array.from({ length: n.lost }, (_, i) =>
    errored<unknown>({}, n.scored + i),
  );
  return stat<number, T>({ id: "t:any", show }, () => value)(
    makeSamples(scored, lost, {}),
    info,
  );
}

const text = (report: unknown): string => reportLines(report).join("\n");

describe("a line", () => {
  it("holds one record's statistics, under the record's path", () => {
    const report = {
      arms: { rule: { followed: of(1), read: of(2) } },
      top: of(3),
    };
    // Guards: one line per innermost record, its path in front, padded alike.
    expect(reportLines(report)).toEqual([
      "  report      top 3",
      "  arms.rule   followed 1 · read 2",
    ]);
  });

  it("names a list's item by its place, and prints a report that is one statistic", () => {
    // Guards: a report of any shape prints, not only a record of records.
    expect(text({ rows: [{ a: of(1) }, { a: of(2) }] })).toMatch(
      /rows\[0\] +a 1\n +rows\[1\] +a 2/,
    );
    expect(text([of(4)])).toMatch(/\[0\] 4/);
    expect(text(of(5))).toMatch(/report +5/);
  });

  it("is one line, whatever a name or a reason holds", () => {
    const s = stat<number, number>({ id: "t:why" }, (_x, _s, i) =>
      i.cannotTell("first\nsecond\u001b[31m"),
    )(makeSamples([at(0, 1)], [], {}), info);
    const lines = reportLines({ "a\nb": s });
    // Guards: a report's own text cannot draw a line of its own, or color one.
    expect(lines).toHaveLength(1);
    expect(lines.join("")).not.toMatch(/[\n\p{Cc}]/u);
    expect(lines.join("")).toMatch(/first second/);
  });

  it("is absent for a report with no statistic, and for no report", () => {
    // Guards: silent when there is nothing to say.
    expect([reportLines({ note: "x" }), reportLines(undefined)]).toEqual([
      [],
      [],
    ]);
  });

  it("is written once for a report that holds itself", () => {
    const loop = { s: of(1) };
    Object.assign(loop, { self: loop });
    // Guards: a cycle ends the walk, not the process.
    expect(reportLines(loop)).toHaveLength(1);
  });
});

describe("a statistic's text", () => {
  it("is what its show says of the value", () => {
    const s = of({ k: 3 }, { show: (v) => `${String(v.k)} of them` });
    // Guards: a statistic says its own value; the printer knows no statistic.
    expect(text({ s })).toMatch(/s 3 of them$/);
  });

  it("is the value's fields without a show, or with one that fails", () => {
    const value = { rate: 1 / 3, n: 3, by: { a: [1, 2] } };
    const fields = "rate 0.333, n 3, by {a [1, 2]}";
    const broken = () => {
      throw new Error("bad show");
    };
    // Guards: a user's statistic prints with no work, and a display bug costs
    // neither the line nor the paid run.
    expect(text({ s: of(value) })).toContain(fields);
    expect(text({ s: of(value, { show: broken }) })).toContain(fields);
  });

  it("is cut when the value is long", () => {
    const long = Array.from({ length: 1000 }, (_, i) => i);
    // Guards: a table of a value does not flood the terminal.
    expect(text({ s: of(long) }).length).toBeLessThan(250);
  });

  it("says how many of its planned runs it is over, unless it is all of them", () => {
    const part = of(1, {}, { scored: 8, lost: 2 });
    // Guards (P0): a number over a subset never reads as one over the whole.
    expect(text({ part })).toContain("1 (8 of 10 runs)");
    expect(text({ whole: of(1, {}, { scored: 10, lost: 0 }) })).not.toContain(
      "runs",
    );
  });

  it("is no number when it has no value, and says why", () => {
    const none = of(1, { show: () => "42" }, { scored: 0, lost: 2 });
    // Guards (P0): a statistic with no evidence prints its reason, never a value.
    expect(text({ none })).toMatch(/none no verdict: \S/);
    expect(text({ none })).not.toContain("42");
  });
});

/** Every report tree of depth up to `depth`: a statistic, a record and a list of smaller trees. */
function trees(depth: number, path: string): readonly Tree[] {
  const leaf: Tree = { report: of(path), paths: [path] };
  if (depth === 0) return [leaf];
  const a = trees(depth - 1, `${path}.a`);
  const b = trees(depth - 1, `${path}.b`);
  const i = trees(depth - 1, `${path}[0]`);
  return [
    leaf,
    ...a.flatMap((x) =>
      b.map((y) => ({
        report: { a: x.report, note: "text", b: y.report },
        paths: [...x.paths, ...y.paths],
      })),
    ),
    ...i.map((x) => ({ report: [x.report], paths: x.paths })),
  ];
}
interface Tree {
  readonly report: unknown;
  readonly paths: readonly string[];
}

/** The path of the record on whose line `path`'s text is printed; undefined unless it is there exactly once. */
function recordOf(lines: readonly string[], path: string): string | undefined {
  // Each statistic's value is its own path, so its text says who it is.
  const on = lines.filter((l) => l.split(/[ ·]+/).includes(path));
  return on.length === 1 ? on[0]?.trim().split(" ")[0] : undefined;
}

const recordsOf = ({ report, paths }: Tree) => {
  const lines = reportLines({ r: report });
  return paths.map((p) => recordOf(lines, p));
};

describe("every statistic", () => {
  it("of every report shape is printed, once, on the line of its own record", () => {
    const shapes = trees(3, "r");
    const seen = shapes.map(recordsOf);
    const parent = (p: string): string =>
      p === "r" ? "report" : p.replace(/(\.\w+|\[\d+\])$/, "");
    // Guards (#1388): no statistic of a report is silently left out.
    expect(seen).toEqual(shapes.map(({ paths }) => paths.map(parent)));
    expect(shapes.length).toBeGreaterThan(20);
  });
});
