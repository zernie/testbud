/**
 * The findings a rule's units inherit from the session they run in, said as ONE
 * for the plugin (#539): the risk is the session's, so it is said and counted
 * once, at no file, whatever the number of units.
 */
import { partition, sortBy, unique } from "remeda";

import type { GradedItem } from "./grade-answer.js";
import { mapNonEmpty, nonEmpty, type NonEmpty } from "./harness-evidence.js";
import type { RuleThatRuns } from "./rule.js";

/** A graded finding that counts. */
type Counted = Extract<GradedItem, { readonly kind: "finding" }>;

const isInherited = (i: GradedItem): i is Counted =>
  i.kind === "finding" && i.found.inherited !== undefined;

/** The harnesses of several findings, each once, by name. */
const harnessesIn = ([first, ...rest]: NonEmpty<Counted>): NonEmpty<string> =>
  sortBy(
    unique([
      ...first.found.harnesses,
      ...rest.flatMap((f) => f.found.harnesses),
    ]),
    (name) => name,
  );

/** `said`, with its inherited findings as one; as it is for a rule with no such words. */
export function inheritedAsOne(
  say: RuleThatRuns<"per-plugin">["inherited"],
  said: readonly GradedItem[],
): readonly GradedItem[] {
  const [inherited, own] = partition(said, isInherited);
  const all = nonEmpty(inherited);
  if (say === undefined || all === undefined) return said;
  return [
    {
      kind: "repository",
      message: say(mapNonEmpty(all, (i) => i.found)),
      harnesses: harnessesIn(all),
      sev: all.some((i) => i.sev === "error") ? "error" : "warn",
    },
    ...own,
  ];
}
