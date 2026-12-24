/**
 * The prompt of the draft step (`./adoptability.ts`): asks a model for the
 * references of one instruction file that a machine can check. Pure.
 */

/** The drafting prompt — reuse the strengthen/adopt-spec mapping intent. */
export function draftPrompt(content: string): string {
  return [
    "You are evaluating whether a coding-agent instruction file's references can be",
    "machine-verified. Read the instruction file and identify every reference to a",
    "CONCRETE, VERIFIABLE artifact:",
    '- a linter rule (kind "enforce", ref like "eslint/no-console" or',
    '  "@typescript-eslint/no-floating-promises") — INCLUDING prose intent you can',
    '  confidently map to a real rule (e.g. "always await promises" ->',
    '  "@typescript-eslint/no-floating-promises", "no console.log" -> "eslint/no-console").',
    '- a file path (kind "file", ref like "src/index.ts").',
    '- an npm script (kind "cmd", ref like "npm run build" or "npm test").',
    '- a directory (kind "dir", ref like "src/components").',
    "",
    'Output ONLY a JSON array of {"kind","ref"} objects — no markdown, no prose. If',
    "none, output []. Do not invent references that aren't grounded in the text.",
    "",
    "Instruction file:",
    "---",
    content,
    "---",
  ].join("\n");
}
