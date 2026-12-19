/**
 * A ring row of the plain `audit` first screen (`src/audit-ring-row.ts`) fits
 * the screen's width for EVERY deduction it can name, at a worst-case count,
 * in both numbers, with the longest unit noun and the longest ring name. The
 * whole table is walked, so a new deduction's words are held to the width the
 * day they are written.
 */
import { expect, it } from "vitest";
import {
  ADVISORY_NUMBER,
  ROW_PHRASE,
  ROW_WIDTH,
  phraseText,
  ringRow,
  rowPhrase,
  SAFETY_ALL_CLEAR,
} from "./audit-ring-row.js";
import { PRINTED_GRADED_RINGS, PRINTED_RINGS } from "./score-core.js";

/** The longest graded ring name: the rows that carry a deduction's words. */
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
/** The widest count a row prints: `999 of 999`. */
const WORST_COUNT = "999 of 999";
/** The widest unit noun a trifecta row prints. */
const WORST_NOUN = "skills and agents";

const widest = (status: string): string =>
  ringRow(LONGEST_LABEL, HUNDRED, `⚠ ${status}`);

const rows = Object.entries(ROW_PHRASE);

it("walks a table that holds every deduction", () => {
  // Guards: an empty table passing the width check below by checking nothing.
  expect(rows.length).toBeGreaterThan(0);
});

it.each(rows)("the row for %s fits the first screen", (_id, phrase) => {
  for (const n of [1, 999]) {
    const row = widest(
      phraseText(phrase, { count: WORST_COUNT, n, unitNoun: WORST_NOUN }),
    );
    // Guards: a ring row wrapping on the first screen, or running past the fixes under it.
    expect(row.length, row).toBeLessThanOrEqual(ROW_WIDTH);
  }
});

it("the Safety all-clear fits the first screen", () => {
  const row = ringRow(LONGEST_LABEL, HUNDRED, `✓ ${SAFETY_ALL_CLEAR}`);
  // Guards: the clean Safety row wrapping on the first screen.
  expect(row.length, row).toBeLessThanOrEqual(ROW_WIDTH);
});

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
  expect(rowPhrase("dead-matcher", { count: "1", n: 1 })).toBe(
    "1 hook never fires",
  );
  expect(rowPhrase("dead-matcher", { count: "2", n: 2 })).toBe(
    "2 hooks never fire",
  );
  // Guards: a trifecta row losing who it is about.
  expect(
    rowPhrase("trifecta-session", { count: "2", n: 2, unitNoun: "skills" }),
  ).toBe("2 skills can leak data");
});
