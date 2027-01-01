/**
 * `mark-refs` — a `testbud:enforce`, `testbud:file` or `testbud:cmd` mark in an
 * instruction file names a linter rule that exists and is on, a file that
 * exists, a command that runs. A mark the run could not look at is "not
 * checked", never a pass. A spec-managed file is compiled, so its finding names
 * the spec: that is where the mark is fixed (#974). See docs/rules/mark-refs.md.
 */
import { findIntegrityHeader } from "../core/integrity-header.js";
import { defineRule, type Answer, type RepoFacts } from "../core/rule.js";

type Text = ReturnType<RepoFacts["instructionFiles"]>[number];
type Mark = ReturnType<Text["marks"]>[number];

/** Where the marks of a spec-managed file are fixed; nothing for one by hand. */
function fixedIn({ path, text, spec }: Text): string {
  const from =
    findIntegrityHeader(text)?.specFile ??
    (spec.kind === "present" ? `${path}.spec.ts` : undefined);
  return from === undefined
    ? ""
    : ` (marks compiled from ${from}: fix them there)`;
}

const said = (
  file: Text,
  mark: Mark,
  harnesses: ReturnType<RepoFacts["harnesses"]>,
): Answer[number] => {
  const at = { path: file.path, line: mark.line };
  switch (mark.kind) {
    case "resolves":
      return {
        kind: "holds",
        message: `${file.path}:${String(mark.line)}: ${mark.names}`,
      };
    case "not-checked":
      return { kind: "not-checked", ...at, message: mark.why };
    case "dead":
      return {
        kind: "finding",
        ...at,
        subject: file.path,
        message: `${mark.why}${fixedIn(file)}`,
        harnesses,
      };
  }
};

export const markRefs = defineRule({
  id: "mark-refs",
  runs: "once",
  printed: { heading: "Inline + frontmatter rule verification" },
  group: "structural",
  bucket: "external-decidable",
  surface: ["instruction"],
  defaultSeverity: "error",
  cure: "edit",
  summary:
    "A testbud:enforce, testbud:file or testbud:cmd mark in an instruction file names a linter rule that exists and is on, a file that exists, a command that runs.",
  detector: "verifyMarkdownModeRules",
  weights: "free",
  findings: (repo) => {
    const files = repo.instructionFiles();
    const found = files.flatMap((file) =>
      file.marks().map((mark) => said(file, mark, repo.harnesses())),
    );
    return files.length > 0 && found.length === 0
      ? [
          {
            kind: "n/a",
            message:
              "(no inline testbud:enforce comments or testbud: frontmatter found)",
          },
        ]
      : found;
  },
});
