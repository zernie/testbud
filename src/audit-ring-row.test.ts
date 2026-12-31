/**
 * A ring row of the plain `audit` first screen (`src/audit-ring-row.ts`) fits
 * the screen's width for EVERY price it can name, at a worst-case count,
 * in both numbers, with the longest ring name. The
 * whole table is walked, so a new price's words are held to the width the
 * day they are written.
 */
import { expect, it } from "vitest";
import {
  ADVISORY_NUMBER,
  ROW_WIDTH,
  phraseText,
  ringRow,
  SAFETY_ALL_CLEAR,
  SAFETY_ALL_CLEAR_CHECKED,
  SAFETY_NOTHING_UNASKED,
  SAFETY_PARTLY_APPROVED,
  SAFETY_UNASKED,
} from "./audit-ring-row.js";
import { PRICES } from "./rules/prices.js";
import {
  PRINTED_GRADED_RINGS,
  PRINTED_RINGS,
  pluralizeLabel,
} from "./score-core.js";

/** The longest graded ring name: the rows that carry a price's words. */
const LONGEST_LABEL = PRINTED_GRADED_RINGS.map((r) => r.label).reduce(
  (a, b) => (b.length > a.length ? b : a),
  "",
);

/** The widest number a graded row prints, unpainted. */
const HUNDRED = { text: "100", paint: (t: string) => t };

/** Every printed ring's row at its widest number, with a fixed status. */
const everyRow = PRINTED_RINGS.map((r) => ({
  label: r.label,
  row: ringRow(r.label, r.advisory ? ADVISORY_NUMBER : HUNDRED, "STATUS"),
}));
const widest = (status: string): string =>
  ringRow(LONGEST_LABEL, HUNDRED, `⚠ ${status}`);

const rows = [
  ...Object.entries(PRICES).map(([id, p]) => [id, p.row] as const),
  ["a skill that asks nobody", SAFETY_UNASKED] as const,
  ["a skill that asks for some tools", SAFETY_PARTLY_APPROVED] as const,
];

it("walks a table that holds every price", () => {
  // Guards: an empty table passing the width check below by checking nothing.
  expect(rows.length).toBeGreaterThan(0);
});

it.each(rows)("the row for %s fits the first screen", (_id, phrase) => {
  for (const n of [1, 999]) {
    const row = widest(phraseText(phrase, n));
    // Guards: a ring row wrapping on the first screen, or running past the fixes under it.
    expect(row.length, row).toBeLessThanOrEqual(ROW_WIDTH);
  }
});

it.each([SAFETY_ALL_CLEAR, SAFETY_ALL_CLEAR_CHECKED, SAFETY_NOTHING_UNASKED])(
  "the clean Safety row fits the first screen: %s",
  (said) => {
    const row = widest(said);
    // Guards: a clean Safety row wrapping on the first screen.
    expect(row.length, row).toBeLessThanOrEqual(ROW_WIDTH);
  },
);

it.each(everyRow)("the $label row keeps a space after its name", (r) => {
  // Guards: a long ring name running into its number (`Tests & evals100`).
  expect(r.row.startsWith(`  ${r.label} `), r.row).toBe(true);
});

it("every printed ring's number ends in one column and its status starts in one", () => {
  const starts = everyRow.map((r) => r.row.indexOf("STATUS"));
  // Guards: a renamed ring shifting its number and status out of line with the other rows.
  expect(new Set(starts).size, everyRow.map((r) => r.row).join("\n")).toBe(1);
  // Guards: the numbers drifting while the statuses stay put (two spaces before every status).
  for (const r of everyRow)
    expect(r.row.slice(0, -"STATUS".length)).toMatch(/\S {2}$/);
});

it("a phrase agrees with its count", () => {
  // Guards: `1 hooks never fire` or `2 hook never fires`.
  expect(phraseText(PRICES["dead-matcher"].row, 1)).toBe("1 hook never fires");
  expect(phraseText(PRICES["dead-matcher"].row, 2)).toBe("2 hooks never fire");
});

// Guards (#972): "1 hook matchers", or a "(s)", in the full report of one mistake.
it("counts one hook matcher in the singular", () => {
  const { label } = PRICES["dead-matcher"];
  expect(pluralizeLabel(1, label)).toMatch(/^hook matcher not firing/);
  expect(pluralizeLabel(2, label)).toMatch(/^hook matchers not firing/);
});
