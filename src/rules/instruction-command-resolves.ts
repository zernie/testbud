/**
 * `instruction-command-resolves` — a command an instruction file, a skill or a
 * subagent tells the agent to run (in a code span or a shell block) names a
 * package script, a make target or a project that is not there: the agent runs
 * it and gets an error instead of the step it was told to take. Reported
 * where it is written, the file and the 1-based line, by `lint` and `audit`
 * alike.
 *
 * The DETECTOR is core's `deadCommands`, run here over the two models the scan
 * carries (the documented commands, and what each directory declares); this
 * module is the POLICY around it. `external-decidable`: whether a script or a
 * target is declared is a fact of the repository's files, read without running
 * anything. Whether a code span IS a command for this repository is not, and
 * the rule has no measured precision yet, so it is in the `experimental`
 * group: off by default, never in the audit score. See
 * docs/rules/instruction-command-resolves.md.
 */
import { deadCommands, type CommandProblem } from "../core/command-resolves.js";
import { defineRule, type Finding, type ScanInput } from "../core/rule.js";

/** ` Did you mean x?` when the detector found a near name, else nothing. */
const hintOf = (hint: string | undefined): string =>
  hint === undefined ? "" : ` Did you mean ${hint}?`;

/** The directory as a reader names it. */
const where = (dir: string): string =>
  dir === "" ? "the repository root" : dir;

/** What is missing, in the words a report prints. */
function missingOf(problem: CommandProblem): string {
  switch (problem.kind) {
    case "missing-script":
      return `${problem.manifest} declares no script "${problem.script}".${hintOf(problem.hint)}`;
    case "missing-target":
      return `${problem.makefile} has no target "${problem.target}".${hintOf(problem.hint)}`;
    case "no-makefile":
      return `there is no Makefile in ${where(problem.dir)}.`;
    case "no-project":
      return problem.tool === "dotnet"
        ? `there is no .csproj, .fsproj or .sln in ${where(problem.dir)}.`
        : `there is no Cargo.toml in ${where(problem.dir)} or above it.`;
  }
}

/** Every dead command, located at the line it is written on. */
function findings(scan: ScanInput): readonly Finding[] {
  const { commands, project } = scan.documentedCommands();
  return deadCommands(commands, project).map(
    (cmd): Finding => ({
      kind: "finding",
      path: cmd.from,
      line: cmd.line,
      subject: cmd.text,
      message: `runs \`${cmd.text}\`, but ${missingOf(cmd.problem)}`,
      harnesses: cmd.harnesses,
    }),
  );
}

export const instructionCommandResolves = defineRule({
  id: "instruction-command-resolves",
  runs: "per-plugin",
  group: "experimental",
  bucket: "external-decidable",
  surface: ["instruction", "skill", "subagent"],
  defaultSeverity: "off",
  cure: "edit",
  summary:
    "A command an instruction file, skill or subagent tells the agent to run names a package script, make target or project that exists.",
  detector: "deadCommands",
  weights: "free",
  findings,
});
