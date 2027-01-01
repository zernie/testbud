/**
 * `symbol-refs` — a `testbud:symbol path.ext#symbol` mark in an instruction file
 * names a file that exists and defines that symbol. A file whose grammar did not
 * load is "not checked", never a verdict. See docs/rules/symbol-refs.md.
 */
import { defineRule, type Answer } from "../core/rule.js";

export const symbolRefs = defineRule({
  id: "symbol-refs",
  runs: "once",
  printed: {
    heading: "Symbol reference check",
    summary: { what: "broken symbol refs", only: "errors" },
  },
  group: "structural",
  bucket: "external-decidable",
  surface: ["instruction"],
  defaultSeverity: "error",
  cure: "edit",
  summary:
    "A file-qualified symbol reference (path.ext#symbol) in an instruction file names a file that defines that symbol.",
  detector: "verifySymbolRefs",
  weights: "free",
  findings: async (repo): Promise<Answer> => {
    const files = await Promise.all(
      repo.instructionFiles().map(async ({ path, symbols }) => ({
        path,
        marks: await symbols(),
      })),
    );
    return files.flatMap(({ path, marks }) =>
      marks.flatMap((mark): Answer => {
        if (mark.kind === "resolves") return [];
        const at = { path, line: mark.line };
        return mark.kind === "not-checked"
          ? [{ kind: "not-checked", ...at, message: mark.why }]
          : [
              {
                kind: "finding",
                ...at,
                subject: path,
                message: mark.why,
              },
            ];
      }),
    );
  },
});
