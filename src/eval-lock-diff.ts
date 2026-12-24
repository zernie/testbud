/**
 * What `--update` says a re-recorded eval lock changed: the numbers that moved
 * between the prior report and the fresh one. Pure.
 */

/** A single numeric leaf that moved between the prior lock and a fresh `--update`. */
export interface NumberDelta {
  readonly path: string;
  readonly before: number;
  readonly after: number;
}

const isObject = (v: unknown): v is object =>
  typeof v === "object" && v !== null;

/** The parts two values both have, each with its path from the report. */
function sharedParts(
  before: unknown,
  after: unknown,
  path: string,
): readonly {
  readonly path: string;
  readonly before: unknown;
  readonly after: unknown;
}[] {
  if (!isObject(before) || !isObject(after)) return [];
  const now = new Map<string, unknown>(Object.entries(after));
  const under = (key: string): string => {
    if (Array.isArray(before)) return `${path}[${key}]`;
    return path === "" ? key : `${path}.${key}`;
  };
  const was = new Map<string, unknown>(Object.entries(before));
  return [...was]
    .filter(([key]) => now.has(key))
    .map(([key, value]) => ({
      path: under(key),
      before: value,
      after: now.get(key),
    }));
}

/**
 * Collect the numeric leaves that changed between two recorded reports — the
 * human-facing delta printed at `--update` time (e.g. `rate: 0.900 → 0.650`).
 * Generic over any report shape (walks numbers by dotted path), so it works for
 * every measurement's report without per-type code. The
 * committed git diff is the primary review surface; this is the at-a-glance echo.
 */
export function diffReportNumbers(
  before: unknown,
  after: unknown,
  path = "",
): readonly NumberDelta[] {
  if (typeof before === "number" && typeof after === "number")
    return before === after ? [] : [{ path, before, after }];
  return sharedParts(before, after, path).flatMap((p) =>
    diffReportNumbers(p.before, p.after, p.path),
  );
}

const deltaLine = (d: NumberDelta): string =>
  `  ${d.after > d.before ? "▲" : "▼"} ${d.path}: ${d.before.toFixed(3)} → ${d.after.toFixed(3)}`;

/** Render the `--update` result for a human: NEW lock, or the per-number deltas. */
export function formatLockUpdate(
  name: string,
  deltas: readonly NumberDelta[],
  isNew: boolean,
): string {
  if (isNew) return `eval lock: recorded NEW lock for "${name}"`;
  if (deltas.length === 0)
    return `eval lock: "${name}" updated — no numeric change vs the prior lock`;
  return [
    `eval lock: "${name}" updated — ${String(deltas.length)} value(s) moved:`,
    ...deltas.map(deltaLine),
    "  review the committed lock diff — this is the eval quality gate.",
  ].join("\n");
}
