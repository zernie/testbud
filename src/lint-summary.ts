/**
 * What the one line of `lint --summary` counts: the findings of the rules that
 * have words for them (`printed.summary`), one count per words. Pure, and the
 * same for every rule.
 */
import { groupBy, isDefined } from "remeda";

import type { RuleSpec } from "./core/rule.js";
import { countOf, type PrintedFinding } from "./lint-findings.js";

/** One count of the line: how many, and what they are. */
export type SummaryPart = readonly [count: number, what: string];

/** What the rules found, by the words of each, in the order of the set. */
export const summaryOfRules = (
  rules: readonly RuleSpec[],
  found: readonly PrintedFinding[],
): readonly SummaryPart[] => {
  const counted = rules.flatMap(({ id, printed }) =>
    isDefined(printed?.summary) ? [{ id, ...printed.summary }] : [],
  );
  return Object.values(groupBy(counted, ({ what }) => what)).map((same) => [
    countOf(
      found,
      same.map(({ id }) => id),
      same[0].only === "errors" ? ["error"] : undefined,
    ),
    same[0].what,
  ]);
};

/** The counts as words; those of nothing are left out. */
export const summaryWords = (
  parts: readonly SummaryPart[],
): readonly string[] =>
  parts.flatMap(([count, what]) =>
    count > 0 ? [`${String(count)} ${what}`] : [],
  );
