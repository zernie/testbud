/**
 * `mark-refs` — a `testbud:enforce`, `testbud:file` or `testbud:cmd` mark in an
 * instruction file names a linter rule that exists and is on, a file that
 * exists, a command that runs. A mark the run could not look at is "not
 * checked", never a pass. A spec-managed file is compiled, so the line over its
 * marks names the spec: that is where they are fixed (#974). See docs/rules/mark-refs.md.
 */
import { defineRule, type Answer, type RepoFacts } from "../core/rule.js";

type Text = ReturnType<RepoFacts["instructionFiles"]>[number];
type Mark = ReturnType<Text["marks"]>[number];

/** The line over one file's marks: where each is fixed. */
function over({ path, compiledFrom }: Text): Answer[number] {
  const where =
    compiledFrom === undefined
      ? "inline mode"
      : `marks compiled from ${compiledFrom}: fix them there`;
  return { kind: "plain", message: `${path} (${where}):` };
}

function said({ path }: Text, mark: Mark): Answer {
  const at = { path, line: mark.line };
  switch (mark.kind) {
    case "resolves": {
      const message = `${path}:${String(mark.line)}: ${mark.names}`;
      return mark.to === "rule" ? [{ kind: "holds", message }] : [];
    }
    case "not-checked":
      return [{ kind: "not-checked", ...at, message: mark.why }];
    case "dead":
      return [{ kind: "finding", ...at, subject: path, message: mark.why }];
  }
}

/** What one file's marks say, under the line that names it. */
function inFile(file: Text): Answer {
  const marks = file.marks();
  return marks.length === 0
    ? []
    : [over(file), ...marks.flatMap((mark) => said(file, mark))];
}

export const markRefs = defineRule({
  id: "mark-refs",
  runs: "once",
  printed: {
    heading: "Inline + frontmatter rule verification",
    summary: { what: "inline errors", only: "errors" },
  },
  group: "structural",
  bucket: "external-decidable",
  surface: ["instruction"],
  defaultSeverity: "error",
  cure: "edit",
  summary:
    "A testbud:enforce, testbud:file or testbud:cmd mark in an instruction file names a linter rule that exists and is on, a file that exists, a command that runs.",
  detector: "parseInlineRules",
  weights: "free",
  findings: (repo) => {
    const files = repo.instructionFiles();
    const found = files.flatMap(inFile);
    return files.length > 0 && found.length === 0
      ? [{ kind: "n/a", message: "(no inline testbud:enforce comments found)" }]
      : found;
  },
});
