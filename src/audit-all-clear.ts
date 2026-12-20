/**
 * The all-clear line under an empty Fix first, and how much it may claim: a
 * line that reads "nothing broken" must not cover what no check read (#1244).
 */
import type { FixSlot } from "./audit-fix-first.js";
import type { FixScan } from "./audit-fix-source.js";
import type { Paint } from "./term-render.js";
import { referencesUnverified } from "./scan.js";

/**
 * What an empty Fix first may claim. `unscored`: no grade, so no all-clear;
 * `partial`: graded, but the instruction file's references were not checked;
 * `full`: everything the audit reads was checked.
 */
export type Coverage = "unscored" | "partial" | "full";

/** How much an all-clear may cover, from the grade and the instruction file. */
export function coverageOf(graded: boolean, scan: FixScan): Coverage {
  if (!graded) return "unscored";
  return referencesUnverified(scan.instructions) ? "partial" : "full";
}

/** The line an empty Fix first prints, or none when there is no grade. */
export function allClearLines(
  coverage: Coverage,
  paint: Paint,
): readonly string[] {
  const tick = paint("good", "✓");
  switch (coverage) {
    case "unscored":
      return [];
    case "partial":
      return [`${tick} Nothing broken found in what was checked.`, ""];
    case "full":
      return [`${tick} Nothing broken found.`, ""];
  }
}

/** What the Fix first block is built from. */
export interface FixFirstInput {
  readonly slots: readonly FixSlot[];
  readonly fullReport: string | null;
  readonly coverage: Coverage;
}
