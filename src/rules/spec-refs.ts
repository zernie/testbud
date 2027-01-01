/**
 * `spec-refs` — a compiled file whose spec names something that no longer
 * exists. The hash only says the file is unchanged, so the spec is compiled
 * again and what no longer resolves is said at the compiled file.
 * See docs/rules/spec-refs.md.
 */
import { defineRule, type Answer, type RepoFacts } from "../core/rule.js";

type Spec = ReturnType<RepoFacts["specs"]>[number];

const deadIn = async ({ path, target, compiled }: Spec): Promise<Answer> =>
  ((await compiled())?.dead ?? []).map((why) => ({
    kind: "finding",
    path: target,
    subject: target,
    message: `${target}: ${why} (from ${path})`,
  }));

export const specRefs = defineRule({
  id: "spec-refs",
  runs: "once",
  printed: { heading: "Spec reference check", annotated: "no-file" },
  group: "structural",
  bucket: "external-decidable",
  surface: ["instruction"],
  defaultSeverity: "error",
  cure: "edit",
  summary:
    "A compiled instruction file whose spec references a file/script that no longer exists.",
  detector: "compileInstructionFile",
  weights: "free",
  findings: async (repo: Pick<RepoFacts, "specs">) =>
    (await Promise.all(repo.specs().map(deadIn))).flat(),
});
