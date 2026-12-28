/** "Did you mean": the rule names closest to one that was not found. */
import { sortBy } from "remeda";

import { editDistance } from "./edit-distance.js";

const LIMIT = 3;
const MAX_DISTANCE = 4;

/** The closest rule names by edit distance, nearest first. */
function closestRuleNames(
  target: string,
  candidates: Iterable<string>,
): readonly string[] {
  const close = [...candidates]
    .map((name) => ({ name, dist: editDistance(target, name) }))
    .filter(({ dist }) => dist <= MAX_DISTANCE);
  return sortBy(close, ({ dist }) => dist)
    .slice(0, LIMIT)
    .map(({ name }) => name);
}

/** ` Did you mean: "eslint/no-console"?`, or nothing when no name is close. */
export function didYouMean(
  linter: string,
  target: string,
  candidates: Iterable<string>,
): string {
  const close = closestRuleNames(target, candidates).map(
    (name) => `"${linter}/${name}"`,
  );
  return close.length > 0 ? ` Did you mean: ${close.join(", ")}?` : "";
}
