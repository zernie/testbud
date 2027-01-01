/**
 * `instruction-reference-resolves` — a path an instruction file, a skill, a
 * subagent or a command names in its PROSE (a link, or a path-shaped code
 * span) exists nowhere the reader could look: the agent follows the pointer
 * and gets nothing. Reported where it is written, the file and the 1-based
 * line, by `lint` and `audit` alike.
 *
 * The DETECTOR is core's `deadReferences`, run once by each scan engine over
 * the sources the harness ADAPTER returned (`src/reference-sources.ts`); this
 * module is the POLICY around it. `external-decidable`: whether a path exists
 * is a fact of the file system. Whether a code span IS a path is not, and that
 * judgment is why the rule is in the `experimental` group: off by default,
 * never in the audit score, on at `warn` through `testbud:experimental`: its
 * precision on held-out repositories is 56% (docs/rules/), short of the 90% bar.
 *
 * PARKED THERE until these four are fixed and the precision is measured again.
 * Each reports a path that is fine:
 * TODO(#1538): a box-and-arrow diagram is read as a directory tree.
 * TODO(#1546): a path that exists through a symbolic link is called missing.
 * TODO(#1547): so is one the sentence itself says is not here.
 * TODO(#1682): so is a file of the package the sentence names.
 *
 * A path that exists only under another letter case is its own finding: it
 * opens on macOS and fails on Linux and in CI. See
 * docs/rules/instruction-reference-resolves.md.
 */
import type { DeadReference } from "../core/instruction-references.js";
import { defineRule, type Finding, type ScanInput } from "../core/rule.js";

/** How the reference was written, said where it is not plain: a bare name, a root-anchored span, a tree drawing. */
const WRITTEN: Readonly<Record<DeadReference["via"], string>> = {
  link: "",
  code: "",
  "root-anchored": " (a path from the repository root)",
  "bare-name": " (a bare file name)",
  tree: " (a path in a tree drawing)",
};

/** What is wrong with one reference, in the words a report prints. */
function messageOf(ref: DeadReference): string {
  const named = `names ${ref.token}${WRITTEN[ref.via]}`;
  switch (ref.resolution.kind) {
    case "missing":
      return ref.resolution.moved === undefined
        ? `${named}, which exists nowhere in the repository, so the agent follows it and gets nothing.`
        : `${named}, which does not exist; a file of that name is at ${ref.resolution.moved}, moved?`;
    case "case-mismatch":
      return `${named}, but it is ${ref.resolution.actual}; it opens on a case-insensitive file system (macOS) and not on Linux or in CI.`;
    case "near-miss":
      return `${named}, which no file in the repository is called; ${ref.resolution.similar} is, renamed or a typo?`;
  }
}

/** Every dead reference, located at the line it is written on. */
function findings(scan: ScanInput): readonly Finding[] {
  return scan.deadReferences().map(
    (ref): Finding => ({
      kind: "finding",
      path: ref.from,
      line: ref.line,
      subject: ref.token,
      message: messageOf(ref),
      harnesses: ref.harnesses,
    }),
  );
}

export const instructionReferenceResolves = defineRule({
  id: "instruction-reference-resolves",
  runs: "per-plugin",
  group: "experimental",
  bucket: "external-decidable",
  surface: ["instruction", "skill", "subagent"],
  defaultSeverity: "off",
  cure: "edit",
  summary:
    "A path an instruction file, skill, subagent or command names in its prose (a link, a path-shaped code span) exists in the repository.",
  detector: "deadReferences",
  weights: "free",
  findings,
});
