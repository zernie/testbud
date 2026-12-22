/**
 * One value, whatever order its object keys were written in: what a hash of
 * structured inputs is taken over.
 */

/** Two keys in code-unit order, the same on every machine and locale. */
const byCodeUnit = (
  [a]: readonly [string, unknown],
  [b]: readonly [string, unknown],
) => (a < b ? -1 : 1);

/**
 * `value` with every object's keys sorted, recursively. An array keeps its
 * order: it means something (the tools of an allowlist, the turns of a case).
 */
export function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== "object") return value;
  const entries: readonly (readonly [string, unknown])[] =
    Object.entries(value);
  return Object.fromEntries(
    [...entries]
      .sort(byCodeUnit)
      .map(([key, inner]) => [key, canonical(inner)]),
  );
}
