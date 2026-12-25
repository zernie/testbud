/**
 * The COMMANDS an instruction file, a skill or a subagent tells the agent to
 * run: a model of what its prose says, read by the command-resolves detector
 * (`./command-resolves.ts`) and by nothing that executes. Pure: the sources are
 * handed in, and nothing here names a harness, a file name or a rule.
 *
 * WHERE A COMMAND IS. Only code: an inline code span, and a fenced block whose
 * language is a shell (`sh`, `bash`, `shell`, `zsh`). A `console` block and a
 * block with no language are transcripts, so only their `$ ` lines are
 * commands. Bold text, quotes and plain prose are never read. The markdown is
 * markdown-it's (`./markdown.ts`), the shell is mvdan/sh's (`./shell-syntax.ts`):
 * a span that does not parse as shell is not a command, and is skipped.
 *
 * WHERE IT RUNS. A literal `cd <dir>` before it (in an `&&` chain, or on an
 * earlier line of the same block) moves it; any other `cd` (a variable, `-`,
 * `~`, an absolute path) makes its directory unknown, and the command is
 * dropped rather than guessed. The author names no base, so both the file's
 * own folder and the repository root are candidates, each joined with the
 * `cd`: the detector calls a command dead only when it fails from every one.
 * Whether a `cd` placed it is kept (`movedByCd`): a missing project file is
 * a finding only where the code itself names the folder; without one, the
 * folders the prose of its section names are kept apart (`named`), to clear
 * it, never to fault it. A command with no
 * `cd` of its own that repeats the text of an earlier one a `cd` placed, in
 * the same file, runs where that one did.
 */
import { sortBy, uniqueBy } from "remeda";

import type { DirListing } from "./instruction-imports.js";
import { dirOf } from "./kept-out.js";
import {
  fencedSnippets,
  inlineSnippets,
  silencedLines,
} from "./code-snippets.js";
import { foldersNear } from "./named-folders.js";
import {
  nodeType,
  parseShell,
  type ShNode,
  type ShWord,
} from "./shell-syntax.js";

/** One file whose code is read. */
export interface CommandSource {
  /** Repo-relative path of the file. */
  readonly path: string;
  readonly text: string;
}

/** One word of a command: its text when it is literal, else only that it varies. */
export type CommandWord =
  | { readonly kind: "literal"; readonly text: string }
  | { readonly kind: "dynamic" };

/** A command the prose tells the agent to run. */
export interface DocumentedCommand {
  /** Repo-relative path of the file that says it. */
  readonly from: string;
  /** 1-based line of the command in that file. */
  readonly line: number;
  /** The command as written, without the `cd` that moves it. */
  readonly text: string;
  readonly argv: readonly CommandWord[];
  /**
   * Repo-relative directories it may run from (`""` is the root): the file's
   * own folder first, then the root, each joined with the `cd` path before
   * it, then each joined with the last `cd` alone.
   */
  readonly cwds: readonly string[];
  /**
   * Whether a literal `cd` before it (in its `&&` chain or on an earlier line
   * of its block) named where it runs. Without one the author named no folder
   * in code, so a folder named in the prose may be meant.
   */
  readonly movedByCd: boolean;
  /**
   * Folders the prose names around it (its section's headings and the prose
   * under them, `./named-folders.ts`), for a command no `cd` placed: tried
   * only to clear it, never to fault it. Empty after a `cd`.
   */
  readonly named: readonly string[];
}

/** Where a command runs, relative to its candidate base: known, or not. */
type Cwd =
  | {
      readonly kind: "known";
      readonly dir: string;
      /** The last `cd`'s own target, as if it were the first: see {@link Call.alone}. */
      readonly alone: string;
    }
  | { readonly kind: "unknown" };

const START: Cwd = { kind: "known", dir: "", alone: "" };

/**
 * A snippet's text by the parser's offsets, which count UTF-8 BYTES: a
 * string index would drift after the first non-ASCII character (`✅`).
 */
interface Source {
  readonly slice: (start: number, end?: number) => string;
}

function sourceOf(code: string): Source {
  const bytes = new TextEncoder().encode(code);
  const decoder = new TextDecoder();
  return { slice: (start, end) => decoder.decode(bytes.subarray(start, end)) };
}

/** A command found in one snippet, before it is placed in its file. */
interface Call {
  /** The 0-based line of the snippet it starts on. */
  readonly row: number;
  readonly text: string;
  readonly argv: readonly CommandWord[];
  readonly cwd: string;
  /**
   * The last `cd`'s target alone. A block that opens a second terminal
   * ("# Terminal 2", then `cd web`) starts from the base again, so a second
   * `cd` is tried both ways.
   */
  readonly alone: string;
}

/** What reading a statement gives: its commands, and where the next one runs. */
interface Read {
  readonly cwd: Cwd;
  readonly calls: readonly Call[];
}

/** One word part's literal text, or `null` when it varies. */
function partText(part: Readonly<ShNode>): string | null {
  switch (nodeType(part)) {
    case "Lit":
    case "SglQuoted":
      return part.Value ?? "";
    case "DblQuoted":
      return wordText({ Parts: part.Parts ?? [] });
    default:
      return null;
  }
}

/** A word's literal text, or `null` when any part of it varies. */
function wordText(word: Readonly<Pick<ShWord, "Parts">>): string | null {
  const parts = word.Parts.map(partText);
  return parts.every((p) => p !== null) ? parts.join("") : null;
}

const wordOf = (word: Readonly<ShWord>): CommandWord => {
  const text = wordText(word);
  return text === null ? { kind: "dynamic" } : { kind: "literal", text };
};

/** The directory a `cd` moves to: a relative literal is known, anything else is not. */
function cdTarget(cwd: Cwd, args: readonly CommandWord[]): Cwd {
  const [target, ...rest] = args;
  if (cwd.kind === "unknown" || target?.kind !== "literal" || rest.length > 0)
    return { kind: "unknown" };
  const t = target.text;
  if (t === "" || t === "-" || t.startsWith("/") || t.startsWith("~"))
    return { kind: "unknown" };
  return {
    kind: "known",
    dir: cwd.dir === "" ? t : `${cwd.dir}/${t}`,
    alone: t,
  };
}

/** A simple command: a `cd` moves the next one, anything else is a call. */
function readCall(node: Readonly<ShNode>, cwd: Cwd, src: Source): Read {
  const argv = (node.Args ?? []).map(wordOf);
  const head = argv.at(0);
  if (head?.kind === "literal" && head.text === "cd")
    return { cwd: cdTarget(cwd, argv.slice(1)), calls: [] };
  if (cwd.kind === "unknown" || head === undefined) return { cwd, calls: [] };
  const start = node.Start ?? 0;
  const row = src.slice(0, start).split("\n").length - 1;
  const text = src.slice(start, node.End);
  return {
    cwd,
    calls: [{ row, text, argv, cwd: cwd.dir, alone: cwd.alone }],
  };
}

/** `&&` (sh-syntax `AndStmt`): the right side runs where the left side left it. */
const AND_OP = 11;

/** A command list: `a && b` carries the left side's `cd` on; `a || b` and `a | b` do not. */
function readBinary(node: Readonly<ShNode>, cwd: Cwd, src: Source): Read {
  const left = readStmt(node.X, cwd, src);
  const right = readStmt(node.Y, node.Op === AND_OP ? left.cwd : cwd, src);
  const calls = [...left.calls, ...right.calls];
  return { cwd: node.Op === AND_OP ? right.cwd : cwd, calls };
}

/** One command node; a compound one other than a list, a block or a subshell is not read. */
function readCmd(node: Readonly<ShNode>, cwd: Cwd, src: Source): Read {
  switch (nodeType(node)) {
    case "CallExpr":
      return readCall(node, cwd, src);
    case "BinaryCmd":
      return readBinary(node, cwd, src);
    case "Block":
      return readStmts(node.Stmts ?? [], cwd, src);
    case "Subshell":
      return { cwd, calls: readStmts(node.Stmts ?? [], cwd, src).calls };
    default:
      // TODO(#383): an `if`, a loop, `time` and a function body hide the calls inside them.
      return { cwd, calls: [] };
  }
}

const readStmt = (
  stmt: Readonly<ShNode> | undefined,
  cwd: Cwd,
  src: Source,
): Read =>
  stmt?.Cmd === undefined ? { cwd, calls: [] } : readCmd(stmt.Cmd, cwd, src);

/** Statements in order, each starting where the one before it left the directory. */
const readStmts = (stmts: readonly ShNode[], cwd: Cwd, src: Source): Read =>
  stmts.reduce<Read>(
    (acc, stmt) => {
      const next = readStmt(stmt, acc.cwd, src);
      return { cwd: next.cwd, calls: [...acc.calls, ...next.calls] };
    },
    { cwd, calls: [] },
  );

/** The calls in `code` parsed as one script, or `null` when it does not parse. */
function callsOfScript(code: string): readonly Call[] | null {
  const parsed = parseShell(code);
  if (parsed.kind === "syntax-error") return null;
  return readStmts(parsed.file.Stmts ?? [], START, sourceOf(code)).calls;
}

/**
 * The calls in a snippet with each 0-based line it starts on. A snippet that
 * does not parse whole is read line by line, and a line that does not parse
 * either is skipped.
 */
function callsOf(code: string): readonly Call[] {
  const whole = callsOfScript(code);
  if (whole !== null) return whole;
  return code
    .split("\n")
    .flatMap((line, row) =>
      (callsOfScript(line) ?? []).map((c) => ({ ...c, row: row + c.row })),
    );
}

/**
 * `rel` read from `base`, with `.` and `..` applied, or `null` when it climbs
 * out of the repository.
 */
function joinUnder(base: string, rel: string): string | null {
  const segments = [...base.split("/"), ...rel.split("/")].filter(
    (s) => s !== "" && s !== ".",
  );
  return (
    segments
      .reduce<readonly string[] | null>((acc, s) => {
        if (acc === null || s !== "..")
          return acc === null ? null : [...acc, s];
        return acc.length === 0 ? null : acc.slice(0, -1);
      }, [])
      ?.join("/") ?? null
  );
}

/**
 * The directories a call in `from` may run from: its folder, then the root,
 * each joined with the `cd` path, then with the last `cd` alone.
 */
function cwdsOf(from: string, cds: readonly string[]): readonly string[] {
  const bases = uniqueBy([dirOf(from), ""], (d) => d);
  return uniqueBy(
    cds.flatMap((cd) =>
      bases.flatMap((b) => {
        const dir = joinUnder(b, cd);
        return dir === null ? [] : [dir];
      }),
    ),
    (d) => d,
  );
}

/** A call with the 1-based line of its file. */
type PlacedCall = Call & { readonly line: number };

/**
 * Calls in line order, each with no `cd` of its own taking the folder of the
 * first earlier call of the same text that a `cd` placed: a block says
 * `cd docs && make coverage`, and the prose after it says "re-run
 * `make coverage`".
 */
function withEarlierCd(calls: readonly PlacedCall[]): readonly PlacedCall[] {
  const sorted = sortBy(calls, (c) => c.line);
  const earlier = (c: PlacedCall, i: number): PlacedCall =>
    sorted.slice(0, i).find((e) => e.cwd !== "" && e.text === c.text) ?? c;
  return sorted.map((c, i) => {
    if (c.cwd !== "") return c;
    const { cwd, alone } = earlier(c, i);
    return { ...c, cwd, alone };
  });
}

/** The command one placed call of `from` makes. */
const commandOf = (
  from: string,
  c: PlacedCall,
  named: readonly string[],
): DocumentedCommand => ({
  from,
  line: c.line,
  text: c.text,
  argv: c.argv,
  cwds: cwdsOf(from, [c.cwd, c.alone]),
  movedByCd: c.cwd !== "",
  named,
});

/** The calls of one file's code whose program is `wanted`, in line order. */
function wantedCalls(
  source: Readonly<CommandSource>,
  wanted: (head: string) => boolean,
): readonly PlacedCall[] {
  const isWanted = (c: Readonly<Call>): boolean => {
    const head = c.argv.at(0);
    return head?.kind === "literal" && wanted(head.text);
  };
  const calls = [
    ...inlineSnippets(source.text),
    ...fencedSnippets(source.text),
  ].flatMap((s) =>
    callsOf(s.code).map((c) => ({ ...c, line: s.line + c.row })),
  );
  return withEarlierCd(calls.filter(isWanted));
}

/** Every command one file's code names, in source order. */
function commandsIn(
  source: Readonly<CommandSource>,
  wanted: (head: string) => boolean,
  list: DirListing,
): readonly DocumentedCommand[] {
  const calls = wantedCalls(source, wanted);
  if (calls.length === 0) return [];
  const silenced = silencedLines(source.text);
  const named = foldersNear(source.text, "section", {
    bases: uniqueBy([dirOf(source.path), ""], (d) => d),
    list,
  });
  return calls
    .map((c) => commandOf(source.path, c, c.cwd === "" ? named(c.line) : []))
    .filter((c) => c.cwds.length > 0 && !silenced(c.line));
}

/**
 * Every command the sources' code tells the agent to run, in source order. A
 * source `excluded` answers for (`.testbudrc.json#exclude`) is not read, and
 * only a command whose program is `wanted` is kept: the model holds what a
 * detector can judge, not every code span that parses as shell.
 *
 * @param sources - the files to read, each once.
 * @param select - whether a repo-relative path is excluded, and whether a command whose first word is this is kept.
 * @param list - the repository's listing, for the folders the prose names.
 */
export function documentedCommands(
  sources: readonly CommandSource[],
  select: CommandSelection,
  list: DirListing,
): readonly DocumentedCommand[] {
  return uniqueBy(
    sources.filter((s) => !select.excluded(s.path)),
    (s) => s.path,
  ).flatMap((s) => commandsIn(s, select.wanted, list));
}

/** Which sources and which commands {@link documentedCommands} reads. */
export interface CommandSelection {
  readonly excluded: (path: string) => boolean;
  readonly wanted: (head: string) => boolean;
}
