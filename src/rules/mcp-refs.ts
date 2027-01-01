/**
 * `mcp-refs` — a `testbud:mcp server#tool` mark in an instruction file names a
 * tool its declared MCP server lists. `lint` never starts a server (#949), so a
 * mark on a declared one is "not checked", one line per file and never a pass.
 * Where a file that declares servers does not parse, no mark can be checked:
 * one finding at that file (#742), and none when no mark is there to check.
 * See docs/rules/mcp-refs.md.
 */
import { hasAtLeast } from "remeda";

import { defineRule, type Answer, type RepoFacts } from "../core/rule.js";

type Text = ReturnType<RepoFacts["instructionFiles"]>[number];

interface Marked {
  readonly path: string;
  readonly marks: ReturnType<Text["mcpTools"]>;
}

/** One line for all of a file's marks that only a live server can answer. */
function leftToLive({ path, marks }: Marked): Answer {
  const lines = marks.flatMap((m) =>
    m.kind === "not-checked" ? [m.line] : [],
  );
  if (!hasAtLeast(lines, 1)) return [];
  const where = lines.length > 1 ? ` (lines ${lines.join(", ")})` : "";
  return [
    {
      kind: "not-checked",
      path,
      line: lines[0],
      message:
        `${String(lines.length)} testbud:mcp mark(s) not checked${where}: ` +
        "lint never starts an MCP server; `testbud audit` checks them live once you allow it.",
    },
  ];
}

function judged(
  file: Marked,
  harnesses: ReturnType<RepoFacts["harnesses"]>,
): Answer {
  const dead: Answer = file.marks.flatMap((m) =>
    m.kind === "dead"
      ? [
          {
            kind: "finding" as const,
            path: file.path,
            line: m.line,
            subject: file.path,
            message: m.why,
            harnesses,
          },
        ]
      : [],
  );
  return [...leftToLive(file), ...dead];
}

export const mcpRefs = defineRule({
  id: "mcp-refs",
  runs: "once",
  printed: { heading: "MCP reference check" },
  group: "structural",
  bucket: "external-decidable",
  surface: ["instruction"],
  defaultSeverity: "error",
  cure: "edit",
  summary:
    "A testbud:mcp server#tool mark in an instruction file names a tool its declared MCP server lists.",
  detector: "verifyMcpRefs",
  weights: "free",
  findings: (repo) => {
    const marked = repo
      .instructionFiles()
      .map(({ path, mcpTools }) => ({ path, marks: mcpTools() }))
      .filter((file) => file.marks.length > 0);
    if (marked.length === 0) return [];
    const unread = repo.unparsedMcpConfigs();
    if (unread.length === 0)
      return marked.flatMap((file) => judged(file, repo.harnesses()));
    const names = marked.map((file) => file.path).join(", ");
    return unread.map((config) => ({
      kind: "finding" as const,
      path: config,
      subject: config,
      message: `The testbud:mcp marks in ${names} were not checked: ${config} does not parse.`,
      harnesses: repo.harnesses(),
    }));
  },
});
