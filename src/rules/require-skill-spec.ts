/**
 * `require-skill-spec` — a SKILL.md with no spec behind it. Off by default:
 * most skills are rightly hand-written. See docs/rules/require-skill-spec.md.
 */
import { defineRule, type Answer, type RepoFacts } from "../core/rule.js";

type File = ReturnType<RepoFacts["instructionFiles"]>[number];

const said = ({ path, spec, surface }: File): Answer =>
  spec.kind === "owed" && surface === "skill"
    ? [
        {
          kind: "finding",
          path,
          line: 1,
          subject: path,
          message: `No spec file found for "${path}". Expected "${path}.spec.ts".`,
        },
      ]
    : [];

export const requireSkillSpec = defineRule({
  id: "require-skill-spec",
  runs: "once",
  printed: {
    heading: "Specs of the instruction files and skills",
    annotated: { together: "spec validation failure(s); see lint output" },
    summary: { what: "validation errors", only: "errors" },
  },
  // Off by default and curable only through `experimental_skill`, so it
  // never gates: `nudge`, beside `hand-written-hook`.
  group: "nudge",
  bucket: "external-decidable",
  surface: ["skill"],
  defaultSeverity: "off",
  cure: { export: "experimental_skill" },
  summary: "A .spec.ts exists behind each skill (opt-in).",
  detector: "spec-presence (cli)",
  weights: "free",
  findings: (repo: Pick<RepoFacts, "instructionFiles">) =>
    repo.instructionFiles().flatMap(said),
});
