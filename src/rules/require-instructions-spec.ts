/**
 * `require-instructions-spec` — an instruction file with no spec behind it, or
 * with a header naming a spec that is gone. Whether a file owes a spec (a
 * redirect, a disable marker, a mirror do not) is a fact the run states.
 * See docs/rules/require-instructions-spec.md.
 */
import { handWrittenInstructionRemedy } from "../core/instruction-remedies.js";
import { defineRule, type Answer, type RepoFacts } from "../core/rule.js";

type File = ReturnType<RepoFacts["instructionFiles"]>[number];

/** The two things said of a file: which spec it owes, or which one is gone. */
const about = (path: string, message: string) =>
  ({ kind: "finding", path, subject: path, message }) as const;

const owed = (path: string): Answer[number] => ({
  ...about(
    path,
    `No spec file found for "${path}". Expected "${path}.spec.ts".\n${handWrittenInstructionRemedy(path)}`,
  ),
  line: 1,
});

/** A skill owes its spec to its own rule; a header that lies is said here. */
const said = ({ path, spec, surface }: File): Answer => {
  switch (spec.kind) {
    case "present":
    case "not-owed":
      return [];
    case "owed":
      return surface === "skill" ? [] : [owed(path)];
    case "gone":
      return [
        about(
          path,
          `${path} references "${spec.spec}" but that spec no longer exists.`,
        ),
      ];
  }
};

export const requireInstructionsSpec = defineRule({
  id: "require-instructions-spec",
  runs: "once",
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
