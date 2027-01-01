/**
 * `duplicate-rules` — two rules of one spec that say nearly the same thing
 * (compression distance, no model). One finding per pair, at the file the spec
 * compiles to. See docs/rules/duplicate-rules.md.
 */
import { defineRule, type Answer, type RepoFacts } from "../core/rule.js";

type Spec = ReturnType<RepoFacts["specs"]>[number];

const pairsIn = async ({ target, similarRules }: Spec): Promise<Answer> =>
  (await similarRules()).map(({ a, b, distance }) => ({
    kind: "finding",
    path: target,
    subject: target,
    message: `${a}  ↔  ${b}  (distance: ${distance.toFixed(3)})`,
  }));

export const duplicateRules = defineRule({
  id: "duplicate-rules",
  runs: "once",
  printed: { heading: "Duplicate rule detection" },
  group: "nudge",
  bucket: "heuristic-behavioral",
  surface: ["instruction"],
  defaultSeverity: "warn",
  cure: "edit",
  summary:
    "Near-duplicate rules within one spec (NCD similarity): two rules saying the same thing.",
  detector: "findDuplicateRules",
  weights: "free",
  findings: async (repo: Pick<RepoFacts, "specs">): Promise<Answer> => {
    const specs = repo.specs();
    const pairs = (await Promise.all(specs.map(pairsIn))).flat();
    return specs.length > 0 && pairs.length === 0
      ? [{ kind: "holds", message: "No near-duplicate rules detected." }]
      : pairs;
  },
});
