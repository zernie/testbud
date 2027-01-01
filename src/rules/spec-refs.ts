/**
 * `spec-refs` — a compiled file whose spec names something that no longer
 * exists. The hash only says the file is unchanged, so the spec is compiled
 * again and what no longer resolves is said at the compiled file. So is a file
 * whose stamp names a spec that is gone.
 * See docs/rules/spec-refs.md.
 */
import { defineRule, type Answer, type RepoFacts } from "../core/rule.js";

type File = ReturnType<RepoFacts["instructionFiles"]>[number];
type Spec = ReturnType<RepoFacts["specs"]>[number];

const deadIn = async ({ path, target, compiled }: Spec): Promise<Answer> =>
  ((await compiled())?.dead ?? []).map((why) => ({
    kind: "finding",
    path: target,
    subject: target,
    message: `${target}: ${why} (from ${path})`,
  }));

/** A compiled file whose spec is not there: nothing can compile it again. */
const orphaned = ({ path, spec }: File): Answer =>
  spec.kind === "gone"
    ? [
        {
          kind: "finding",
          path,
          subject: path,
          message: `${path} references "${spec.spec}" but that spec no longer exists.`,
        },
      ]
    : [];

export const specRefs = defineRule({
  id: "spec-refs",
  runs: "once",
  printed: {
    heading: "Spec reference check",
    annotated: "no-file",
    summary: { what: "validation errors", only: "errors" },
  },
  group: "structural",
  bucket: "external-decidable",
  surface: ["instruction"],
  defaultSeverity: "error",
  cure: "edit",
  summary:
    "A compiled instruction file whose spec is gone, or references a file/script that no longer exists.",
  detector: "compileInstructionFile",
  weights: "free",
  findings: async (repo: Pick<RepoFacts, "specs" | "instructionFiles">) => [
    ...repo.instructionFiles().flatMap(orphaned),
    ...(await Promise.all(repo.specs().map(deadIn))).flat(),
  ],
});
