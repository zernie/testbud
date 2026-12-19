/**
 * The rings of the audit PR comment as shields.io badges, under the names a
 * person reads (`PRINTED_RINGS`), and the change against the PR base each
 * one shows. Pure: ring scores in, markdown out.
 * Split from `./audit-pr-summary.ts`, which lays out the rest of the section.
 */
import {
  printedBandScore,
  printedGraded,
  printedRings,
  type CategoryScore,
  type PrintedRingScore,
} from "./audit-score.js";
import { gradeFor } from "./score-core.js";

/**
 * The PR base's ring scores, as its parsed `audit --json` holds them (a key is
 * any string there); `undefined` when there is no base report.
 */
export type BaseRings = readonly {
  readonly key: string;
  readonly score: number | null;
}[];

/** ` ▲`, ` ▼`, or nothing when the two are equal or one is missing. */
export function arrow(before: number | null, after: number | null): string {
  if (before === null || after === null || before === after) return "";
  return after > before ? " ▲" : " ▼";
}

/** `90 → 82 ▼`, `60 → 70 ▲`, or the plain value when nothing moved. */
function change(
  before: number | null,
  after: number | null,
  shown: string,
): string {
  if (before === after) return shown;
  const from = before === null ? "n/a" : String(before);
  return `${from} → ${shown}${arrow(before, after)}`;
}

function scoreText(c: Readonly<CategoryScore>): string {
  if (c.score !== null) return String(c.score);
  return c.notMeasured === true ? "not measured" : "n/a";
}

/** shields.io colours by grade band: the same A–F bands the headline uses. */
const BAND_COLOUR = {
  A: "brightgreen",
  B: "green",
  C: "yellow",
  D: "orange",
  F: "red",
} as const;

/**
 * Text for a shields.io static-badge path segment: `-` and `_` doubled, then
 * URL-encoded, parentheses too, so the markdown image link stays one token.
 */
const shieldsText = (s: string): string =>
  encodeURIComponent(s.replaceAll("-", "--").replaceAll("_", "__"))
    .replaceAll("(", "%28")
    .replaceAll(")", "%29");

/** A badge: the alt text carries the plain value, so a reader without images reads it too. */
function badge(name: string, value: string, colour: string): string {
  return `![${name}: ${value}](https://img.shields.io/badge/${shieldsText(name)}-${shieldsText(value)}-${colour})`;
}

/** A ring's value, with its change against the base ring of the same key. */
function ringValue(
  c: Readonly<CategoryScore>,
  base: BaseRings | undefined,
): string {
  const now = scoreText(c);
  if (base === undefined) return now;
  return change(base.find((b) => b.key === c.key)?.score ?? null, c.score, now);
}

/**
 * One graded printed ring as a coloured badge (`Integrity: 90 → 82 ▼`), its
 * number summed from its rings the way the terminal prints it. An unscored
 * ring is grey; one with a dead surface is coloured by its held band
 * ({@link printedBandScore}), so it never reads healthy.
 */
function gradedBadge(
  p: Extract<PrintedRingScore, { readonly advisory: false }>,
  base: BaseRings | undefined,
): string {
  const now = p.score === null ? "n/a" : String(p.score);
  const before = printedGraded(base ?? []).find((b) => b.label === p.label);
  const value =
    base === undefined ? now : change(before?.score ?? null, p.score, now);
  const band = printedBandScore(p);
  const colour = band === null ? "lightgrey" : BAND_COLOUR[gradeFor(band)];
  return badge(p.label, value, colour);
}

/**
 * Tests & evals as one grey badge: it grades nothing, so it takes no band colour.
 * Its value names each ring it holds, `Tested 19 · Evaluated not measured`.
 */
function coverageBadge(
  p: Extract<PrintedRingScore, { readonly advisory: true }>,
  base: BaseRings | undefined,
): string {
  const value = p.members
    .map((c) => `${c.key} ${ringValue(c, base)}`)
    .join(" · ");
  return badge(`${p.label} (doesn't change your grade)`, value, "lightgrey");
}

/** The graded rings on one line as a person reads them, Tests & evals on the next. */
export function ringBadges(
  categories: readonly CategoryScore[],
  base: BaseRings | undefined,
): readonly string[] {
  const rings = printedRings(categories);
  const graded = rings.flatMap((p) =>
    p.advisory ? [] : [gradedBadge(p, base)],
  );
  const coverage = rings.flatMap((p) =>
    p.advisory ? [coverageBadge(p, base)] : [],
  );
  return [graded.join(" "), "", coverage.join(" ")];
}
