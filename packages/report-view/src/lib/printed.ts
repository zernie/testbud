/**
 * The rings grouped as a person reads them: Integrity, Safety, then Tests & evals.
 * Mirror of the CLI's `printedRings` (src/audit-score.ts); the grouping itself
 * is data (`printed-rings.json`), held equal to the CLI's `PRINTED_RINGS` by
 * `src/score-core.test.ts`.
 */
import PRINTED from "../printed-rings.json";
import type { CategoryScore } from "../schema";
import { band, type Band } from "./band";

/** One point below the healthy band — the CLI's `CONFIDENT_BREAKAGE_CAP`. */
const DEAD_SURFACE_CEILING = 89;

/** A graded printed ring: its number is 100 minus what its rings charge. */
export interface GradedGroup {
  readonly label: string;
  readonly advisory: false;
  readonly members: readonly CategoryScore[];
  /** `null` only when every ring it groups is `null`. */
  readonly score: number | null;
  /** Read from the number, held below healthy when a member has a dead surface. */
  readonly band: Band;
}

/** The advisory printed ring: its members, never a number of its own. */
export interface AdvisoryGroup {
  readonly label: string;
  readonly advisory: true;
  readonly members: readonly CategoryScore[];
}

export type PrintedGroup = GradedGroup | AdvisoryGroup;

function graded(label: string, members: readonly CategoryScore[]): GradedGroup {
  const charged = members.reduce((n, c) => n + (100 - (c.score ?? 100)), 0);
  const score = members.every((c) => c.score === null)
    ? null
    : Math.max(0, 100 - charged);
  const dead = members.some((c) => c.deadSurface === true);
  const shown =
    score !== null && dead ? Math.min(score, DEAD_SURFACE_CEILING) : score;
  return { label, advisory: false, members, score, band: band(shown) };
}

/**
 * The printed rings a report's categories make, in print order. A group none of
 * whose rings the report carries is left out.
 */
export function printedGroups(
  categories: readonly CategoryScore[],
): readonly PrintedGroup[] {
  return PRINTED.flatMap((p): PrintedGroup[] => {
    const members = p.keys.flatMap((k) =>
      categories.filter((c) => c.key === k),
    );
    if (members.length === 0) return [];
    if (p.advisory) return [{ label: p.label, advisory: true, members }];
    return [graded(p.label, members)];
  });
}
