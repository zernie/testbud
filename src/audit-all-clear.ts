/**
 * The all-clear line under an empty Fix first, and how much it may claim: a
 * line that reads "nothing broken" must not cover what no check read (#1244).
 * The lines under the rings live here too: they say what was not checked.
 */
import type { FixSlot } from "./audit-fix-first.js";
import type { FixScan } from "./audit-fix-source.js";
import type { Paint } from "./term-render.js";
import { uncheckedHooks } from "./audit-wiring-claim.js";
import { checkedCoverage } from "./checked-files.js";
import { coverageLines } from "./coverage-lines.js";
import {
  dropsFrontmatter,
  unverifiedInstructions,
  type AuditAlert,
} from "./scan.js";

/**
 * What an empty Fix first may claim. `unscored`: no grade, so no all-clear;
 * `dropped`: an alert above names a file whose frontmatter the agent ignores,
 * so no tick may stand under it;
 * `partial`: graded, but the instruction file's references, some hook lines or
 * whole files were not checked;
 * `full`: everything the audit reads was checked.
 */
export type Coverage = "unscored" | "dropped" | "partial" | "full";

/** How much an all-clear may cover, from the grade and the instruction file. */
export function coverageOf(graded: boolean, scan: FixScan): Coverage {
  if (!graded) return "unscored";
  if (dropsFrontmatter(scan)) return "dropped";
  return unverifiedInstructions(scan).length > 0 ||
    uncheckedHooks(scan) !== null ||
    checkedCoverage(scan).skipped.length > 0
    ? "partial"
    : "full";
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
    case "dropped":
      return ["No other problem found in what was checked.", ""];
    case "partial":
      return [`${tick} Nothing broken found in what was checked.`, ""];
    case "full":
      return [`${tick} Nothing broken found.`, ""];
  }
}

/** The hook lines no ring speaks for, and how to check them. */
function uncheckedHookLines(scan: FixScan, paint: Paint): readonly string[] {
  const unchecked = uncheckedHooks(scan);
  return unchecked === null
    ? []
    : [
        `ℹ ${unchecked}`,
        paint("muted", "  run them in a test: testbud test (runHook)"),
      ];
}

/**
 * The lines under the rings: the hook lines no ring speaks for, then the severe
 * alerts one line each and the rest counted on one line naming `--verbose`.
 */
export function underRingLines(
  scan: FixScan,
  alerts: readonly AuditAlert[],
  paint: Paint,
): readonly string[] {
  const own = alerts.filter((a) => a.shown === "own-line");
  const rest = alerts.length - own.length;
  const pointer =
    rest === 0
      ? []
      : [
          paint(
            "muted",
            `ℹ ${String(rest)} info ${rest === 1 ? "finding" : "findings"}, not graded · run with --verbose`,
          ),
        ];
  const lines = [
    ...uncheckedHookLines(scan, paint),
    ...own.map((a) => a.line),
    ...skippedLines(scan),
    ...pointer,
  ];
  return lines.map((l) => `  ${l}`);
}

/** What was skipped, when something was; a run that skipped nothing says so under `--verbose`. */
function skippedLines(scan: FixScan): readonly string[] {
  const coverage = checkedCoverage(scan);
  return coverage.skipped.length === 0 ? [] : coverageLines(coverage);
}

/** What the Fix first block is built from. */
export interface FixFirstInput {
  readonly slots: readonly FixSlot[];
  readonly fullReport: string | null;
  readonly coverage: Coverage;
}
