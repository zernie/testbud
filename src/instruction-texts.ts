/**
 * The instruction files and skills a run checks (`RepoFacts.instructionFiles`):
 * each with its text, the spec behind it, and what its testbud marks point at.
 * A mark is looked up when a rule asks, from the folder of the file it is in.
 */
import { posix } from "node:path";

import { validateCommandRef, validateFileRef } from "./core/compile.js";
import { DEFAULT_INSTRUCTION_TARGETS } from "./core/dialect.js";
import type { EnforceGate } from "./core/enforce-gate.js";
import type { FileView } from "./core/file-view.js";
import { parseInlineRules } from "./core/inline.js";
import { INSTRUCTIONS } from "./core/instruction-kind.js";
import {
  findIntegrityHeader,
  instructionSpecState,
  specFileInStamp,
} from "./core/integrity-header.js";
import { SESSION_SKILL_FILE } from "./core/layout.js";
import {
  mcpRefMessage,
  parseMcpRefs,
  triageMcpRefs,
  type McpRef,
  type McpRefTriage,
} from "./core/mcp.js";
import { symbolRefs, verifySymbolRefs } from "./core/refs.js";
import type { CheckedMark, InstructionText } from "./core/repo-facts.js";
import type { DeclaredMcp } from "./mcp-declared.js";
import type { RepoSource } from "./repo-source.js";

type Mark = ReturnType<InstructionText["marks"]>[number];
type Source = Readonly<
  Pick<RepoSource, "view" | "instructionFiles" | "owesSpec" | "linterRule">
>;

/** A mark that resolves, unless there is a reason it does not. */
const looked = (
  line: number,
  names: string,
  why: string | undefined,
): CheckedMark =>
  why === undefined
    ? { kind: "resolves", line, names }
    : { kind: "dead", line, names, why };

/** A mark on a linter rule, as the linter answers for it. */
function ruleMark(line: number, names: string, gate: EnforceGate): CheckedMark {
  switch (gate.kind) {
    case "pass":
      return { kind: "resolves", line, names };
    case "fail":
      return { kind: "dead", line, names, why: gate.message };
    case "unchecked":
      return { kind: "not-checked", line, names, why: gate.message };
  }
}

/** Each comment mark of a text in `folder`: what does not parse, then rules, files, commands. */
function commentMarks(
  text: string,
  folder: string,
  linterRule: RepoSource["linterRule"],
): readonly Mark[] {
  const { rules, files, commands, errors } = parseInlineRules(text);
  return [
    ...errors.map((e): Mark => {
      return { to: null, ...looked(e.line, e.raw, e.message) };
    }),
    ...rules.map(({ linterRule: name, line }): Mark => {
      return { to: "rule", ...ruleMark(line, name, linterRule(name)) };
    }),
    ...files.map(({ path, line }): Mark => {
      const why = validateFileRef(path, folder)?.message;
      return { to: "file", ...looked(line, path, why) };
    }),
    ...commands.map(({ command, line }): Mark => {
      const why = validateCommandRef(command, folder)?.message;
      return { to: "command", ...looked(line, command, why) };
    }),
  ];
}

/** Each `path.ext#symbol` mark of a text in `folder`. */
export async function symbolMarks(
  text: string,
  folder: string,
): Promise<readonly CheckedMark[]> {
  const broken = await verifySymbolRefs(text, folder);
  return symbolRefs(text).map(({ file, symbol, line }) => {
    const same = broken.find(
      (b) => b.line === line && b.file === file && b.symbol === symbol,
    );
    return looked(line, `${file}#${symbol}`, same?.reason);
  });
}

/** A mark on a tool, which no read can answer for. */
const unasked = ({ line, server, tool }: McpRef, why: string): CheckedMark => ({
  kind: "not-checked",
  line,
  names: `${server}#${tool}`,
  why,
});

/** A mark on a tool, its server looked up among the declared ones. */
function toolMark(t: McpRefTriage, files: readonly string[]): CheckedMark {
  if (t.kind === "needs-live-check")
    return unasked(t.ref, "only its server can answer");
  const { line, server, tool } = t.error;
  return looked(line, `${server}#${tool}`, mcpRefMessage(t.error, files));
}

/** Each mark on a tool of an MCP server, as far as reading the configs tells. */
function toolMarks(text: string, mcp: DeclaredMcp): readonly CheckedMark[] {
  switch (mcp.kind) {
    case "unjudged":
      return [];
    case "malformed": {
      const why = `${mcp.files.join(", ")} does not parse`;
      return parseMcpRefs(text).map((ref) => unasked(ref, why));
    }
    case "declared":
      // TODO(#1755): where no server is declared at all, say so of each mark.
      return mcp.servers.size === 0
        ? []
        : triageMcpRefs(text, mcp.servers).map((t) => toolMark(t, mcp.files));
  }
}

/** What a harness takes a file of this name for. */
function surfaceOf(path: string): InstructionText["surface"] {
  const name = posix.basename(path);
  if (name === SESSION_SKILL_FILE) return "skill";
  return DEFAULT_INSTRUCTION_TARGETS.includes(name) ? "instruction" : "other";
}

const isThere = ({ root, entry }: FileView, path: string): boolean =>
  entry(posix.join(root, path)).kind === "present";

/** Whether a file with no spec should have one. */
function isOwed(
  { owesSpec }: Source,
  path: string,
  text: string,
): "owed" | "not-owed" {
  const surface = surfaceOf(path);
  const byHand =
    instructionSpecState(text, false, INSTRUCTIONS) === "hand-written";
  const asked =
    surface === "skill" || (surface === "instruction" && owesSpec(path, text));
  return byHand && asked ? "owed" : "not-owed";
}

/** The spec behind a file, by its stamp first: a stamp may name one that is not beside it. */
function specOf(
  from: Source,
  path: string,
  text: string,
): InstructionText["spec"] {
  const stamped = specFileInStamp(text);
  if (stamped !== undefined && !isThere(from.view, stamped))
    return { kind: "gone", spec: stamped };
  const has = stamped !== undefined || isThere(from.view, `${path}.spec.ts`);
  return { kind: has ? "present" : isOwed(from, path, text) };
}

/** The spec a file's text comes from: the one beside it, else the one its stamp names. */
const sourceOf = (
  view: FileView,
  path: string,
  text: string,
): string | undefined =>
  isThere(view, `${path}.spec.ts`)
    ? `${path}.spec.ts`
    : findIntegrityHeader(text)?.specFile;

/** One file; nothing where it cannot be read. */
function textAt(
  from: Source,
  path: string,
  mcp: DeclaredMcp,
): readonly InstructionText[] {
  const at = posix.join(from.view.root, path);
  const read = from.view.read(at);
  if (read.kind !== "text") return [];
  const { text } = read;
  const folder = posix.dirname(at);
  return [
    {
      path,
      surface: surfaceOf(path),
      text,
      compiledFrom: sourceOf(from.view, path, text),
      spec: specOf(from, path, text),
      marks: () => commentMarks(text, folder, from.linterRule),
      symbols: () => symbolMarks(text, folder),
      mcpTools: () => toolMarks(text, mcp),
    },
  ];
}

/** The instruction files and skills of a run. */
export const instructionTexts = (
  from: Source,
  mcp: DeclaredMcp,
): readonly InstructionText[] =>
  from.instructionFiles.flatMap((path) => textAt(from, path, mcp));
