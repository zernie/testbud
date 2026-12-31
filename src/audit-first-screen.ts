/**
 * The first screen of `testbud audit`: what a person sees without asking for
 * more. The title with the grade at its right, what the harness ships, one
 * row per printed ring with one status phrase, the severe alerts and a count
 * of the rest, the fixes worth doing first (`audit-fix-first.ts`, worded by
 * `audit-fix-brief.ts`), then one line naming where the rest is. `--verbose`
 * prints the full report instead, the grade's arithmetic included.
 *
 * Nothing leaves this screen silently: a severe alert is a line here, every
 * other alert is counted on one line that names `--verbose`, and the fixes not
 * shown are counted in the footer, which names where they are. The rings read
 * as their printed names (`PRINTED_RINGS`); the JSON keeps the six keys.
 *
 * Plain text that reads the same with no colour and through a pipe: a thin
 * rule under the title, aligned columns, a blank line between fixes, and the
 * secondary lines muted through `paint`. Every ring row fits {@link WIDTH}
 * columns, like the fixes under it: a ring row says its costliest problem in
 * a few plain words (`audit-ring-row.ts`), and `--verbose` keeps the long label.
 *
 * Pure: the report, the scan and the alerts in, text out.
 */
import type { AuditReport } from "./audit-report.js";
import {
  bandTone,
  INSTRUCTIONS_ONLY_NOTE,
  printedBandScore,
  printedRings,
  type CategoryScore,
  type PrintedRingScore,
} from "./audit-score.js";
import { fixFirst, fixSlots } from "./audit-fix-first.js";
import { slotLines, WIDTH } from "./audit-fix-lines.js";
import {
  costliestFirst,
  GRADED_RINGS,
  pluralizeLabel,
  ringDeductions,
  type Deduction,
} from "./score-core.js";
import {
  notScoredLine,
  partlyApproved,
  reportedTrifecta,
  unaskedTrifecta,
} from "./score-report.js";
import { uncheckedHooks, wiringResolved } from "./audit-wiring-claim.js";
import * as row from "./audit-ring-row.js";
import type { AuditAlert, ScanReport } from "./scan.js";
import {
  allClearLines,
  coverageOf,
  underRingLines,
  type FixFirstInput,
} from "./audit-all-clear.js";
import type { GradedView } from "./core/apply-rules.js";
import { plain, type Paint } from "./term-render.js";

type GradedPrinted = Extract<PrintedRingScore, { readonly advisory: false }>;

/** The footer: how many fixes are not shown, and where the rest is. */
function footerLine(more: number, fullReport: string | null): string {
  const parts = [
    ...(more > 0 ? [`+${String(more)} more`] : []),
    ...(fullReport === null ? [] : [`full report: ${fullReport}`]),
    fullReport === null ? "run with --verbose" : "or run with --verbose",
  ];
  return `  ${parts.join(" · ")}`;
}

/** The "Fix first" block, a blank line between fixes, or the line that says there is nothing to fix. */
function fixFirstLines(
  { slots, fullReport, coverage }: FixFirstInput,
  paint: Paint,
): readonly string[] {
  const { shown, more } = fixFirst(slots);
  const footer = paint("muted", footerLine(more, fullReport));
  if (slots.length === 0) return [...allClearLines(coverage, paint), footer];
  return [
    "Fix first",
    ...shown.flatMap((s, i) => [...slotLines(s, i, paint), ""]),
    footer,
  ];
}

/** `19 agents · 13 hooks`: what the harness ships, zero counts left out. */
function inventoryLine(inv: AuditReport["inventory"]): string {
  const counts: readonly (readonly [number, string])[] = [
    [inv.skills, "skill(s)"],
    [inv.agents, "agent(s)"],
    [inv.hooks, "hook(s)"],
    [inv.commands, "command(s)"],
  ];
  return [
    ...counts
      .filter(([n]) => n > 0)
      .map(([n, noun]) => `${String(n)} ${pluralizeLabel(n, noun)}`),
    ...(inv.mcp ? ["MCP"] : []),
  ].join(" · ");
}

/** `left …… right`, the right part flush with the screen's edge. */
function spread(left: string, right: string, paintRight: string): string {
  const gap = Math.max(3, WIDTH - left.length - right.length);
  return `${left}${" ".repeat(gap)}${paintRight}`;
}

/** The title with the grade at its right, what the harness ships, and a rule. */
function headLines(
  name: string,
  report: Pick<AuditReport, "score" | "inventory">,
  paint: Paint,
): readonly string[] {
  const s = report.score;
  const title = name;
  const inv = inventoryLine(report.inventory);
  const right =
    s.grade === null ? "not scored" : `${s.grade}  ${String(s.overall)}/100`;
  const tone = s.grade === null ? "muted" : bandTone(s.overall);
  return [
    spread(title, right, paint(tone, right)),
    ...(inv === "" ? [] : [`  ${paint("muted", inv)}`]),
    ...(s.grade === null ? [`  ${notScoredLine(s.notScored)}`] : []),
    ...(s.instructionsOnly ? [`  ${INSTRUCTIONS_ONLY_NOTE}`] : []),
    paint("muted", "─".repeat(WIDTH)),
  ];
}

/**
 * What an uncharged graded ring says, in a stranger's words. Integrity names only
 * the references its checks resolved: more would claim a check that never ran.
 */
function uncharged(p: GradedPrinted, ctx: RowContext): string {
  const clear = `${ctx.paint("good", "✓")} `;
  switch (p.label) {
    case "Integrity":
      return clear + wiringResolved(ctx.scan);
    case "Safety":
      return safetyRisk(ctx) ?? clear + safetyClear(ctx.scan);
  }
}

/** The free findings under which the Safety ring may not say "safe". */
function safetyRisk({ scan, paint }: RowContext): string | null {
  const unasked = unaskedTrifecta(scan).length;
  if (unasked > 0)
    return `${paint("warn", "⚠")} ${row.phraseText(row.SAFETY_UNASKED, unasked)}`;
  const partly = partlyApproved(scan).length;
  return partly === 0
    ? null
    : paint("muted", `○ ${row.phraseText(row.SAFETY_PARTLY_APPROVED, partly)}`);
}

/** What a Safety ring with no such finding may claim, given what the scan still saw. */
function safetyClear(scan: GradedView<ScanReport>): string {
  if (reportedTrifecta(scan).length > 0) return row.SAFETY_NOTHING_UNASKED;
  return uncheckedHooks(scan) === null
    ? row.SAFETY_ALL_CLEAR
    : row.SAFETY_ALL_CLEAR_CHECKED;
}

/** What a ring row needs beyond the ring: the scan, the inventory, the paint. */
interface RowContext {
  readonly scan: GradedView<ScanReport>;
  readonly inventory: AuditReport["inventory"];
  readonly paint: Paint;
}

/** The charged status: the costliest row, said plainly, or the all-clear. */
function chargedStatus(
  p: GradedPrinted,
  top: Deduction | undefined,
  ctx: RowContext,
): string {
  const paint = ctx.paint;
  if (top === undefined) return uncharged(p, ctx);
  const ok = (printedBandScore(p) ?? 0) >= 70;
  const glyph = paint(ok ? "warn" : "bad", ok ? "⚠" : "✗");
  return `${glyph} ${row.phraseText(top.row, top.count)}`;
}

/** A graded ring's status phrase: n/a, clean, or its costliest problem. */
function gradedStatus(p: GradedPrinted, ctx: RowContext): string {
  if (p.members.some((c) => c.notMeasured === true))
    return ctx.paint("muted", "○ not measured: nothing declared to check");
  if (p.score === null)
    return ctx.paint("muted", p.members[0]?.findings[0] ?? "nothing to assess");
  const rings = ringDeductions(ctx.scan);
  const charged = costliestFirst(
    GRADED_RINGS.filter((k) => p.members.some((c) => c.key === k)).flatMap(
      (k) => rings[k],
    ),
  );
  return chargedStatus(p, charged[0], ctx);
}

/**
 * `X/T <word>`, or a percentage from four digits on, so the row's width does not
 * grow with the repo: the Tests & evals row stays within the first screen's columns.
 */
function tally(done: number, total: number, word: string): string {
  return total < 1000
    ? `${String(done)}/${String(total)} ${word}`
    : `${String(Math.floor((done / total) * 100))}% ${word}`;
}

/** `X/T tested`, or the bare gap when no honest denominator exists. */
function testedTally(r: GradedView<ScanReport>): string {
  const total = r.evaluable;
  const gap = r.untestedHarness ?? r.untested;
  // `evaluable` counts what an eval could reach; a repo whose untested surfaces fall
  // outside it has no honest denominator, so it gets the bare gap instead of "0/0".
  if (total >= gap && total > 0) return tally(total - gap, total, "tested");
  return gap > 0 ? `${String(gap)} untested` : "all tested";
}

/**
 * The tally, with the Tested ring's placement-only caveat (audit-score.ts)
 * when no run is on record: a test found beside a file, never seen to run.
 */
function testedText(c: CategoryScore, r: GradedView<ScanReport>): string {
  if (c.score === null)
    return uncheckedHooks(r) === null
      ? "nothing to test"
      : "hooks not measured";
  const ev = r.coverageEvidence;
  const placementOnly = ev.executed === 0 && ev.colocated > 0;
  return placementOnly ? `${testedTally(r)}, not run` : testedTally(r);
}

/** `X/T evaluated`, `evals not run`, or `evals n/a`: three states kept apart. */
function evaluatedText(c: CategoryScore, r: GradedView<ScanReport>): string {
  if (c.notMeasured === true) return "evals not run";
  if (c.score === null) return "evals n/a";
  const total = r.evaluable ?? 0;
  const gap = r.unevaluated;
  return tally(Math.max(0, total - gap), total, "evaluated");
}

/** The Tests & evals line: a harness test and a real-model eval, out of what could have one. */
function coveragePhrase(
  members: readonly CategoryScore[],
  r: GradedView<ScanReport>,
): string {
  return members
    .map((c) => (c.key === "Tested" ? testedText(c, r) : evaluatedText(c, r)))
    .join(" · ");
}

/** One printed ring as one row: name, number, status, in aligned columns. */
function ringLine(p: PrintedRingScore, ctx: RowContext, paint: Paint): string {
  // Tests & evals grades nothing, so it never takes a band colour: no number, muted, ○.
  if (p.advisory) {
    const phrase = `○ ${coveragePhrase(p.members, ctx.scan)}`;
    return row.ringRow(p.label, row.ADVISORY_NUMBER, paint("muted", phrase));
  }
  const text = p.score === null ? nullNumber(p) : String(p.score);
  const tone = bandTone(printedBandScore(p));
  const num = { text, paint: (t: string) => paint(tone, t) };
  return row.ringRow(p.label, num, gradedStatus(p, ctx));
}

/** What a graded ring with no number prints: an unasked question is not n/a. */
function nullNumber(p: GradedPrinted): string {
  return p.members.some((c) => c.notMeasured === true) ? "–" : "n/a";
}

/** What the first screen is drawn from. */
export interface FirstScreenInput {
  /** The audited directory's name, for the title line. */
  readonly name: string;
  readonly report: Pick<AuditReport, "score" | "inventory">;
  readonly scan: GradedView<ScanReport>;
  /** The scan's alerts (`auditAlertList`): severe ones as lines, the rest counted. */
  readonly alerts: readonly AuditAlert[];
  /** Where the full report is written, for the footer; `null` when none is. */
  readonly fullReport: string | null;
  /** What else the repository holds (`setupLines`); empty when it is one setup. */
  readonly beside?: readonly string[];
}

/** `lines` under a blank one, or nothing. */
const paragraph = (lines: readonly string[]): readonly string[] =>
  lines.length === 0 ? [] : ["", ...lines];

/** The first screen of a plain `audit`, as text. */
export function formatFirstScreen(
  input: FirstScreenInput,
  paint: Paint = plain,
): string {
  const { report, scan, beside = [] } = input;
  const ctx: RowContext = { scan, inventory: report.inventory, paint };
  return [
    ...headLines(input.name, report, paint),
    "",
    ...printedRings(report.score.categories).map((p) =>
      ringLine(p, ctx, paint),
    ),
    ...paragraph(underRingLines(scan, input.alerts, paint)),
    ...paragraph(beside.map((l) => `  ${l}`)),
    "",
    ...fixFirstLines(
      {
        slots: fixSlots(scan, report.score),
        fullReport: input.fullReport,
        coverage: coverageOf(report.score.grade !== null, scan),
      },
      paint,
    ),
  ].join("\n");
}
