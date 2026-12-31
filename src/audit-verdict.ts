/**
 * The audit VERDICT engine — a header sentence + per-recommendation `pointsIfFixed`,
 * both derived by RE-SCORING, never by a hardcoded template with a fake number.
 *
 * The audit scorer ({@link auditScore}) is pure and deterministic: `overall` is
 * `100 − Σ(graded penalties)` (clamped to [0,100]) and the letter grade comes from
 * fixed thresholds (A ≥90 … F <60). Because it's pure, we can answer two "what if"
 * questions by RUNNING it again with a single recommendation's finding removed
 * and diffing the `overall`:
 *
 *   1. `pointsIfFixed` per recommendation — the exact number of overall points the
 *      grade gains if THAT one fix is applied (so a fix card can show `+N pts` and
 *      sort by it). Computed as `overall(report − thisFinding) − overall(report)`.
 *   2. A verdict `sentence` for the report header — e.g. "Two fixes away
 *      from an A." — where the COUNT is the minimal number of fixes whose COMBINED
 *      removal actually crosses the next grade threshold (a real cumulative
 *      re-score), and `pointsToNextGrade` is the real threshold gap.
 *
 * A recommendation IS a finding read aloud (`fixableFindings`), so "the grade
 * without it" removes that very finding (`withoutFinding`), matched by identity.
 *
 * Pure over its inputs (the same pieces `buildAuditReport` already has): no fs, no
 * clock, no model, no mutation of the caller's report.
 *
 * LIMITATION (documented, not fabricated): a priced finding whose rule offers no
 * edit is on no fix list, so it never contributes to `pointsIfFixed` and can
 * make `fixesToNextGrade` null
 * (the gap can't be closed by the deterministic fix list alone) — in which case
 * the verdict leads with the dominant blocking finding instead. The
 * fixes-to-next-grade count uses a greedy largest-delta-first ordering; that is
 * provably minimal when penalties are additive (the common case, away from the
 * score-0 clamp) and a close upper bound otherwise.
 */

import { uncheckedHooks } from "./audit-wiring-claim.js";
import {
  auditScore,
  type AuditScore,
  type ScoredAudit,
} from "./audit-score.js";
import { fixableFindings, type Fixable } from "./optimize.js";
import {
  costliestFirst,
  deductionLine,
  gradeFor,
  reportDeductions,
  ringDeductions,
  GRADED_RINGS,
  type Deduction,
  pluralizeLabel,
  withoutFinding,
} from "./score-core.js";
import {
  notScoredLine,
  reportedTrifecta,
  type NotScored,
  type PluginScore,
} from "./score-report.js";
import type { ScanReport } from "./scan.js";
import type { GradedView } from "./core/apply-rules.js";

/**
 * The inputs the verdict needs — exactly the pieces {@link buildAuditReport}
 * already holds. `score` is the authoritative base (`overall` + `grade`) the
 * report displays; `report` is re-scored with a finding removed to diff against
 * it, for each recommendation `optimize` makes of the same report.
 */
export interface VerdictInput {
  /** The graded view: an ungraded group's findings never reach the verdict. */
  readonly report: GradedView<ScanReport>;
  readonly score: AuditScore;
}

/** {@link VerdictInput} once the score is known to have a grade. */
interface ScoredInput extends VerdictInput {
  readonly score: ScoredAudit;
  /** The findings on the fix list, in the order `optimize` recommends them. */
  readonly fixes: readonly Fixable[];
}

/** One recommendation's overall-points gain if its single fix is applied. */
export interface RecommendationPoints {
  /** Index into `optimize(report).recommendations`. */
  readonly index: number;
  /**
   * `overall(report − thisFinding) − overall(report)` — always ≥ 0 (removing a
   * penalty can only raise or hold the score). Can be 0 when the score is clamped
   * at 0 (removing one weight still leaves the penalty ≥ 100).
   */
  readonly pointsIfFixed: number;
}

export interface Verdict {
  /** The header sentence — real numbers from the re-score + grade thresholds. */
  readonly sentence: string;
  /** The sentence's first clause, without the grade letter: the report's headline. */
  readonly headline: string;
  /** The rest of the sentence, for a smaller line under the headline; null when the headline is all of it. */
  readonly detail: string | null;
  /**
   * The ring finding the headline names, exactly as its ring prints it (the
   * ring's first line, since rings and the verdict share one ranking); null when
   * the headline names no finding.
   */
  readonly lead: string | null;
  /** The current letter grade (echoed from the base score). */
  readonly grade: PluginScore["grade"];
  /** Points to the next-higher grade band, or null when already an A. */
  readonly pointsToNextGrade: number | null;
  /**
   * The minimal number of deterministic fixes whose COMBINED removal crosses the
   * next grade threshold (real cumulative re-score, greedy largest-delta-first),
   * or null when the deterministic fix list can't close the gap (non-recommendation
   * penalties dominate) or the grade is already an A.
   */
  readonly fixesToNextGrade: number | null;
  readonly perRecommendation: readonly RecommendationPoints[];
}

// The grade-band FLOORS (A ≥90 … D ≥60; below 60 is F), mirroring gradeFor.
const GRADE_FLOORS = [60, 70, 80, 90] as const;

/** The smallest band floor strictly above `overall`, or null when already an A. */
function nextGradeFloor(overall: number): number | null {
  for (const floor of GRADE_FLOORS) {
    if (overall < floor) return floor;
  }
  return null;
}

const NUMBER_WORDS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
] as const;

/** Small counts read as words ("two"); larger ones fall back to digits. */
function numberWord(n: number): string {
  return n >= 0 && n < NUMBER_WORDS.length ? NUMBER_WORDS[n] : String(n);
}

function capitalize(s: string): string {
  return s.length === 0 ? s : s[0].toUpperCase() + s.slice(1);
}

function fixNoun(n: number): string {
  return n === 1 ? "fix" : "fixes";
}

function article(grade: string): string {
  return grade === "A" ? "an" : "a";
}

/** Re-score `report` with EVERY listed fix's finding removed at once. */
const overallWithout = (
  report: GradedView<ScanReport>,
  fixes: readonly Fixable[],
): number =>
  overallOf(
    fixes.reduce((r, { finding }) => withoutFinding(r, finding), report),
  );

/**
 * The headline of a report re-scored with findings removed. Removing a finding
 * never removes a surface, so a report that was scored stays scored.
 */
function overallOf(report: GradedView<ScanReport>): number {
  const s = auditScore(report);
  /* v8 ignore next -- unreachable: the caller's report was scored, see above */
  return s.grade === null ? 0 : s.overall;
}

/** The costliest row, for the verdict when the fix list can't close the gap. */
const dominantDeduction = (report: GradedView<ScanReport>): Deduction | null =>
  costliestFirst(reportDeductions(report))[0] ?? null;

/**
 * Minimal number of fixes whose COMBINED removal reaches `targetOverall`, applying
 * recommendations largest-`pointsIfFixed`-first (index-asc tie-break) and
 * re-scoring the growing set each step. Provably minimal when penalties are
 * additive (away from the score-0 clamp); a tight upper bound otherwise. Null when
 * removing every recommendation still doesn't reach the target.
 */
function fixesToReach(
  { report, fixes }: ScoredInput,
  perRec: readonly RecommendationPoints[],
  targetOverall: number,
): number | null {
  const order = [...perRec].sort(
    (a, b) => b.pointsIfFixed - a.pointsIfFixed || a.index - b.index,
  );
  const reached = order.findIndex(
    (_, i) =>
      overallWithout(
        report,
        order.slice(0, i + 1).map((p) => fixes[p.index]),
      ) >= targetOverall,
  );
  return reached === -1 ? null : reached + 1;
}

/** Which verdict a report gets: decided once, read by the sentence and the headline. */
type VerdictCase =
  | { readonly k: "unscored"; readonly why: NotScored }
  | { readonly k: "clean" }
  | { readonly k: "a-fixes"; readonly n: number }
  | { readonly k: "a-flagged"; readonly dom: Deduction }
  | { readonly k: "a" }
  | { readonly k: "reach"; readonly fixes: number; readonly next: string }
  | {
      readonly k: "below";
      readonly grade: string;
      readonly points: number;
      readonly next: string;
    }
  | {
      readonly k: "blocked";
      readonly grade: string;
      readonly dom: Deduction;
      readonly next: string;
      readonly gap: BlockedGap;
    };

/**
 * Why the fix list cannot close the gap to the next band. Two facts, so two
 * sentences: with fixes on the list, they fall short; with NONE, "fixing
 * everything testbud can fix" would promise a fix that is not there, beside a
 * report whose every finding says it has none.
 */
type BlockedGap =
  | { readonly kind: "fixes-fall-short" }
  | { readonly kind: "no-fix"; readonly points: number };

/** Nothing to say beside the grade: no unread hook, and no unit shown uncharged. */
const isClean = (report: GradedView<ScanReport>): boolean =>
  uncheckedHooks(report) === null && reportedTrifecta(report).length === 0;

/** The verdict for a report already graded A (nothing blocks the next band). */
function aCase(input: ScoredInput): VerdictCase {
  const { score, fixes, report } = input;
  // Already an A: nothing is BLOCKING the grade — but "A" is not "flawless". Only
  // claim "clean" at a real 100 (zero graded deductions); when graded findings
  // pulled the score below 100, name them so the verdict never contradicts a
  // finding the report shows (the superpowers "92 but structurally clean" bug).
  if (score.overall === 100) return { k: isClean(report) ? "clean" : "a" };
  if (fixes.length > 0) return { k: "a-fixes", n: fixes.length };
  // Graded findings, but no auto-fix maps to them — name the dominant one so an
  // A never reads as flawless while the report shows a real finding.
  const dom = dominantDeduction(report);
  return dom === null ? { k: "a" } : { k: "a-flagged", dom };
}

function verdictCase(
  input: ScoredInput,
  pointsToNextGrade: number | null,
  fixesToNextGrade: number | null,
): VerdictCase {
  const { score, report, fixes } = input;
  if (pointsToNextGrade === null) return aCase(input);
  // The next band's grade is gradeFor(its FLOOR); the floor is base + the gap.
  const next = gradeFor(score.overall + pointsToNextGrade);
  // Reachable by the deterministic fix list: fix-count-forward (the actionable framing).
  if (fixesToNextGrade !== null)
    return { k: "reach", fixes: fixesToNextGrade, next };
  // Not reachable by recommendations alone — lead with the dominant blocking finding.
  const dom = dominantDeduction(report);
  const gap: BlockedGap =
    fixes.length === 0
      ? { kind: "no-fix", points: pointsToNextGrade }
      : { kind: "fixes-fall-short" };
  return dom === null
    ? { k: "below", grade: score.grade, points: pointsToNextGrade, next }
    : { k: "blocked", grade: score.grade, dom, next, gap };
}

/**
 * "fixing everything testbud can fix still leaves it below a B", or, with
 * nothing on the fix list, "nothing on testbud's fix list applies, and a B is
 * 4 points away".
 */
function stillBelow(next: string, gap: BlockedGap): string {
  switch (gap.kind) {
    case "fixes-fall-short":
      return `fixing everything testbud can fix still leaves it below ${article(next)} ${next}`;
    case "no-fix":
      return `nothing on testbud's fix list applies, and ${article(next)} ${next} is ${String(gap.points)} ${gap.points === 1 ? "point" : "points"} away`;
  }
}

/** The verdict for a machine with nothing testbud grades. */
function unscoredSentence(why: NotScored): string {
  return why.kind === "no-surface" && why.elsewhere !== true
    ? "No loadable harness surface, so nothing to grade yet."
    : `Not scored: ${notScoredLine(why)}.`;
}

/** The one-sentence verdict the terminal prints. */
function sentenceOf(c: VerdictCase): string {
  switch (c.k) {
    case "unscored":
      return unscoredSentence(c.why);
    case "clean":
      return "A: clean. Nothing blocking, nothing flagged.";
    case "a-fixes":
      return `A: nothing blocks the grade, and ${numberWord(c.n)} deterministic ${fixNoun(c.n)} would harden it further.`;
    case "a-flagged":
      return `A: nothing blocks the grade, but ${deductionLine(c.dom)} ${c.dom.count === 1 ? "is" : "are"} flagged and worth fixing.`;
    case "a":
      return "A: nothing blocks the grade.";
    case "reach":
      return `${capitalize(numberWord(c.fixes))} ${fixNoun(c.fixes)} away from ${article(c.next)} ${c.next}.`;
    case "below":
      return `${c.grade}: ${String(c.points)} points below ${article(c.next)} ${c.next}.`;
    case "blocked":
      return `${c.grade}: ${deductionLine(c.dom)}; ${stillBelow(c.next, c.gap)}.`;
  }
}

/** A deduction as a headline: its count and label. */
const headlineOf = (d: Deduction): string =>
  `${String(d.count)} ${pluralizeLabel(d.count, d.label)}`;

/** The report's headline (the first clause, no grade letter) and the line under it. */
function partsOf(c: VerdictCase): {
  readonly headline: string;
  readonly detail: string | null;
} {
  switch (c.k) {
    case "a-fixes":
      return {
        headline: "Nothing blocks the grade.",
        detail: `${capitalize(numberWord(c.n))} deterministic ${fixNoun(c.n)} would harden it further.`,
      };
    case "a-flagged":
      return {
        headline: headlineOf(c.dom),
        detail: "Nothing blocks the grade, but they are worth fixing.",
      };
    case "blocked":
      return {
        headline: headlineOf(c.dom),
        detail: `${capitalize(stillBelow(c.next, c.gap))}.`,
      };
    case "clean":
      return {
        headline: "Clean.",
        detail: "Nothing blocking, nothing flagged.",
      };
    case "a":
      return { headline: "Nothing blocks the grade.", detail: null };
    case "below":
      return {
        headline: `${String(c.points)} points below ${article(c.next)} ${c.next}.`,
        detail: null,
      };
    case "unscored":
    case "reach":
      // These sentences carry no grade letter: the headline is the whole sentence.
      return { headline: sentenceOf(c), detail: null };
  }
}

/** The verdict's words: the sentence, the headline and detail, and the line it names. */
function textOf(c: VerdictCase, input: VerdictInput) {
  return { sentence: sentenceOf(c), ...partsOf(c), lead: leadOf(c, input) };
}

/** The ring line the verdict's dominant finding prints as, when it names one. */
function leadOf(c: VerdictCase, input: VerdictInput): string | null {
  if (c.k !== "blocked" && c.k !== "a-flagged") return null;
  const rings = ringDeductions(input.report);
  const key = GRADED_RINGS.find((k) => rings[k].some((d) => d.id === c.dom.id));
  const ring = input.score.categories.find((r) => r.key === key);
  const line = deductionLine(c.dom);
  // A session row folded into its group prints as that group, the ring's first line.
  return ring?.findings.includes(line) === true
    ? line
    : (ring?.findings[0] ?? null);
}

/**
 * Compute the audit verdict + per-recommendation `pointsIfFixed` by re-scoring.
 * Pure and deterministic over its inputs. `perRecommendation` is index-aligned to
 * the recommendations `optimize` makes of the same report.
 */
export function computeVerdict(input: VerdictInput): Verdict {
  const { score } = input;
  return score.grade === null
    ? unscoredVerdict(input, score.notScored)
    : scoredVerdict({
        ...input,
        score,
        fixes: fixableFindings(input.report),
      });
}

/** Nothing testbud checks: no grade, no next band, no fix moves a number. */
function unscoredVerdict(input: VerdictInput, why: NotScored): Verdict {
  const c: VerdictCase = { k: "unscored", why };
  return {
    ...textOf(c, input),
    grade: null,
    pointsToNextGrade: null,
    fixesToNextGrade: null,
    perRecommendation: fixableFindings(input.report).map((_, index) => ({
      index,
      pointsIfFixed: 0,
    })),
  };
}

function scoredVerdict(input: ScoredInput): Verdict {
  const { report, score, fixes } = input;
  const base = score.overall;

  const perRecommendation: RecommendationPoints[] = fixes.map((fix, index) => {
    const after = overallWithout(report, [fix]);
    // Removing a penalty can only raise or hold the score; clamp negatives to 0
    // to defend against any future non-monotonic scorer change.
    return { index, pointsIfFixed: Math.max(0, after - base) };
  });

  const nextFloor = nextGradeFloor(base);
  const pointsToNextGrade = nextFloor === null ? null : nextFloor - base;
  const fixesToNextGrade =
    nextFloor === null
      ? null
      : fixesToReach(input, perRecommendation, nextFloor);

  const c = verdictCase(input, pointsToNextGrade, fixesToNextGrade);

  return {
    ...textOf(c, input),
    grade: score.grade,
    pointsToNextGrade,
    fixesToNextGrade,
    perRecommendation,
  };
}
