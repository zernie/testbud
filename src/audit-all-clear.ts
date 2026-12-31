/**
 * The all-clear line under an empty Fix first, and how much it may claim: a
 * line that reads "nothing broken" must not cover what no check read (#1244).
 * The lines under the rings live here too: they say what was not checked.
 */
import { sumBy, unique } from "remeda";
import { unitNoun } from "./audit-fix-brief.js";
import type { FixSlot } from "./audit-fix-first.js";
import type { Paint } from "./term-render.js";
import { uncheckedHooks } from "./audit-wiring-claim.js";
import { uncountedIn, type GradedView } from "./core/apply-rules.js";
import { pluralizeLabel } from "./score-core.js";
import { isTrifecta, reportedTrifecta } from "./score-report.js";
import { checkedCoverage } from "./checked-files.js";
import { coverageLines } from "./coverage-lines.js";
import {
  dropsFrontmatter,
  unverifiedInstructions,
  type AuditAlert,
  type ScanReport,
} from "./scan.js";

/**
 * What an empty Fix first may claim. `unscored`: no grade, so no all-clear;
 * `said`: a line above names something likely wrong that costs nothing, or a
 * file whose frontmatter the agent ignores, so no tick may stand under it;
 * `partial`: graded, but the instruction file's references, some hook lines, an
 * unknown hook event or whole files were not checked, or the config keeps a
 * finding out of the grade;
 * `full`: everything the audit reads was checked.
 */
export type Coverage = "unscored" | "said" | "partial" | "full";

/** How much an all-clear may cover, from the grade and the instruction file. */
export function coverageOf(
  graded: boolean,
  scan: GradedView<ScanReport>,
): Coverage {
  if (!graded) return "unscored";
  if (dropsFrontmatter(scan) || likelySlips(scan).length > 0) return "said";
  return unverifiedInstructions(scan).length > 0 ||
    uncheckedHooks(scan) !== null ||
    unknownEvents(scan).length > 0 ||
    uncountedIn(scan).length > 0 ||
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
    case "said":
      return ["No other problem found in what was checked.", ""];
    case "partial":
      return [`${tick} Nothing broken found in what was checked.`, ""];
    case "full":
      return [`${tick} Nothing broken found.`, ""];
  }
}

/** The hook lines no ring speaks for, and how to check them. */
function uncheckedHookLines(
  scan: GradedView<ScanReport>,
  paint: Paint,
): readonly string[] {
  const unchecked = uncheckedHooks(scan);
  return unchecked === null
    ? []
    : [
        `ℹ ${unchecked}`,
        paint("muted", "  run them in a test: testbud test (runHook)"),
      ];
}

/** The hook events of the repository testbud does not know, each once. */
const unknownEvents = (scan: GradedView<ScanReport>): readonly string[] =>
  unique(scan.vocabularyNotes.flatMap((n) => n.unknownEvent ?? []));

/** The hook events testbud does not know: newer than it, or never fired. */
function unknownEventLines(
  scan: GradedView<ScanReport>,
  paint: Paint,
): readonly string[] {
  const events = unknownEvents(scan);
  return events.length === 0
    ? []
    : [
        `ℹ ${String(events.length)} hook ${pluralizeLabel(events.length, "event(s)")} testbud does not know: ${events.join(", ")}`,
        paint(
          "muted",
          "  newer than this testbud, or a wrong name that never fires",
        ),
      ];
}

const hookLines = (
  scan: GradedView<ScanReport>,
  paint: Paint,
): readonly string[] => [
  ...uncheckedHookLines(scan, paint),
  ...unknownEventLines(scan, paint),
];

/** The units that hold the trifecta only where the session lets them: no fix, no charge. */
function sessionTrifectaLines(
  scan: GradedView<ScanReport>,
  paint: Paint,
): readonly string[] {
  const units = reportedTrifecta(scan).filter((t) => !t.finding.unasked);
  const agents = units.filter((t) => t.kind === "subagent").length;
  return units.length === 0
    ? []
    : [
        `ℹ ${String(units.length)} ${unitNoun(units.length, agents)} could leak data if the session allows`,
        paint("muted", "  not graded · names: run with --verbose"),
      ];
}

/**
 * What is likely wrong and costs nothing, by rule. A free finding is in no ring
 * and no fix, so nothing else on the first screen says it. What can leak data has
 * lines of its own.
 */
const likelySlips = (scan: GradedView<ScanReport>) =>
  scan.findings
    .map(({ rule, findings }) => ({
      rule,
      count: findings.filter(
        (f) =>
          f.price === undefined && f.advisory === true && !isTrifecta(scan, f),
      ).length,
    }))
    .filter(({ count }) => count > 0);

function likelySlipLines(
  scan: GradedView<ScanReport>,
  paint: Paint,
): readonly string[] {
  const slips = likelySlips(scan);
  const total = sumBy(slips, ({ count }) => count);
  return total === 0
    ? []
    : [
        `ℹ ${String(total)} ${total === 1 ? "thing looks" : "things look"} wrong, no points taken`,
        ...slips.map(({ rule, count }) =>
          paint("muted", `  ${rule}: ${String(count)}`),
        ),
        paint("muted", "  which ones: run with --verbose"),
      ];
}

/** What the repository's own config keeps out of the grade, rule by rule. */
function leftOutLines(
  scan: GradedView<ScanReport>,
  paint: Paint,
): readonly string[] {
  const rules = uncountedIn(scan);
  return rules.length === 0
    ? []
    : [
        "ℹ .testbudrc.json leaves findings out of the grade",
        ...rules.map(({ rule, findings }) =>
          paint("muted", `  ${rule}: ${String(findings)}`),
        ),
      ];
}

/** The alerts with no line of their own, counted on one. */
const countedLines = (rest: number, paint: Paint): readonly string[] =>
  rest === 0
    ? []
    : [
        paint(
          "muted",
          `ℹ ${String(rest)} info ${rest === 1 ? "finding" : "findings"}, not graded · run with --verbose`,
        ),
      ];

/**
 * The lines under the rings: what the config leaves out of the grade, the hook
 * lines no ring speaks for, the hook events testbud does not know, the units
 * that are exposed only where the session lets them, what looks wrong and costs
 * nothing, then the severe alerts one
 * line each and the rest counted on one line naming `--verbose`.
 */
export function underRingLines(
  scan: GradedView<ScanReport>,
  alerts: readonly AuditAlert[],
  paint: Paint,
): readonly string[] {
  const own = alerts.filter((a) => a.shown === "own-line");
  const lines = [
    ...leftOutLines(scan, paint),
    ...hookLines(scan, paint),
    ...sessionTrifectaLines(scan, paint),
    ...likelySlipLines(scan, paint),
    ...own.map((a) => a.line),
    ...skippedLines(scan),
    ...countedLines(alerts.length - own.length, paint),
  ];
  return lines.map((l) => `  ${l}`);
}

/** What was skipped, when something was; a run that skipped nothing says so under `--verbose`. */
function skippedLines(scan: GradedView<ScanReport>): readonly string[] {
  const coverage = checkedCoverage(scan);
  return coverage.skipped.length === 0 ? [] : coverageLines(coverage);
}

/** What the Fix first block is built from. */
export interface FixFirstInput {
  readonly slots: readonly FixSlot[];
  readonly fullReport: string | null;
  readonly coverage: Coverage;
}
