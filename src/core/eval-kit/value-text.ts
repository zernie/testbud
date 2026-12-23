/**
 * How a statistic's value reads in one short piece of text: the numbers a
 * built-in's `show` writes, and the text of a value whose statistic has no
 * `show` (a user's, or one a lock recorded before `show` existed).
 *
 * Pure.
 */

/** A measured number: two decimals from 1 up, three significant digits below, so a small one never reads as 0. */
export const fixed = (x: number): string =>
  x === 0 || Math.abs(x) >= 1 ? x.toFixed(2) : x.toPrecision(3);

/** {@link fixed} with its sign, for a difference. */
export const signed = (x: number): string =>
  x > 0 ? `+${fixed(x)}` : fixed(x);

/** Dollars, to a hundredth of a cent; a smaller sum keeps two significant digits, so it never reads as free. */
export const dollars = (x: number): string =>
  `$${x === 0 || x >= 0.0001 ? x.toFixed(4) : x.toPrecision(2)}`;

/** A duration in seconds, or in milliseconds below one. */
export const elapsed = (ms: number): string =>
  ms < 1000 ? `${String(Math.round(ms))}ms` : `${(ms / 1000).toFixed(1)}s`;

/** A p-value: `p < 0.001` rather than a rounded `p = 0.000`. */
export const pText = (p: number): string =>
  p < 0.001 ? "p < 0.001" : `p = ${p.toFixed(3)}`;

const leaf = (x: unknown): string =>
  typeof x === "number" && !Number.isInteger(x) ? fixed(x) : String(x);

function nested(x: unknown): string {
  if (typeof x !== "object" || x === null) return leaf(x);
  return Array.isArray(x) ? `[${x.map(nested).join(", ")}]` : `{${fields(x)}}`;
}

const fields = (x: object): string =>
  Object.entries(x)
    .map(([k, v]) => `${k} ${nested(v)}`)
    .join(", ");

/** The default text prints at most this many characters. */
const MAX = 160;

/** A value's own fields, for a statistic that gives no words of its own; cut with `…` when long. */
export function defaultText(value: unknown): string {
  const plain = typeof value === "object" && value !== null;
  const text = plain && !Array.isArray(value) ? fields(value) : nested(value);
  return text.length > MAX ? `${text.slice(0, MAX)}…` : text;
}
