/**
 * `duplicate-rules` — two rules of one spec that say nearly the same thing
 * (compression distance, no model). One finding per pair, at the file the spec
 * compiles to. See docs/rules/duplicate-rules.md.
 */
import { NEAR_DUPLICATE } from "../core/repo-facts.js";
import { defineRule, type Answer, type RepoFacts } from "../core/rule.js";

type Spec = ReturnType<RepoFacts["specs"]>[number];

const WHAT = {
  kind: "plain",
  message: `Found near-duplicate rules (NCD < ${String(NEAR_DUPLICATE)}):`,
  beside: "findings",
} as const;
const CURE = {
  kind: "plain",
  message: "Consider merging or rewording.",
  beside: "findings",
} as const;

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
  printed: {
    heading: "Duplicate rule detection",
    atMost: 5,
    annotated: {
      together: "near-duplicate rule pair(s) detected; consider merging",
    },
    summary: { what: "duplicates" },
  },
  group: "nudge",
  bucket: "heuristic-behavioral",
  surface: ["instruction"],
  defaultSeverity: "warn",
  cure: "edit",
  summary:
    "Near-duplicate rules within one spec (NCD similarity): two rules saying the same thing.",
  detector: "findSimilarRules",
  weights: "free",
  findings: async (repo: Pick<RepoFacts, "specs">): Promise<Answer> => {
    const specs = repo.specs().filter(({ asked }) => asked);
    const pairs = (await Promise.all(specs.map(pairsIn))).flat();
    if (specs.length === 0) return [];
    return pairs.length === 0
      ? [{ kind: "holds", message: "No near-duplicate rules detected." }]
      : [WHAT, ...pairs, CURE];
  },
});
