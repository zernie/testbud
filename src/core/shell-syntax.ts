import { createRequire } from "node:module";

import { decodeAnsiC, joinBytes } from "./ansi-c-quoting.js";
// ES module: `require` does not exist; this one keeps the lazy, synchronous load.
const require = createRequire(import.meta.url);

/**
 * The ONE module that loads a shell parser — every Bash reader in core
 * (`bash-effects.ts`, `shell-vars.ts`, `command-files.ts`) parses through it.
 *
 * THE PARSER is `sh-syntax/sync`: the WASM build of mvdan/sh's Go parser, with a
 * synchronous `parse(text)` that returns the AST as JSON and throws on bad
 * input.
 *
 * AN ANTI-CORRUPTION LAYER, on purpose. The classifiers read the Go AST's
 * object shape (`Stmts`, `Cmd`, `Args`, a field that is absent
 * when Go left it nil), and their logic is the thing a hook decision rests on.
 * So rather than rewrite every reader against the JSON shape, {@link parseShell}
 * converts the JSON into that shape once:
 *
 * - keys go camelCase → PascalCase (`stmts` → `Stmts`, `type` → `Type`);
 * - a `null` is DROPPED, so a nil field reads `undefined` as it did before;
 * - a position object (`{ offset, line, column }`) is DROPPED — beware that
 *   `ParamExp.dollar` is one, while `SglQuoted.dollar`/`DblQuoted.dollar` are
 *   the booleans the readers see as `Dollar`;
 * - a node's `start`/`end` byte offsets stay, as `Start`/`End`.
 *
 * LAZY, for the same reason the old parser was: this module sits in the import
 * graph of the compiled-hook runtime, and only a Bash predicate ever parses. The
 * package is required on the FIRST parse and memoized, so a file gate never
 * pays for it — `src/hook-runtime-graph.test.ts` asserts `sh-syntax` is absent
 * from a non-Bash decision's module graph.
 *
 * THE ONE READER OF A WORD, too. The parser hands out a word as raw parts, with
 * its quotes split off and its backslashes kept; {@link readWord} turns them into
 * the text bash passes on. The parts are not in the exported types, so a second
 * reader does not compile (`shell-syntax.test.ts` pins that).
 */

/**
 * A node of the converted shell AST. Every field is optional because one type
 * stands for every node kind; {@link nodeType} says which kind it is. Only the
 * fields a reader in core uses are named; the rest are still present at run
 * time under their PascalCase names. A word's text is not among them: it is
 * read with {@link readWord}.
 */
export interface ShNode {
  /** The node kind: `File`, `Stmt`, `CallExpr`, `Word`, `Lit`, … */
  readonly Type?: string;
  /** Byte offset of the node's first byte in the parsed source. */
  readonly Start?: number;
  /** Byte offset just past the node's last byte. */
  readonly End?: number;
  // File / Block / Subshell
  readonly Stmts?: readonly ShNode[];
  // Stmt
  readonly Cmd?: ShNode;
  readonly Background?: boolean;
  readonly Negated?: boolean;
  readonly Redirs?: readonly ShRedirect[];
  // CallExpr / DeclClause
  readonly Args?: readonly ShWord[];
  /** Leading `NAME=value` env-assignments prefixing a simple command. */
  readonly Assigns?: readonly ShAssign[];
  /** `Assign`: the variable name. */
  readonly Name?: ShName;
  /** `DeclClause`: which declaring keyword it is (`export`, `local`, …). */
  readonly Variant?: ShName;
  // BinaryCmd (and Redirect)
  readonly Op?: number;
  readonly X?: ShNode;
  readonly Y?: ShNode;
  // ParamExp
  readonly Param?: ShName;
  /** The subscript of `${a[…]}`: a word, `@` for every element. */
  readonly Index?: ShWord;
}

/** A name or a number the grammar takes as written: a variable, a keyword, an fd. */
export interface ShName extends ShNode {
  readonly Value?: string;
}

/** A `Word`: one shell word, whose text {@link readWord} reads. */
export interface ShWord extends ShNode {
  readonly Type?: "Word";
}

/** A `Redirect` on a `Stmt`. */
export interface ShRedirect extends ShNode {
  readonly Op: number;
  /** The explicit source fd (`2> f` → a Lit "2"); absent when omitted. */
  readonly N?: ShName;
  /** The redirection target word (`> f` → the word `f`). */
  readonly Word?: ShWord;
}

/** An `Assign` (`NAME=value`), whose `Value` is a word, not a string. */
export interface ShAssign extends ShNode {
  /** The RHS word; absent for a naked `NAME=` (empty value). */
  readonly Value?: ShWord;
}

/** The outcome of parsing a command: the AST, or why it is not shell. */
export type ShellParse =
  // eslint-disable-next-line local/no-hand-rolled-result -- `effect/Result` would load Effect into every compiled Bash hook, and the hook entry may load no package but its lazy parser (src/hook-entry-effects.test.ts)
  | { readonly kind: "ok"; readonly file: ShNode }
  | { readonly kind: "syntax-error"; readonly message: string };

type Json = Readonly<Record<string, unknown>>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

interface ShSyntaxSync {
  readonly parse: (
    text: string,
    options: { readonly keepComments: boolean },
  ) => unknown;
}

// eslint-disable-next-line functional/no-let -- the memo cell of the lazy parser load; written once, on the first parse
let parser: ShSyntaxSync | undefined;

const isParser = (value: unknown): value is ShSyntaxSync =>
  isObject(value) && typeof value.parse === "function";

function load(): ShSyntaxSync {
  if (parser) return parser;
  const loaded: unknown = require("sh-syntax/sync");
  if (!isParser(loaded))
    throw new Error("sh-syntax/sync loaded without a parse() function");
  parser = loaded;
  return loaded;
}

/**
 * Parse `src` as a Bash script. Every throw — the parser's `ParseError`, and the
 * `RangeError` a deeply nested input such as `$(` × 6000 raises — is a
 * `syntax-error`: a command the parser cannot read is undecidable to every
 * caller, never a crash.
 *
 * @param src - the shell source, exactly as the command line holds it.
 */
export function parseShell(src: string): ShellParse {
  // Outside the `try`: a parser that cannot LOAD is a broken install, not an
  // unparsable command, and must not read as one.
  const sh = load();
  try {
    const file = convert(sh.parse(src, { keepComments: false }));
    return isNode(file)
      ? { kind: "ok", file }
      : { kind: "syntax-error", message: "the parser returned no File node" };
  } catch (error) {
    return { kind: "syntax-error", message: messageOf(error) };
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A converted object that names its kind — a node, not a helper record. */
const isNode = (value: unknown): value is ShNode =>
  isObject(value) && typeof value.Type === "string";

/** `{ offset, line, column }`, every one a number: a source position. */
function isPosition(value: unknown): boolean {
  if (!isObject(value)) return false;
  return (
    Object.keys(value).length === 3 &&
    ["offset", "line", "column"].every((k) => typeof value[k] === "number")
  );
}

/** A field the reader shape leaves out: a nil, or a source position. */
const isDropped = (field: unknown): boolean =>
  field === null || isPosition(field);

const pascal = (key: string): string =>
  key.charAt(0).toUpperCase() + key.slice(1);

/** JSON AST → the reader shape: PascalCase keys, no nulls, no positions. */
function convert(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(convert);
  if (!isObject(value)) return value;
  const json = prefixedDeclaration(value) ?? value;
  return Object.fromEntries(
    Object.entries(json)
      .filter(([, field]) => !isDropped(field))
      .map(([key, field]) => [pascal(key), convert(field)]),
  );
}

/** `o[key]` when `o` is an object, else `undefined`. */
const at = (o: unknown, key: string): unknown =>
  isObject(o) ? o[key] : undefined;

const items = (value: unknown): readonly unknown[] =>
  Array.isArray(value) ? value : [];

/**
 * `A=1 export B=2` — a declaring builtin behind a prefix assignment — as the
 * readers have always seen it: a `CallExpr` whose `assigns` hold the prefix and
 * whose `args` are the words `export` `B=2`. The current parser models it as a
 * `DeclClause` carrying the prefix in a new `assigns` field, which would move
 * the prefix from "lasts for one command" to the declaration's own bindings in
 * every reader. Rewritten on the raw JSON, before {@link convert} renames it;
 * `null` for every other node.
 */
function prefixedDeclaration(node: Json): Json | null {
  if (node.type !== "DeclClause" || items(node.assigns).length === 0)
    return null;
  const variant = at(node, "variant");
  return {
    type: "CallExpr",
    start: node.start,
    end: node.end,
    assigns: node.assigns,
    args: [word(variant ? [variant] : []), ...items(node.args).map(argWord)],
  };
}

const word = (parts: readonly unknown[]): Json => ({ type: "Word", parts });
const text = (value: unknown): string =>
  typeof value === "string" ? value : "";
const lit = (value: string): Json => ({ type: "Lit", value });

/**
 * The word a declaration argument is when typed: `B=2` → `Lit("B=2")`, a naked
 * `B` or `-x` → itself. An indexed or array assignment (`B[1]=x`, `B=(1 2)`)
 * becomes an opaque part, which every reader treats as dynamic.
 */
function argWord(assign: unknown): Json {
  if (at(assign, "index") || at(assign, "array"))
    return word([{ type: "ArrayExpr" }]);
  const name = text(at(at(assign, "name"), "value"));
  const value = items(at(at(assign, "value"), "parts"));
  if (at(assign, "naked") === true) return word(name ? [lit(name)] : value);
  return word(joinLit(name + (at(assign, "append") ? "+=" : "="), value));
}

/** `prefix` glued onto the first part when that part is a literal, as the shell lexes it. */
function joinLit(
  prefix: string,
  parts: readonly unknown[],
): readonly unknown[] {
  const [first, ...rest] = parts;
  return at(first, "type") === "Lit"
    ? [lit(prefix + text(at(first, "value"))), ...rest]
    : [lit(prefix), ...parts];
}

/** The node's kind (`"CallExpr"`, `"Lit"`, …), or `""` for no node. */
export function nodeType(node: Readonly<ShNode> | undefined): string {
  return node?.Type ?? "";
}

/**
 * Visit every node under `node` depth-first, in source field order — the
 * semantics of mvdan/sh's `syntax.Walk`: `fn` is called on each TYPED node, and
 * returning `false` skips that node's children. An untyped object on the way
 * (`ParamExp.Exp`, a `Slice`) is descended into without a call.
 *
 * @param node - the root to start from; it is visited first.
 * @param fn - called per node; `false` prunes the subtree below it.
 */
export function walk(node: ShNode, fn: (node: ShNode) => boolean): void {
  visit(node, fn);
}

function visit(value: unknown, fn: (node: ShNode) => boolean): void {
  if (Array.isArray(value)) {
    value.forEach((item) => {
      visit(item, fn);
    });
    return;
  }
  if (!isObject(value)) return;
  if (isNode(value) && !fn(value)) return;
  Object.values(value).forEach((field) => {
    visit(field, fn);
  });
}

// ---------------------------------------------------------------------------
// Reading a word.
// ---------------------------------------------------------------------------

/** One word's text, in the two spellings a reader may need. */
export interface KnownWord {
  /** What bash passes on, after quote removal: `pu\sh`, `'push'`, `$'\x70ush'` → `push`. */
  readonly value: string;
  /**
   * The same word with its quotes off and its backslashes kept. A Windows path
   * typed bare (`\\SERVER\share`) is recognisable only here, so a question about
   * a PATH asks both; a question about what RUNS asks `value` alone.
   */
  readonly written: string;
}

/** One shell word: its text, or that part of it depends on the run. */
export type ShellWord =
  | (KnownWord & { readonly kind: "known" })
  | {
      readonly kind: "unknown";
      /** The value up to the first part that varies: `NAME=` of `NAME=$X`. */
      readonly prefix: string;
    };

/** What a parameter (`$NAME`, `${NAME}`) stands for, or `null` when it varies. */
export type Expand = (name: string) => string | null;

/** `$HOME` is spelled `~`, so one path prefix covers both; nothing else is known. */
const homeAsTilde: Expand = (name) => (name === "HOME" ? "~" : null);

/** What part of a word gives; `complete` is false from the first part that varies. */
interface PartText extends KnownWord {
  readonly complete: boolean;
}

const NO_TEXT: PartText = { value: "", written: "", complete: true };
const VARIES: PartText = { ...NO_TEXT, complete: false };
const same = (t: string): PartText => ({ ...NO_TEXT, value: t, written: t });

/**
 * Read a word the way bash does: quotes removed, backslashes resolved, `$'…'`
 * decoded. A quoted `'~'` or `'$HOME'` is plain text to bash; the first reads
 * here like a bare `~`, which errs toward matching a path.
 *
 * @param word - the word; none reads as unknown.
 * @param expand - what a parameter stands for; by default only `$HOME`, as `~`.
 */
export function readWord(
  word: Readonly<ShWord> | undefined,
  expand: Expand = homeAsTilde,
): ShellWord {
  if (word === undefined) return { kind: "unknown", prefix: "" };
  const read = readParts(word, false, expand);
  const value = joinBytes(read.value);
  return read.complete
    ? { kind: "known", value, written: read.written }
    : { kind: "unknown", prefix: value };
}

function readParts(node: unknown, inQuotes: boolean, expand: Expand): PartText {
  return items(at(node, "Parts")).reduce((acc: PartText, part) => {
    if (!acc.complete) return acc;
    const next = readPart(part, inQuotes, expand);
    return {
      value: acc.value + next.value,
      written: acc.written + next.written,
      complete: next.complete,
    };
  }, NO_TEXT);
}

function readPart(part: unknown, inQuotes: boolean, expand: Expand): PartText {
  const written = text(at(part, "Value"));
  switch (at(part, "Type")) {
    case "Lit":
      return { ...same(written), value: dropBackslashes(written, inQuotes) };
    case "SglQuoted":
      return at(part, "Dollar") === true
        ? { ...same(written), value: decodeAnsiC(written) }
        : same(written);
    case "DblQuoted":
      return readParts(part, true, expand);
    case "ParamExp": {
      const modified = [
        "Exp",
        "Index",
        "Slice",
        "Repl",
        "Excl",
        "Length",
        "Width",
        "Flags",
        "Modifiers",
      ].some((key) => {
        const value = at(part, key);
        return Array.isArray(value) ? value.length > 0 : Boolean(value);
      });
      if (modified) return VARIES;
      return parameterText(text(at(at(part, "Param"), "Value")), expand);
    }
    default:
      return VARIES; // a substitution, arithmetic, an extended glob, an array
  }
}

function parameterText(name: string, expand: Expand): PartText {
  const value = name === "" ? null : expand(name);
  return value === null ? VARIES : same(value);
}

/**
 * Outside quotes a backslash makes the next character literal and goes away; in
 * double quotes it does so only before `$`, `` ` ``, `"`, `\\` and a newline. An
 * escaped newline goes away with it, and a backslash that ends the text stays.
 */
function dropBackslashes(raw: string, inQuotes: boolean): string {
  return raw.replace(inQuotes ? /\\[$`"\\\n]/g : /\\[^]/g, (escaped) =>
    escaped.slice(1).replace("\n", ""),
  );
}

/**
 * Does bash turn this word into words the parser cannot know?
 *
 * Unquoted, a parameter expansion or a command substitution is split on
 * whitespace after it is expanded: `F=-f; git push $F` hands git `-f`, and
 * `F="-f origin"` hands it two words. Inside double quotes the value is ONE
 * word, and it is not split — `"$F"` is how a script passes a path, a message
 * or a branch as data, so it is not counted (else every `cp "$SRC" "$DST"`
 * would count). The exception is `"$@"` and `"${a[@]}"`, which expand to one
 * word per element even when quoted. `$HOME` is read as `~`, and `$((…))`
 * yields digits, so neither counts.
 */
export function splitsWords(word: Readonly<ShWord>): boolean {
  return items(at(word, "Parts")).some((part) => {
    switch (at(part, "Type")) {
      case "CmdSubst":
        return true;
      case "ParamExp":
        return at(at(part, "Param"), "Value") !== "HOME";
      case "DblQuoted":
        return items(at(part, "Parts")).some(expandsToMany);
      default:
        return false;
    }
  });
}

/**
 * Does bash expand this word through pathname or brace expansion (an unquoted
 * `*`, `?`, `[` or brace `{`)? Such a word can become zero or more words at
 * run time, so a value read statically is not the whole operand. Quoted and
 * escaped expansion characters are literal text and do not count.
 */
export function expandsPathname(word: Readonly<ShWord>): boolean {
  return items(at(word, "Parts")).some((part) => {
    if (at(part, "Type") !== "Lit") return false;
    const raw = text(at(part, "Value"));
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === "*" || ch === "?" || ch === "[" || ch === "{") return true;
    }
    return false;
  });
}

/** `$@` or `${a[@]}`: one word per element, quoted or not. */
function expandsToMany(part: unknown): boolean {
  if (at(part, "Type") !== "ParamExp") return false;
  const index = items(at(at(part, "Index"), "Parts"));
  return (
    at(at(part, "Param"), "Value") === "@" ||
    (index.length === 1 && at(index[0], "Value") === "@")
  );
}
