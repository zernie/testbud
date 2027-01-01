/**
 * `require-instructions-spec` — an instruction file with no spec behind it, or
 * with a header naming a spec that is gone. Whether a file owes a spec (a
 * redirect, a disable marker, a mirror do not) is a fact the run states.
 * See docs/rules/require-instructions-spec.md.
 */
import { handWrittenInstructionRemedy } from "../core/instruction-remedies.js";
import { defineRule, type Answer, type RepoFacts } from "../core/rule.js";

type File = ReturnType<RepoFacts["instructionFiles"]>[number];

const said = ({ path, spec, surface }: File): Answer =>
  spec.kind === "owed" && surface === "instruction"
    ? [
        {
          kind: "finding",
          path,
          line: 1,
          subject: path,
          message: `No spec file found for "${path}". Expected "${path}.spec.ts".\n${handWrittenInstructionRemedy(path)}`,
        },
      ]
    : [];

export const requireInstructionsSpec = defineRule({
  id: "require-instructions-spec",
  runs: "once",
  printed: {
    heading: "Specs of the instruction files and skills",
    annotated: { together: "spec validation failure(s); see lint output" },
    summary: { what: "validation errors", only: "errors" },
  },
  group: "structural",
  bucket: "external-decidable",
  surface: ["instruction"],
  // Off until a repo opts into specs (#766): `lint` checks the file a user
  // hand-edits as it is. `testbud:recommended`, which `init` writes, gates it.
  defaultSeverity: "off",
  cure: { cli: "init" },
  summary: "A .spec.ts exists behind each CLAUDE.md / AGENTS.md.",
  detector: "spec-presence (cli)",
  weights: "free",
  findings: (repo: Pick<RepoFacts, "instructionFiles">) =>
    repo.instructionFiles().flatMap(said),
});
