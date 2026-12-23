/**
 * A report as the lines `testbud eval` prints: each innermost record of
 * statistics is one line, `path   key text · key text`.
 *
 * It walks whatever report it is handed and reads each statistic's own words
 * (`show`, `./stat-build.ts`), so it knows no battery and no statistic by name,
 * and a user's report prints like a built-in one. A statistic with no value
 * says why, and one over some of its planned runs says how many, so a number
 * over a subset never prints as if it were whole.
 *
 * Pure.
 */
import { innerOf, type CoverageCounts, type StatInner } from "./stat-store.js";
import { defaultText } from "./value-text.js";

/** One line: where the record is, and its statistics in order. */
interface Row {
  readonly path: string;
  readonly cells: readonly string[];
}

/** The path of the report itself. */
const ROOT = "report";

/** `s` with each run of white space and control characters as one space: a reason may hold several lines. */
const oneLine = (s: string): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim();

/** How many of its planned runs a statistic stands on; nothing when all or none. */
const share = (c: CoverageCounts): string =>
  c.scored > 0 && c.scored < c.planned
    ? ` (${String(c.scored)} of ${String(c.planned)} runs)`
    : "";

function statText({ result, coverage }: StatInner<unknown>): string {
  const text =
    result.state === "unmeasured"
      ? `no verdict: ${result.why}`
      : (result.text ?? defaultText(result.value));
  return oneLine(text) + share(coverage);
}

const label = (parent: object, k: string): string =>
  Array.isArray(parent) ? `[${k}]` : oneLine(k);

const join = (path: string, key: string): string =>
  path === "" || key.startsWith("[") ? path + key : `${path}.${key}`;

/** The rows under `x`, which is no statistic; `above` stops a cycle. */
function rowsOf(
  x: unknown,
  path: string,
  above: ReadonlySet<object> = new Set(),
): readonly Row[] {
  if (typeof x !== "object" || x === null || above.has(x)) return [];
  const inside = new Set([...above, x]);
  const entries: readonly (readonly [string, unknown])[] = Object.entries(x);
  const kids = entries.map(([k, v]) => ({
    key: label(x, k),
    v,
    inner: innerOf(v),
  }));
  const cells = kids.flatMap(({ key, inner }) =>
    inner === undefined ? [] : [`${key} ${statText(inner)}`],
  );
  return [
    ...(cells.length === 0 ? [] : [{ path: path === "" ? ROOT : path, cells }]),
    ...kids.flatMap(({ key, v, inner }) =>
      inner === undefined ? rowsOf(v, join(path, key), inside) : [],
    ),
  ];
}

/** The lines of `report`: none when it holds no statistic (or there is no report). */
export function reportLines(report: unknown): readonly string[] {
  const whole = innerOf(report);
  const rows =
    whole === undefined
      ? rowsOf(report, "")
      : [{ path: ROOT, cells: [statText(whole)] }];
  const width = Math.max(0, ...rows.map((r) => r.path.length));
  return rows.map((r) => `  ${r.path.padEnd(width)}   ${r.cells.join(" · ")}`);
}
