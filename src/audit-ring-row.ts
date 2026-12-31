/**
 * One ring row of the plain `audit` first screen (`audit-first-screen.ts`):
 * its column layout and the few plain words it says for its costliest
 * problem (its price's `row`). The row fits {@link WIDTH} columns like the fixes under it; the
 * long label of each price stays in `--verbose`, the
 * HTML report and the JSON.
 */
import { WIDTH } from "./audit-fix-lines.js";
import type { Price } from "./core/price.js";
import { PRINTED_RINGS } from "./score-core.js";

/** The width a ring row must fit: the first screen's. */
export const ROW_WIDTH = WIDTH;

/** A ring row's number: its visible text, and how to paint it. */
export interface RowNumber {
  readonly text: string;
  readonly paint: (text: string) => string;
}

/** What an advisory row prints where a graded row prints its number: it grades nothing. */
export const ADVISORY_NUMBER: RowNumber = { text: "–", paint: (t) => t };

/** The widest number a graded row prints: `100` or `n/a`. */
const GRADED_NUMBER_WIDTH = 3;

/** The number a ring row can print at its widest: a dash for the advisory ring. */
const numberWidth = (advisory: boolean): number =>
  advisory ? ADVISORY_NUMBER.text.length : GRADED_NUMBER_WIDTH;

/**
 * The field the name and the number share. The number is right-aligned to the
 * field's edge, so every number ends in one column and every status starts in
 * one column; the name fills from the left and may run into the blank part of
 * the number column, which only the advisory row's dash leaves. Derived from
 * the printed names, so a longer name widens the field instead of touching the
 * number.
 */
export const NAME_FIELD_WIDTH = Math.max(
  ...PRINTED_RINGS.map((r) => r.label.length + 1 + numberWidth(r.advisory)),
);

/** What the Safety ring says when nothing is charged. */
export const SAFETY_ALL_CLEAR = "nothing here can leak your data";

/** The same, beside hook lines no check read: a hook script can send data too. */
export const SAFETY_ALL_CLEAR_CHECKED = "no skill or agent can leak your data";

/** The same, when some units could, but only where the session lets them. */
export const SAFETY_NOTHING_UNASKED =
  "nothing here can leak data without asking";

/** What it says instead of an all-clear, though it costs nothing: not proven, and not safe. */
export const SAFETY_UNASKED: Price["row"] = {
  one: "skill could leak data without asking",
  many: "skills could leak data without asking",
};

/** The same, when the tools approved in advance are only some of the way there. */
export const SAFETY_PARTLY_APPROVED: Price["row"] = {
  one: "skill runs some tools without asking",
  many: "skills run some tools without asking",
};

/** The words a ring row says for `n` findings of one price. */
export const phraseText = (p: Price["row"], n: number): string =>
  `${String(n)} ${n === 1 ? p.one : p.many}`;

/**
 * A ring row from its parts: `  Integrity    77  ⚠ …`, `status` already
 * painted. The one place the row's columns are laid out, so its width is
 * tested here.
 */
export function ringRow(label: string, num: RowNumber, status: string): string {
  const gap = Math.max(1, NAME_FIELD_WIDTH - label.length - num.text.length);
  return `  ${label}${" ".repeat(gap)}${num.paint(num.text)}  ${status}`;
}
