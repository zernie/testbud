/**
 * `unmarked-refs` — right after the agent edits an instruction file: a linter
 * rule named in it without a mark, and a `testbud:symbol` mark that does not
 * resolve. It never runs in `lint`; the hook makes it a note to the agent at
 * `warn` and a block at `error`. See docs/rules/unmarked-refs.md.
 */
import { defineRule, type Answer, type EditedFile } from "../core/rule.js";

const unmarked = (text: string): string =>
  `\`${text}\` is an unmarked linter-rule ` +
  `reference — mark it as \`enforce("${text}")\` (typed spec) or ` +
  `\`<!-- testbud:enforce ${text} -->\` (markdown) so lint can verify ` +
  `it exists and is enabled, or add <!-- testbud:ignore --> if it is prose`;

type Mark = Awaited<ReturnType<EditedFile["symbols"]>>[number];

const at = (
  { path, harnesses }: EditedFile,
  line: number,
  message: string,
) => ({
  kind: "finding" as const,
  path,
  line,
  subject: path,
  message,
  harnesses,
});

/** What one `testbud:symbol` mark leaves to say. */
function brokenMark(edit: EditedFile, mark: Mark): Answer {
  if (mark.kind === "resolves") return [];
  if (mark.kind === "dead") return [at(edit, mark.line, mark.why)];
  const { line, why } = mark;
  return [{ kind: "not-checked", path: edit.path, line, message: why }];
}

export const unmarkedRefs = defineRule({
  id: "unmarked-refs",
  runs: "on-edit",
  group: "nudge",
  bucket: "heuristic-behavioral",
  surface: ["instruction"],
  defaultSeverity: "warn",
  cure: "edit",
  summary: "Code-shaped refs in an instruction file are marked (verifiable).",
  detector: "collectRefIssues",
  weights: "free",
  findings: async (edit): Promise<Answer> => [
    ...(await edit.symbols()).flatMap((mark) => brokenMark(edit, mark)),
    ...edit.unmarked().map((ref) => at(edit, ref.line, unmarked(ref.text))),
  ],
});
