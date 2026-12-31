/**
 * Structural-health SCORING core: what the findings of a run cost.
 *
 * Pure and NODE-FREE, so the in-browser audit scores with it. It takes a
 * {@link Scored} (every graded rule's findings, and the price table) and NEVER
 * a scan: a count read off the scan would cost a point no finding names a file
 * for. ESLint refuses the import of a scan here (`eslint.config.mjs`), and a raw
 * `ScanReport` is not a `Scored`, so passing one does not compile. What a report
 * says about the scan itself is `./score-report.ts`.
 */
import { sortBy, uniqueBy } from "remeda";

import type { RuleResult, Scored } from "./core/apply-rules.js";
import { classCost, type GradedRingKey, type Price } from "./core/price.js";
import type { AnyFinding } from "./core/finding.js";

export type { GradedRingKey };

/**
 * A 0–100 structural-health score (100 = no structural issues found) with its
 * letter, or neither: nothing testbud checks is not scored, never 0 (#1098).
 * One union, so a score without a grade does not type-check.
 */
export type ScoreAndGrade =
  | { readonly score: number; readonly grade: Grade }
  | { readonly score: null; readonly grade: null };

/** The score with its letter, or the pair of nulls. */
export function withGrade(score: number | null): ScoreAndGrade {
  return score === null
    ? { score: null, grade: null }
    : { score, grade: gradeFor(score) };
}

/** A letter grade. */
export type Grade = "A" | "B" | "C" | "D" | "F";

/** Map a 0–100 structural-health score to its letter grade (A ≥90 … F <60). */
export function gradeFor(score: number): Grade {
  if (score >= 90) return "A";
  if (score >= 80) return "B";
  if (score >= 70) return "C";
  if (score >= 60) return "D";
  return "F";
}

/**
 * The health score a report may NOT exceed while it carries a CONFIDENT BREAKAGE
 * — one point below the healthy band, so a definitively-broken harness can never
 * render as `●` / grade `A`.
 *
 * WHY a cap and not a heavier weight: the score is a SUM of deductions, so one
 * real breakage among many clean surfaces is diluted by its siblings. MEASURED
 * 2026-08-28 on a fixture (10 distinct-description skills + one agent naming a
 * never-available tool): Structure scored **92 with a `●` green dot** while
 * carrying a dead tool contract, and the grade was driven instead by the
 * lethal-trifecta pattern that its price deliberately calls a ding and
 * not a fail. A weight big enough to fix that would cry wolf on a large clean
 * plugin; a cap fixes the reading without touching the arithmetic.
 *
 * The same defect, with higher stakes, is documented in an external 517-skill
 * catalog run of a different scanner: its weighted aggregate returned MEDIUM for
 * a skill carrying THREE HIGH findings, so gating on the aggregate would have
 * admitted exactly the skill the gate existed to stop. That team's conclusion —
 * judge by the worst finding, not the aggregate — is what this encodes.
 */
export const CONFIDENT_BREAKAGE_CAP = 89;

/** The graded rings, in the order the breakdown and the grade line print them. */
export const GRADED_RINGS: readonly GradedRingKey[] = [
  "Truthfulness",
  "Triggering",
  "Structure",
  "Safety",
];

/** The two rings shown and never summed into the headline. */
export type AdvisoryRingKey = "Tested" | "Evaluated";

/** The name a person reads for a group of graded rings. */
export type PrintedGradedLabel = "Integrity" | "Safety";

/** The name a person reads for each printed ring, the advisory one included. */
export type PrintedRingLabel = PrintedGradedLabel | "Tests & evals";

/**
 * One ring as a person reads it: a plain name over the rings it groups. The
 * JSON keeps the six ring keys; only what a person reads is grouped.
 */
export type PrintedRing =
  | {
      readonly label: PrintedGradedLabel;
      readonly keys: readonly GradedRingKey[];
      readonly advisory: false;
    }
  | {
      readonly label: "Tests & evals";
      readonly keys: readonly AdvisoryRingKey[];
      readonly advisory: true;
    };

/**
 * The graded rings as a person reads them, in print order. "Integrity" holds
 * Truthfulness, Structure and Triggering: a missing hook script, a tool name
 * that is never available and a skill whose description cannot route are one
 * fact to a reader, "something you named does not work as named". Safety is
 * its own line, the last graded one. Every human surface (terminal, grade line, PR comment,
 * badges, HTML report, site) reads this; `packages/report-view` keeps a JSON
 * mirror that `score-core.test.ts` holds equal to it.
 */
export const PRINTED_GRADED_RINGS: readonly Extract<
  PrintedRing,
  { readonly advisory: false }
>[] = [
  {
    label: "Integrity",
    keys: ["Truthfulness", "Structure", "Triggering"],
    advisory: false,
  },
  { label: "Safety", keys: ["Safety"], advisory: false },
];

/** The advisory rings as a person reads them: one "Tests & evals" line, never graded. */
export const PRINTED_COVERAGE: Extract<
  PrintedRing,
  { readonly advisory: true }
> = { label: "Tests & evals", keys: ["Tested", "Evaluated"], advisory: true };

/**
 * The printed name of the graded ring that holds `key`: what a renderer or a
 * test names when it means one ring, instead of spelling the name again.
 */
export function printedLabelOf(key: GradedRingKey): PrintedGradedLabel {
  const holder = PRINTED_GRADED_RINGS.find((p) => p.keys.includes(key));
  if (holder === undefined) throw new Error(`no printed ring holds ${key}`);
  return holder.label;
}

/** Every printed ring, in print order: the graded ones, then Tests & evals. */
export const PRINTED_RINGS: readonly PrintedRing[] = [
  ...PRINTED_GRADED_RINGS,
  PRINTED_COVERAGE,
];

/** A priced finding, and the rule that reports it. */
export interface PricedFinding {
  readonly rule: string;
  readonly finding: AnyFinding;
}

/** One row of the grade: every finding of one price, and what they cost. */
export interface Deduction extends Price {
  /** The price's name. */
  readonly id: string;
  /** What it charges for: never empty. */
  readonly found: readonly PricedFinding[];
  /** How many mistakes they are (`Price.repeats`): the count in the label. */
  readonly count: number;
  /** What the row costs the grade, capped at `CLASS_MAX`. */
  readonly cost: number;
}

/** How many mistakes the findings are, as the price counts them. */
function mistakes(price: Price, found: readonly PricedFinding[]): number {
  switch (price.repeats) {
    case "each":
      return found.length;
    case "per-mistake":
      return uniqueBy(found, (f) => f.finding.mistake ?? f).length;
  }
}

/** The findings of `results` that carry this price, with their rule. */
const pricedAt = (
  results: readonly RuleResult[],
  id: string,
): readonly PricedFinding[] =>
  results.flatMap(({ rule, findings }) =>
    findings
      .filter((finding) => finding.price === id)
      .map((finding) => ({ rule, finding })),
  );

const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

/**
 * Every row a run is charged, in the price table's order. The rings, the
 * headline, the cap and the grade line are all read from it, so a point cannot
 * be charged in one place and missing from another.
 *
 * NB never priced, on purpose: an agent that inherits all tools (no `tools:`
 * line) is ADVISORY — omitting the line is a near-universal, legitimate
 * authoring style (a measured OSS sweep of 122 real plugins found 109 whose ONLY
 * finding was this). Untested surfaces are a hardening gap, not breakage.
 */
export function reportDeductions(r: Scored): readonly Deduction[] {
  return Object.entries(r.prices).flatMap(([id, price]) => {
    const found = pricedAt(r.findings, id);
    if (found.length === 0) return [];
    const count = mistakes(price, found);
    const cost = classCost(price, count);
    return [{ ...price, id, found, count, cost }];
  });
}

/** The run without this one finding: what the same repository scores once it is fixed. */
export const withoutFinding = <R extends Scored>(
  r: R,
  fixed: AnyFinding,
): R => ({
  ...r,
  findings: r.findings.map((of) => ({
    ...of,
    findings: of.findings.filter((f) => f !== fixed),
  })),
});

/** {@link reportDeductions}, by the ring that owns each row. */
export function ringDeductions(r: Scored): {
  readonly [K in GradedRingKey]: readonly Deduction[];
} {
  const rows = reportDeductions(r);
  const of = (key: GradedRingKey) => rows.filter((d) => d.ring === key);
  return {
    Truthfulness: of("Truthfulness"),
    Triggering: of("Triggering"),
    Structure: of("Structure"),
    Safety: of("Safety"),
  };
}

/** The rows that CAP the headline ({@link Price.caps}). */
export function confidentBreakages(r: Scored): readonly Deduction[] {
  return reportDeductions(r).filter((d) => d.caps);
}

/**
 * Whether the confident-breakage cap applied to the headline. `binds` is the
 * only state that changes the number; the grade line says so.
 */
export type HeadlineCap =
  | { readonly kind: "none" }
  | { readonly kind: "not-binding" }
  | {
      readonly kind: "binds";
      readonly summed: number;
      readonly at: typeof CONFIDENT_BREAKAGE_CAP;
    };

/** The headline and how it was reached. */
export interface Headline {
  /** What the reader sees: `summed`, or the cap when it binds. */
  readonly overall: number;
  /** `100 − Σ(every graded row)`, clamped to [0,100]: the sum of the rings. */
  readonly summed: number;
  readonly cap: HeadlineCap;
}

/**
 * THE headline. The cap applies to the TOTAL only, never to a ring's own
 * number, so the graded rings always add up to `summed`; a ring with a dead
 * surface is marked instead (`deadSurface`), and the grade line names the cap.
 */
export function headline(r: Scored): Headline {
  const { score: summed } = computeIntegrityScore(reportDeductions(r));
  if (confidentBreakages(r).length === 0)
    return { overall: summed, summed, cap: { kind: "none" } };
  if (summed <= CONFIDENT_BREAKAGE_CAP)
    return { overall: summed, summed, cap: { kind: "not-binding" } };
  return {
    overall: CONFIDENT_BREAKAGE_CAP,
    summed,
    cap: { kind: "binds", summed, at: CONFIDENT_BREAKAGE_CAP },
  };
}

/**
 * One printed ring's term in the grade line: the points its rings charged,
 * SUMMED, so the term stays true when the printed number floors at 0.
 */
export interface DerivationTerm {
  readonly ring: PrintedGradedLabel;
  readonly points: number;
}

/** The cap as the grade line needs it: what it cut, to what, and where. */
export interface DerivationCap {
  readonly summed: number;
  readonly at: number;
  readonly deadIn: readonly PrintedGradedLabel[];
}

/**
 * The line under the grade that shows its arithmetic:
 * `= 100 − 18 Integrity − 10 Safety`, plus `= 92, capped at
 * 89 (a dead surface in Integrity)` when the cap binds and `, floored at 0`
 * when the rings charge 100 or more. `null` when nothing is charged.
 */
export function derivationLine(
  terms: readonly DerivationTerm[],
  cap: DerivationCap | undefined,
): string | null {
  const charged = terms.filter((t) => t.points > 0);
  if (charged.length === 0) return null;
  const sumText = [
    "= 100",
    ...charged.map((t) => `− ${String(t.points)} ${t.ring}`),
  ].join(" ");
  if (sum(charged.map((t) => t.points)) >= 100)
    return `${sumText}, floored at 0`;
  if (cap === undefined) return sumText;
  return (
    `${sumText} = ${String(cap.summed)}, capped at ${String(cap.at)} ` +
    `(a dead surface in ${cap.deadIn.join(" and ")})`
  );
}

/** {@link derivationLine} straight from a report, for a surface with no rings. */
export function headlineDerivation(r: Scored): string | null {
  const rings = ringDeductions(r);
  const h = headline(r);
  const charge = (k: GradedRingKey): number =>
    100 - computeIntegrityScore(rings[k]).score;
  return derivationLine(
    PRINTED_GRADED_RINGS.map((p) => ({
      ring: p.label,
      points: sum(p.keys.map(charge)),
    })),
    h.cap.kind === "binds"
      ? {
          summed: h.cap.summed,
          at: h.cap.at,
          deadIn: PRINTED_GRADED_RINGS.filter((p) =>
            p.keys.some((k) => rings[k].some((d) => d.caps)),
          ).map((p) => p.label),
        }
      : undefined,
  );
}

/**
 * Costliest first; on equal cost the heavier price first. The ONE ranking the
 * verdict's headline and a ring's finding order share, so the report's headline
 * and the first item under it name the same finding.
 */
export const costliestFirst = (
  rows: readonly Deduction[],
): readonly Deduction[] =>
  sortBy(rows, [(d) => d.cost, "desc"], [(d) => d.points, "desc"]);

/**
 * The ONE "N label" renderer, for every surface that prints a deduction: the
 * count, and the label with its `(s)` resolved against it.
 */
export function deductionLine(d: Deduction): string {
  return `${String(d.count)} ${pluralizeLabel(d.count, d.label)}`;
}

/** Resolve the terse "thing(s)" plural placeholder against a count:
 * n===1 drops the "(s)" ("1 tool"); otherwise it becomes "s" ("3 tools"). */
export function pluralizeLabel(n: number, label: string): string {
  return label.replace(/\(s\)/g, n === 1 ? "" : "s");
}

/**
 * THE shared integrity score — `100 − Σ(all graded penalties)`, clamped to
 * [0,100]. Both the leaderboard's single health number AND the audit's headline
 * overall read this, so the two can never disagree (the summed model is the
 * honest one — averaging rings would dilute a real problem). Returns the score
 * plus the per-item deductions so callers render their own issue/finding lists.
 */
export function computeIntegrityScore(deductions: readonly Deduction[]): {
  score: number;
  penalty: number;
} {
  const penalty = sum(deductions.map((d) => d.cost));
  return { score: Math.max(0, 100 - penalty), penalty };
}
