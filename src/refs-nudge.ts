/**
 * What the agent is told of the instruction file it has just edited: the file as
 * the rules asked on an edit read it, and their answer as the words of a hook.
 */
import { NO_NUDGE, type EditNudge } from "./core/edit-hook.js";
import { unmarkedCodeRefs } from "./core/refs.js";
import type { EditedFile } from "./core/rule.js";
import type { RuleRun } from "./core/rule-run.js";
import { symbolMarks } from "./instruction-texts.js";

/** An edited file; its marks are looked up from `folder`, the one it is in. */
export const editedText = (
  path: string,
  text: string,
  folder: string,
): EditedFile => ({
  path,
  text,
  symbols: () => symbolMarks(text, folder),
  unmarked: () => unmarkedCodeRefs(text),
});

type Item = RuleRun["said"][number];

/** One thing to fix, as the agent reads it; nothing of a remark. */
const wordsOf = (item: Item): readonly string[] => {
  switch (item.kind) {
    case "finding":
      return [`line ${String(item.found.line)}: ${item.found.message}`];
    case "not-checked":
      return [`line ${String(item.line)}: ${item.message}`];
    default:
      return [];
  }
};

const isError = (item: Item): boolean =>
  item.kind === "finding" && item.sev === "error";

/** What the rules said of `target`: nothing, a context nudge, or at `error` a block. */
export function refsNudge(target: string, runs: readonly RuleRun[]): EditNudge {
  const said = runs.flatMap((r) => r.said);
  const issues = said.flatMap(wordsOf);
  if (issues.length === 0) return NO_NUDGE;
  if (said.some(isError)) {
    const lines = issues.map((m) => `  ✗ ${m}`).join("\n");
    return {
      kind: "block",
      reason: `testbud: fix the code references in ${target}:\n${lines}`,
    };
  }
  return {
    kind: "context",
    text:
      `testbud: ${target} has reference(s) that won't be verified unless they ` +
      `are testbud marks:\n` +
      issues.map((m) => `  - ${m}`).join("\n") +
      `\nExpress references as marks (\`enforce()\` / \`file()\` / \`cmd()\` / a ` +
      `\`testbud:symbol\` span / an inline \`<!-- testbud:enforce -->\` comment) so ` +
      `\`testbud lint\` can check them — or add \`<!-- testbud:ignore -->\` if it ` +
      `is prose, not a reference.`,
  };
}
