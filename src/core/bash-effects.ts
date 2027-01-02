import type { Known } from "./future.js";
import {
  nodeType,
  parseShell,
  expandsPathname,
  readWord,
  splitsWords,
  walk,
  type KnownWord,
  type ShNode,
  type ShRedirect,
  type ShWord,
} from "./shell-syntax.js";
/**
 * Deterministic, no-LLM Bash effect classifier.
 *
 * Classifies a Bash command string into a three-way verdict:
 *
 *   "read-only"      — proven: every leaf command head is in the read-only
 *                      catalog, no output redirection, no dynamic/residue node.
 *   "side-effecting" — at least one leaf is provably effecting (unknown head
 *                      outside the catalog, effecting flag, output redirection).
 *   "undecidable"    — a residue construct (eval, $VAR head, $(…) head, sh -c,
 *                      xargs, pipe-to-shell, ProcSubst, background &, Subshell)
 *                      makes the static verdict unsound; fail-closed.
 *
 * FAIL-CLOSED: "read-only" is returned ONLY when it can be proven. Anything
 * not proven read-only → "side-effecting" or "undecidable" (never "read-only").
 * The zero-false-read-only property is the invariant this module maintains.
 *
 * Parse errors → "undecidable" (can't analyze ⇒ not read-only).
 *
 * This is a STANDALONE pure module. It does NOT import any adapter or dialect.
 * Wiring into effectSurface / scan is a separate follow-up step.
 *
 * See `research/bash-effect-classification.md` for the full design rationale.
 */

// The shell AST comes from `./shell-syntax.ts`, the one module that loads a
// parser. It loads it on the FIRST parse, not at import: this module sits in the
// import graph of `core/hook-program.ts`, which the compiled-hook runtime loads
// on EVERY matching tool call, and only a Bash predicate ever parses —
// `decideProgram` returns `allow()` before building a `parseShellCommand` when
// the tool is not Bash. `src/hook-runtime-graph.test.ts` pins it.

// ---------------------------------------------------------------------------
// Redirect operator codes from sh-syntax (its `RedirOperator`, confirmed by
// parsing each operator). Op values:
//   63 = >   (RdrOut)      64 = >>  (AppOut)    69 = >|  (ClbOut)
//   74 = &>  (RdrAll)      76 = &>> (AppAll)
//   65 = <   (RdrIn — NOT a write)   68 = >&  (DplOut — NOT a file write)
//   71 = <<  (Hdoc — input)          73 = <<< (WordHdoc — input)
// The zsh-only clobbers (70 `>>|`, 75 `&>|`, 77 `&>>|`) do not parse as Bash.
// ---------------------------------------------------------------------------

const WRITE_REDIR_OPS = new Set([63, 64, 69, 74, 76]);

/**
 * Op code → the operator as WRITTEN, so a normalized leaf can REPORT the
 * redirection it carries instead of a bare number. Pinned by
 * `bash-effects-normalized.test.ts`, which re-derives every entry by parsing the
 * operator itself — a parser upgrade that renumbers a token fails there
 * LOUDLY instead of silently misclassifying a write as a read.
 */
const REDIR_OP_NAMES: ReadonlyMap<number, string> = new Map([
  [63, ">"],
  [64, ">>"],
  [65, "<"],
  [66, "<>"],
  [67, "<&"],
  [68, ">&"],
  [69, ">|"],
  [71, "<<"],
  [72, "<<-"],
  [73, "<<<"],
  [74, "&>"],
  [76, "&>>"],
]);

// ---------------------------------------------------------------------------
// Shell-escape heads: commands that dispatch arbitrary code as an argument.
// We treat ALL of these as undecidable regardless of their flags.
// ---------------------------------------------------------------------------

const SHELL_ESCAPE_HEADS = new Set([
  "eval",
  "sh",
  "bash",
  "zsh",
  "dash",
  "ksh",
  "source",
  ".",
  "xargs",
  "env",
  "command",
  "exec",
  "nohup",
  "sudo",
  "timeout",
  "time",
]);

// ---------------------------------------------------------------------------
// Read-only command catalog (~35 heads, CONSERVATIVE).
// Only commands that are CLEARLY read-only without effecting flags are listed.
// Unknown heads → "side-effecting" (fail-closed).
// ---------------------------------------------------------------------------

const READ_ONLY_HEADS = new Set([
  "cat",
  "ls",
  "grep",
  "egrep",
  "fgrep",
  "rg",
  "head",
  "tail",
  "wc",
  "stat",
  "file",
  "echo",
  "printf",
  "pwd",
  "whoami",
  "id",
  "hostname",
  "date",
  "dirname",
  "basename",
  "realpath",
  "readlink",
  "tree",
  "du",
  "df",
  "cut",
  "tr",
  "uniq",
  "nl",
  "od",
  "cksum",
  "md5sum",
  "sha256sum",
  "sha1sum",
  "which",
  "type",
  "test",
  "[",
  "true",
  "false",
  "sleep",
  "diff",
  "cmp",
  "strings",
  "xxd",
  "readelf",
  "nm",
  "ps",
  "pgrep",
]);

// ---------------------------------------------------------------------------
// Flag-sensitive command helpers.
// Each returns the verdict for a command with those static args, or null to
// fall through to the catalog lookup (only used by classifyCall).
// ---------------------------------------------------------------------------

/** Flags on `find` that make it effecting. */
const FIND_EFFECTING_FLAGS = new Set([
  "-delete",
  "-exec",
  "-execdir",
  "-ok",
  "-okdir",
  "-fprint",
  "-fprint0",
  "-fprintf",
  "-fls",
]);

/** Read-only `git` subcommands (first positional arg after `git`). */
const GIT_READ_ONLY_SUBCMDS = new Set([
  "status",
  "log",
  "diff",
  "show",
  "branch",
  "tag",
  "rev-parse",
  "describe",
  "ls-files",
  "ls-tree",
  "cat-file",
  "blame",
  "shortlog",
  "remote",
  "config",
  "stash",
  "grep",
  "format-patch",
]);

/** Classify `git <args>` — read-only only for safe subcommands. */
function classifyGit(staticArgs: readonly string[]): Effect {
  const subcmd = staticArgs[0];
  if (!subcmd || subcmd.startsWith("-")) return "side-effecting";
  if (!GIT_READ_ONLY_SUBCMDS.has(subcmd)) return "side-effecting";
  if (subcmd === "stash") {
    const action = staticArgs[1];
    if (!action || (action !== "list" && action !== "show")) {
      return "side-effecting";
    }
  }
  return "read-only";
}

/** Classify `find <args>` — side-effecting if any effecting flag present. */
function classifyFind(staticArgs: readonly string[]): Effect {
  for (const arg of staticArgs) {
    if (FIND_EFFECTING_FLAGS.has(arg)) return "side-effecting";
  }
  return "read-only";
}

/** Classify `sort <args>` — side-effecting with `-o`. */
function classifySort(staticArgs: readonly string[]): Effect {
  for (const arg of staticArgs) {
    if (arg === "-o" || (arg.startsWith("-o") && arg.length > 2)) {
      return "side-effecting";
    }
  }
  return "read-only";
}

/** Classify `sed <args>` — side-effecting with `-i` / `--in-place`. */
function classifySed(staticArgs: readonly string[]): Effect {
  for (const arg of staticArgs) {
    if (arg === "-i" || arg.startsWith("-i") || arg === "--in-place") {
      return "side-effecting";
    }
  }
  return "read-only";
}

/**
 * A word exactly as the program receives it, or `null` when any byte depends on
 * the run. `$HOME` depends on the run too: a string parsed again as code, or a
 * program name, needs the real bytes, not the `~` a path question reads.
 */
function literalText(word: Readonly<ShWord> | undefined): string | null {
  const read = readWord(word, () => null);
  return read.kind === "known" ? read.value : null;
}

const isLiteral = (t: string | null): t is string => t !== null;

// ---------------------------------------------------------------------------
// Internal verdict type and combiner.
// ---------------------------------------------------------------------------

/**
 * What running a Bash command does, as far as a static read can tell: only
 * reads, has side effects, or cannot be decided.
 *
 * @public
 */
export type BashEffect =
  | "read-only"
  | "side-effecting"
  | "undecidable"
  | ("~future" & { readonly "~unconstructible": never });

/** What this classifier answers with: the words of this release. */
type Effect = Known<BashEffect>;

/**
 * Combine two verdicts: undecidable > side-effecting > read-only.
 * A single undecidable dominates; otherwise a single side-effecting dominates.
 */
function combine(a: Effect, b: Effect): Effect {
  if (a === "undecidable" || b === "undecidable") return "undecidable";
  if (a === "side-effecting" || b === "side-effecting") return "side-effecting";
  return "read-only";
}

// ---------------------------------------------------------------------------
// Per-leaf classifier.
// ---------------------------------------------------------------------------

/** The literal arguments of a CallExpr, its head and every dynamic word left out. */
const staticCallArgs = (args: readonly Readonly<ShWord>[]): string[] =>
  args.slice(1).map(literalText).filter(isLiteral);

/** Classify a flag-sensitive command once the head and static args are known. */
function classifyFlagSensitive(
  head: string,
  staticArgs: string[],
): Effect | null {
  switch (head) {
    case "git":
      return classifyGit(staticArgs);
    case "find":
      return classifyFind(staticArgs);
    case "sort":
      return classifySort(staticArgs);
    case "sed":
      return classifySed(staticArgs);
    case "tee":
      return "side-effecting";
    case "awk":
    case "gawk":
      return "side-effecting"; // awk programs can write internally
    default:
      return null; // fall through to catalog
  }
}

/** Classify a single CallExpr node (one simple command). */
function classifyCall(node: ShNode): Effect {
  const args = node.Args;
  if (!args || args.length === 0) return "side-effecting";

  const head = literalText(args[0]);
  if (head === null) return "undecidable"; // dynamic head

  if (SHELL_ESCAPE_HEADS.has(head)) return "undecidable";

  const sArgs = staticCallArgs(args);
  const sensitive = classifyFlagSensitive(head, sArgs);
  if (sensitive !== null) return sensitive;

  return READ_ONLY_HEADS.has(head) ? "read-only" : "side-effecting";
}

// ---------------------------------------------------------------------------
// AST walker — classifies statements and commands.
// ---------------------------------------------------------------------------

/** Classify a Stmt node (handles redirections and background). */
function classifyStmt(stmt: ShNode): Effect {
  if (stmt.Background === true) return "undecidable";
  if (stmt.Redirs) {
    for (const r of stmt.Redirs) {
      if (WRITE_REDIR_OPS.has(r.Op)) return "side-effecting";
    }
  }
  const cmd = stmt.Cmd;
  if (!cmd) return "side-effecting";
  return classifyCmd(cmd);
}

/** Classify a Cmd node (the typed command inside a Stmt). */
function classifyCmd(cmd: ShNode): Effect {
  const t = nodeType(cmd);

  switch (t) {
    case "CallExpr":
      return classifyCall(cmd);

    case "BinaryCmd":
      return classifyBinaryCmd(cmd);

    case "Subshell":
    case "Block":
      return classifyStmtList(cmd.Stmts);

    default:
      // IfClause, WhileClause, ForClause, CaseClause, FuncDecl, etc.
      return "side-effecting";
  }
}

/** Classify a BinaryCmd (pipe / && / ||). */
function classifyBinaryCmd(cmd: ShNode): Effect {
  const xVerdict = cmd.X ? classifyStmt(cmd.X) : "side-effecting";
  const yVerdict = cmd.Y ? classifyStmt(cmd.Y) : "side-effecting";
  // For a pipe where the right side is a shell-escape, that already returns
  // "undecidable" from classifyCall/classifyStmt — combine handles it.
  return combine(xVerdict, yVerdict);
}

/** Classify a list of Stmt nodes (Subshell/Block body or top-level File). */
function classifyStmtList(stmts: readonly ShNode[] | undefined): Effect {
  if (!stmts || stmts.length === 0) return "read-only";
  let result: Effect = "read-only";
  for (const s of stmts) {
    result = combine(result, classifyStmt(s));
    if (result === "undecidable") return "undecidable";
  }
  return result;
}

// ---------------------------------------------------------------------------
// ProcSubst residue detector (pre-pass over the full AST).
// ---------------------------------------------------------------------------

/** Returns true if the AST contains a ProcSubst node anywhere. */
function hasProcSubst(root: ShNode): boolean {
  let found = false;
  walk(root, (node) => {
    if (found) return false;
    if (nodeType(node) === "ProcSubst") {
      found = true;
      return false;
    }
    return true;
  });
  return found;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Classify a Bash command string by its effect. Sound by construction:
 * returns "read-only" ONLY when every leaf command is a catalogued read-only
 * head with no output redirection and no effecting flag; "undecidable" for the
 * dynamic residue (eval, $(...)-as-command, $VAR head, sh -c, xargs, pipe-into-shell);
 * "side-effecting" otherwise (the fail-closed default). NEVER returns "read-only"
 * for a command it cannot fully prove read-only.
 */
export function classifyBashCommand(command: string): Effect {
  const file = parseOrNull(command);
  if (!file) return "undecidable";
  // Pre-pass: detect ProcSubst (process substitution) anywhere in the AST.
  if (hasProcSubst(file)) return "undecidable";
  return classifyStmtList(file.Stmts);
}

/**
 * True iff classifyBashCommand(command) === "read-only" — the safe predicate a
 * caller uses to decide "this Bash is provably an observation."
 */
export function isReadOnlyBash(command: string): boolean {
  return classifyBashCommand(command) === "read-only";
}

/**
 * Extract the static argv of every simple command (CallExpr) in `command`, each
 * as an array of literal words, read as bash passes them on (a word that
 * depends on the run is dropped).
 * AST-backed, so a leaf nested in a pipeline, `&&`/`;`/`|`, a subshell, or a
 * compound command is still found — the structural query a robust matcher needs
 * (a regex over the raw string misses `cd x && git push`). Parse failure → [].
 *
 * This is the matching primitive a typed hook's `command.runs("git push")` is
 * built on: it sees the real `git push` leaf however it's wrapped, which the
 * native `Bash(git:*)` glob (issue #30519) and a hand-written `grep` both miss.
 */
export function leafCommands(command: string): string[][] {
  return leafWords(command).map((words) => words.map((w) => w.value));
}

/** {@link leafCommands}, each word in both of its spellings. */
export function leafWords(command: string): readonly (readonly KnownWord[])[] {
  const file = parseOrNull(command);
  if (!file) return [];
  const out: (readonly KnownWord[])[] = [];
  walk(file, (node) => {
    if (nodeType(node) === "CallExpr") out.push(literalWords(node.Args ?? []));
    return true;
  });
  return out.filter((words) => words.length > 0);
}

/** The words of `args` whose every byte is known before the run. */
const literalWords = (
  args: readonly Readonly<ShWord>[],
): readonly KnownWord[] =>
  args.flatMap((w) => {
    const read = readWord(w, () => null);
    return read.kind === "known" ? [read] : [];
  });

// ===========================================================================
// OPERATION-NORMALIZED leaf extraction.
//
// `leafCommands` gives a command's words; the same operation can still be typed
// in many ways that a matcher should not have to list:
//
//   absolute-path head  /bin/rm -rf /             (basename ≠ literal head)
//   short-flag aliases  git commit -n             (-n ≡ --no-verify)
//   a wrapper in front  sudo git push --force     (the head is not `sudo`)
//   $HOME for ~         cat "$HOME/.ssh/id_rsa"    (ParamExp instead of ~)
//
// `leafCommandsNormalized` canonicalizes each of these to a single operation
// representation so a matcher can compare against the OPERATION, not the surface
// string.
// ===========================================================================

/**
 * One redirection attached to a simple command (`cmd > f`, `cmd 2>> log`).
 *
 * The parser used to DROP these: `echo x > out.md` normalized to a leaf whose
 * every field (`head`/`argv`/`args`/`flags`/`assigns`) mentioned only `echo` and
 * `x`, so the file the command actually WROTE appeared nowhere. That made the
 * single most common write shape invisible to any matcher built on the leaf.
 *
 * Not on any entry (v53): `ShellEffect` names it, so it carries no internal tag
 * (stripInternal would leave that signature dangling in the built `.d.ts`).
 */
export interface LeafRedirect {
  /** The operator as written: `>`, `>>`, `>|`, `&>`, `&>>`, `<`, `<<`, `>&`, … */
  readonly op: string;
  /**
   * The redirection target, as bash reads the word and with `$HOME` as `~`.
   * `null` when the target is dynamic (`> "$out"`, `> $(f)`) — present
   * but unresolvable, never silently dropped. For an fd-dup (`2>&1`) this is the
   * fd, not a path; for a heredoc it's the delimiter.
   */
  readonly target: string | null;
  /** {@link target} with its backslashes kept: a bare Windows path is one only here. */
  readonly written: string | null;
  /** The explicit source fd (`2> f` → 2), or `null` when omitted. */
  readonly fd: number | null;
  /**
   * True iff this redirection CREATES OR MODIFIES the file named by `target` —
   * `>`, `>>`, `>|`, `&>`, `&>>`. False for input (`<`, `<<`, `<<<`) and for fd
   * duplication (`2>&1`), whose "target" is an fd, not a path.
   */
  readonly writes: boolean;
}

/**
 * A single simple command, normalized to its operation form.
 *
 * Not on any entry (v53): `ShellEffect` names it, so it carries no internal tag.
 */
export interface NormalizedLeaf {
  /** Head normalized to its basename: `/bin/rm`→`rm`, `\rm`→`rm`. */
  readonly head: string;
  /** The program word after wrappers, before basename normalization: `./scripts/rm`, `/bin/rm`, `git`. */
  readonly executable: string;
  /** The wrapper program words removed before {@link executable}, in order, before basename normalization. */
  readonly wrapperExecutables: readonly string[];
  /** `[head, ...args]` — every word as bash reads it, `$HOME` as `~`. */
  readonly argv: readonly string[];
  /** The normalized args (argv without the head). */
  readonly args: readonly string[];
  /** {@link args} in both spellings, for a question about a path. */
  readonly words: readonly KnownWord[];
  /**
   * Canonical flag tokens present on this leaf. Short clusters are split
   * (`-rf`→`r`,`f`) and a flag is recorded in BOTH short and long form where
   * this command's manual makes them one flag ({@link FLAG_ALIASES}), so a
   * caller can test `--force`/`-f` on `git push` or `--no-verify`/`-n` on
   * `git commit` uniformly. A command with no row keeps exactly what was typed:
   * `git push -n` is not `--no-verify` (it is `--dry-run`). Long values are
   * split on `=` (`--index-url=x`→`index-url`).
   */
  readonly flags: ReadonlySet<string>;
  /** True iff ANY of `names` is present in {@link flags} (short or long). */
  hasFlag(...names: readonly string[]): boolean;
  /**
   * True when a command-line word whose value depends on the run starts with
   * `-`, so it may be an option whose name cannot be read: a quoted
   * `--random-source="$SOURCE"` was dropped from {@link args} and has no
   * {@link flags} entry, but the option may still be present.
   */
  readonly unknownOptionWords: boolean;
  /**
   * True when any program argument's value depends on the run, quoted or not:
   * a quoted `"$TOKEN"` is one word, but a command that echoes or diagnoses its
   * operands (`rmdir -v "$TOKEN"`) can still print its value.
   */
  readonly unresolvedValueWords: boolean;
  /**
   * True when a removed wrapper can print its environment or assignments to
   * stderr (`env -v`, `env --debug`). The wrapper is gone from {@link args}, so
   * this is the only record that unresolved assignments may have been printed.
   */
  readonly wrapperEnvOutput: boolean;
  /** True when a removed `command` wrapper only inspects its operand (`-v`/`-V`). */
  readonly inspectionOnly: boolean;
  /**
   * True when a removed `sudo` wrapper used `-R`/`--chroot`, so the executable
   * runs inside another root and does not name a host program.
   */
  readonly wrapperChroot: boolean;
  /**
   * Command-level env-assignments that apply to THIS leaf, keyed by variable
   * name → static value (empty string for a naked `NAME=`). Populated from both
   * the leading `CallExpr.Assigns` (`PIP_INDEX_URL=… pip install …`) AND
   * the `NAME=value` words consumed by an `env` wrapper (`env NPM_CONFIG_REGISTRY=… npm i`).
   *
   * These carry supply-chain / behavior-altering configuration (`PIP_INDEX_URL`,
   * `NPM_CONFIG_REGISTRY`, …) that an argv-only extractor never sees because the
   * assignment is not an argv word. A dynamic RHS (command substitution, non-HOME
   * parameter) is recorded with value `null` — present but unresolved. */
  readonly assigns: ReadonlyMap<string, string | null>;
  /** True iff a command-level assignment for ANY of `names` is present (resolved or not). */
  hasAssign(...names: readonly string[]): boolean;
  /**
   * The redirections attached to this leaf, in source order — see
   * {@link LeafRedirect}. Empty for a command with no redirection.
   */
  readonly redirects: readonly LeafRedirect[];
  /**
   * The directory a chdir WRAPPER moved this leaf into before exec'ing it —
   * `env -C dir`, `env --chdir=dir`, `sudo -D dir` — or `null` when there was
   * none. Nested wrappers accumulate (`sudo -D a env -C b cmd` → `a/b`).
   *
   * The parser already READ this token in order to skip past it, then threw the
   * value away — so every relative operand of the wrapped command resolved
   * against the wrong directory for every consumer. Same shape as the
   * redirection targets the leaf used to drop: the parser knew, the leaf did
   * not carry it. `git -C` is deliberately NOT here — `git` is not a wrapper
   * (it does not exec the rest of its argv as a command).
   *
   * ⚠️ ONE LEAF'S OWN WRAPPER, NOT A CWD MODEL. A directory changed by a
   * PRECEDING statement (`cd x && …`, `pushd`, a subshell) is not reported:
   * connectors do not survive leaf extraction, and `cd x; cmd` writes into the
   * OLD directory when the `cd` fails — that is a model with failure semantics,
   * not a field. A dynamic value (`env -C "$DIR" …`) is not resolvable and the
   * whole leaf is already unnormalizable in that case.
   */
  readonly chdir: string | null;
  /** {@link chdir} with its backslashes kept, as {@link LeafRedirect.written}. */
  readonly chdirWritten: string | null;
}

/**
 * Flag aliases per program and subcommand, long → short, each from that
 * command's manual: git-push(1) `-f, --force` (its `-n` is `--dry-run`),
 * git-commit(1) `-n, --[no-]verify`, git-clean(1) / git-checkout(1) /
 * git-branch(1) `-f, --force`, rm(1) `-f, --force` and `-r, --recursive`,
 * pip install `-i, --index-url`.
 *
 * 🔴 KEYED BY COMMAND, AND A COMMAND WITH NO ROW GETS NO EXPANSION (testbud#501).
 * This was one table for every program, so `-n` was `--no-verify` everywhere:
 * `runs("git push --no-verify")` matched `git push -n` — a DRY RUN — and a guard
 * that blocks skipping hooks on push blocked every dry run. `kubectl delete -f`
 * read as `--force` (it is `--filename`), `sed -n` as `--no-verify`. A row added
 * here is a sentence of that command's manual, not a guess about what a letter
 * usually means.
 *
 * Also the battery's alias table, through {@link flagAliases}: the spelling
 * generator writes `-f`/`--force` variants only where this says they are one
 * flag, so the gate and the generator cannot disagree about it.
 */
const FLAG_ALIASES: Readonly<Record<string, Readonly<Record<string, string>>>> =
  {
    "git push": { force: "f" },
    "git commit": { "no-verify": "n" },
    "git clean": { force: "f" },
    "git checkout": { force: "f" },
    "git branch": { force: "f" },
    rm: { force: "f", recursive: "r" },
    "pip install": { "index-url": "i" },
  };

/**
 * Each program's OWN options, before its subcommand, by value arity: those
 * that take the next word (or an attached `=value`) and those that take none.
 * From git(1) and `pip --help` (General Options). An option in neither list
 * may take a value, so the word after it may or may not be the subcommand.
 *
 * 🔴 Every program with a per-subcommand row in {@link FLAG_ALIASES} has an
 * entry here (a sweep test holds it): without one, `pip --isolated install
 * -i` looked up a `pip --isolated` row and `-i` lost `--index-url`.
 */
const GLOBAL_OPTIONS: Readonly<
  Record<
    string,
    { readonly value: ReadonlySet<string>; readonly flag: ReadonlySet<string> }
  >
> = {
  git: {
    value: new Set([
      "-C",
      "-c",
      "--git-dir",
      "--work-tree",
      "--namespace",
      "--config-env",
      "--super-prefix",
      "--attr-source",
    ]),
    flag: new Set([
      "-p",
      "-P",
      "--paginate",
      "--no-pager",
      "--bare",
      "--no-replace-objects",
      "--literal-pathspecs",
      "--glob-pathspecs",
      "--noglob-pathspecs",
      "--icase-pathspecs",
      "--no-optional-locks",
      "--no-advice",
      "--no-lazy-fetch",
      "--exec-path",
      "--html-path",
      "--man-path",
      "--info-path",
      "--list-cmds",
      "-v",
      "--version",
      "-h",
      "--help",
    ]),
  },
  pip: {
    value: new Set([
      "--python",
      "--log",
      "--proxy",
      "--retries",
      "--timeout",
      "--exists-action",
      "--trusted-host",
      "--cert",
      "--client-cert",
      "--cache-dir",
      "--keyring-provider",
      "--use-feature",
      "--use-deprecated",
    ]),
    flag: new Set([
      "--isolated",
      "--require-virtualenv",
      "-v",
      "--verbose",
      "-q",
      "--quiet",
      "-V",
      "--version",
      "-h",
      "--help",
      "--no-input",
      "--no-color",
      "--no-cache-dir",
      "--disable-pip-version-check",
      "--debug",
    ]),
  },
};

/** Where a program's subcommand is, or why it cannot be told. */
type SubcommandAt =
  | { readonly kind: "at"; readonly index: number }
  /** No word where the subcommand would be (`git --version`, a bare `rm`). */
  | { readonly kind: "none" }
  /**
   * A dynamic word stands where the subcommand would be (`git "$SUB" -n`), or
   * an unknown git option may have taken it as its value.
   */
  | { readonly kind: "unknown" };

/**
 * Where a program's subcommand sits in its args: past git's own options for
 * `git`, the first argument for anything else. `args` keep a dynamic word's
 * slot ({@link DYNAMIC_WORD}): dropping it first shifted the words, so in
 * `git -C "$PWD" commit -n` the word `commit` read as the value of `-C`
 * (Codex on #508).
 */
function subcommandAt(head: string, args: readonly string[]): SubcommandAt {
  const globals = GLOBAL_OPTIONS[head];
  const rows = hasSubcommandRows(head);
  const from = (i: number): SubcommandAt => {
    const a = args[i];
    if (a === undefined) return { kind: "none" };
    if (!isKnown(a)) return { kind: "unknown" };
    if (!a.startsWith("-") || !rows) return { kind: "at", index: i };
    // A program with subcommand rows but no global-option table reads none.
    if (!globals) return { kind: "unknown" };
    if (globals.value.has(a)) return from(i + 2);
    const name = a.split("=")[0] ?? a;
    const attached = a.includes("=") && globals.value.has(name);
    return attached || globals.flag.has(name)
      ? from(i + 1)
      : { kind: "unknown" };
  };
  return from(0);
}

/** Does this program have per-subcommand rows, so its subcommand decides its flags? */
const hasSubcommandRows = (head: string): boolean =>
  Object.keys(FLAG_ALIASES).some((k) => k.startsWith(`${head} `));

/**
 * Is this leaf's subcommand unknown where it decides the flags — a program
 * with per-subcommand rows (`git`, `pip`) and a dynamic word or unknown
 * option where the subcommand would be? Then a question about its short
 * flags cannot be answered "no".
 *
 * @internal — read by the gate (`runs()` turns its allow into an ask).
 */
export function subcommandUnknown(
  head: string,
  args: readonly string[],
): boolean {
  return hasSubcommandRows(head) && subcommandAt(head, args).kind === "unknown";
}

/**
 * Every per-subcommand row, one entry per long/short pair.
 *
 * @internal — for the global-option sweep test.
 */
export function subcommandAliasRows(): readonly {
  readonly program: string;
  readonly sub: string;
  readonly long: string;
  readonly short: string;
}[] {
  return Object.entries(FLAG_ALIASES).flatMap(([key, row]) => {
    const [program = "", sub] = key.split(" ");
    return sub === undefined
      ? []
      : Object.entries(row).map(([long, short]) => ({
          program,
          sub,
          long,
          short,
        }));
  });
}

/**
 * One option `program` takes before its subcommand with no value.
 *
 * @internal — for the global-option sweep test.
 */
export function knownGlobalOptionOf(program: string): string | undefined {
  return [...(GLOBAL_OPTIONS[program]?.flag ?? [])][0];
}

/**
 * Every long/short pair any row of `head` names (`git` → force/f, no-verify/n).
 * A leaf whose subcommand is unknown may mean any of them.
 *
 * @internal — read by the gate.
 */
export function programFlagAliases(
  head: string,
): readonly (readonly [string, string])[] {
  return Object.entries(FLAG_ALIASES)
    .filter(([k]) => k === head || k.startsWith(`${head} `))
    .flatMap(([, row]) => Object.entries(row));
}

/**
 * The alias table of a command: its program and subcommand's row, else its
 * program's, else none.
 *
 * @internal — read by `bash-equivalents.ts`.
 */
export function flagAliases(
  head: string,
  args: readonly string[],
): Readonly<Record<string, string>> {
  const at = subcommandAt(head, args);
  // An unknown subcommand picks no subcommand's row: the gate asks instead.
  if (at.kind === "unknown" && hasSubcommandRows(head)) return {};
  const sub = at.kind === "at" ? args[at.index] : undefined;
  return (
    (sub === undefined ? undefined : FLAG_ALIASES[`${head} ${sub}`]) ??
    FLAG_ALIASES[head] ??
    {}
  );
}

/** The program a head names: its last path segment. */
const programName = (head: string): string =>
  head.slice(head.lastIndexOf("/") + 1);

/**
 * Build the canonical flag set for a leaf's args: short clusters split, and each
 * flag recorded in its other form only where THIS command's row says the two are
 * one flag ({@link FLAG_ALIASES}).
 */
function buildFlags(head: string, args: readonly string[]): Set<string> {
  const aliases = flagAliases(head, args);
  // A program's own options (`git -C dir`, `pip --isolated`) are not its
  // subcommand's flags.
  const at = subcommandAt(head, args);
  const own = at.kind === "at" ? args.slice(at.index) : args;
  const toLong = new Map(
    Object.entries(aliases).map(([long, short]) => [short, long]),
  );
  const flags = new Set<string>();
  const add = (name: string): void => {
    if (!name) return;
    flags.add(name);
    const other = name.length === 1 ? toLong.get(name) : aliases[name];
    if (other !== undefined) flags.add(other);
  };
  for (const a of own) {
    if (a.startsWith("--")) {
      add(a.slice(2).split("=")[0] ?? "");
    } else if (a.length > 1 && a[0] === "-") {
      for (const ch of a.slice(1)) {
        if (/[a-zA-Z]/.test(ch)) add(ch);
      }
    }
  }
  return flags;
}

// ---------------------------------------------------------------------------
// Command-wrapper stripping.
//
// A wrapper is a command whose JOB is to run ANOTHER command: `env FOO=bar CMD`,
// `command CMD`, `sudo CMD`, `nice -n5 CMD`, `timeout 5 CMD`, `xargs CMD`,
// `nohup CMD`. Because the normalized leaf keys on the leaf HEAD, a wrapper head
// hides the real operation — `env GIT_SSH= git push --force` and `command rm -rf /`
// look like `env`/`command` leaves, so a head-keyed matcher never sees the
// `git push --force` / `rm -rf /` it must block. We resolve THROUGH the wrapper:
// skip the wrapper's own options (and their values) and any `NAME=value` words it
// consumes, then treat the next word as the real command head (recursing so
// `sudo timeout 5 rm -rf /` unwraps fully). A wrapper with no following command
// (bare `env`, `env -i`) is preserved as-is, so the env-dump predicate still fires.
// ---------------------------------------------------------------------------

/** @internal — read by `bash-equivalents.ts` to generate shell-equivalent variants. */
export const WRAPPER_HEADS = new Set([
  "env",
  "command",
  "nice",
  "timeout",
  "sudo",
  "xargs",
  "nohup",
  // The program. Unquoted, `time` is bash's keyword and the parser removes it;
  // `"time" git push`, `\time git push` and `/usr/bin/time git push` run this one.
  "time",
]);

/**
 * Per-wrapper short/long options that consume a SEPARATE following token as their
 * value (so the value is not mistaken for the wrapped command). Attached forms
 * (`-n5`, `--kill-after=5`) are single tokens and need no entry.
 */
const WRAPPER_VALUE_OPTS: Readonly<Record<string, ReadonlySet<string>>> = {
  // `-a`/`--argv0` (env) and `-T`/`--command-timeout` (sudo) take a value
  // too: unread, `env -a x git push -f` named the program `x` and hid the push.
  env: new Set([
    "-u",
    "--unset",
    "-C",
    "--chdir",
    "-S",
    "--split-string",
    "-a",
    "--argv0",
  ]),
  command: new Set(),
  nice: new Set(["-n", "--adjustment"]),
  timeout: new Set(["-s", "--signal", "-k", "--kill-after"]),
  sudo: new Set([
    "-u",
    "--user",
    "-g",
    "--group",
    "-p",
    "--prompt",
    "-C",
    "--close-from",
    "-h",
    "--host",
    "-r",
    "--role",
    "-t",
    "--type",
    "-U",
    "--other-user",
    "-R",
    "--chroot",
    "-D",
    "--chdir",
    "-T",
    "--command-timeout",
  ]),
  xargs: new Set([
    "-I",
    "-i",
    "--replace",
    "-n",
    "--max-args",
    "-P",
    "--max-procs",
    "-d",
    "--delimiter",
    "-E",
    "-e",
    "--eof",
    "-s",
    "--max-chars",
    "-L",
    "-l",
    "--max-lines",
    "-a",
    "--arg-file",
  ]),
  nohup: new Set(),
  time: new Set(["-f", "--format", "-o", "--output"]),
};

/**
 * Per-wrapper options whose value is a DIRECTORY the wrapper chdirs into before
 * exec'ing the command. A subset of {@link WRAPPER_VALUE_OPTS}, and keyed by head
 * for a reason: `-C` is `--chdir` for `env` but `--close-from` (a file
 * descriptor) for `sudo`, whose chdir is `-D`. One shared set would read a
 * number as a directory.
 */
const WRAPPER_CHDIR_OPTS: Readonly<Record<string, ReadonlySet<string>>> = {
  env: new Set(["-C", "--chdir"]),
  sudo: new Set(["-D", "--chdir"]),
};

/** Where a wrapper names the directory it moves to: a word, or its `=value`. */
interface ChdirAt {
  readonly index: number;
  readonly attached: boolean;
  /** A value already read from the option token (for example `-iCdir`). */
  readonly value?: string;
}

/**
 * Where the word at `index` says to change directory, when it is one of this
 * wrapper's chdir options — covering both spellings, since `--chdir=dir` is a
 * single token that never reaches the separate-value table.
 */
function chdirAt(
  word: string,
  index: number,
  chdirOpts: ReadonlySet<string>,
): readonly ChdirAt[] {
  if (chdirOpts.has(word)) return [{ index: index + 1, attached: false }]; // `-C dir`
  const eq = word.indexOf("=");
  return eq > 0 && chdirOpts.has(word.slice(0, eq))
    ? [{ index, attached: true }] // `--chdir=dir`
    : [];
}

/** The directory `at` names in `argv`, each layer inside the one before it. */
const chdirOf = (
  argv: readonly string[],
  at: readonly ChdirAt[],
): string | null =>
  at.reduce<string | null>((dir, { index, attached, value }) => {
    const word = argv[index];
    const operand =
      value ?? (attached ? word?.slice(word.indexOf("=") + 1) : word);
    return nestChdir(dir, operand);
  }, null);

/** Layer a wrapper's chdir onto the one an outer wrapper already applied. */
function nestChdir(
  outer: string | null,
  inner: string | undefined,
): string | null {
  if (inner === undefined || inner === "") return outer;
  if (outer === null || inner.startsWith("/") || /^[A-Za-z]:\//.test(inner))
    return inner;
  return `${outer.replace(/\/+$/, "")}/${inner}`;
}

/** Count of leading NON-option positionals a wrapper consumes before the command (timeout DURATION). */
const WRAPPER_SKIP_POSITIONALS: Readonly<Record<string, number>> = {
  timeout: 1,
};

/** The slot of a word whose value depends on the run, until wrappers are resolved. */
const DYNAMIC_WORD = "\u0000";
const isKnown = (w: string): boolean => !w.includes(DYNAMIC_WORD);

/** The start of a `NAME=value` word. */
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

/**
 * A word in both spellings, or a placeholder when its bytes depend on the run.
 * An assignment with a dynamic value (`TOKEN="$TOKEN"`) keeps its literal
 * `NAME=`: `env`'s grammar is `[NAME=VALUE]… [COMMAND [ARG]…]`, so the word is
 * still an assignment the wrapper table consumes, not an unknown command
 * (Codex on #497).
 */
function slotOf(word: Readonly<ShWord>): KnownWord {
  const read = readWord(word);
  if (read.kind === "known") return read;
  const slot = (ASSIGNMENT.exec(read.prefix)?.[0] ?? "") + DYNAMIC_WORD;
  return { value: slot, written: slot };
}

/** A simple command's words, the first one as the program it names. */
function slotsOf(words: readonly Readonly<ShWord>[]): readonly KnownWord[] {
  return words
    .map(slotOf)
    .map((w, i) => (i === 0 ? { ...w, value: programName(w.value) } : w));
}

/**
 * A simple command's words, each a placeholder where dynamic, resolved through
 * the wrapper table. `at` is how many words the table dropped off the front,
 * so `words[at]` is the program and `words.slice(at + 1)` its own arguments.
 */
function resolveWords(words: readonly Readonly<ShWord>[]): {
  readonly probe: readonly string[];
  readonly resolved: readonly string[];
  readonly at: number;
  readonly wrapperPathname: boolean;
} {
  // A dynamic word stays in place so the wrapper table, which drops words
  // only off the FRONT, keeps the positions of the AST words.
  const probe = slotsOf(words).map((w) => w.value);
  const { at, consumedValueWords } = wrapperLayers(probe);
  const wrapperPathname = consumedValueWords.some((idx) => {
    const word = words[idx];
    return word !== undefined && expandsPathname(word);
  });
  return { probe, resolved: probe.slice(at), at, wrapperPathname };
}

function isAssignmentWord(word: string): boolean {
  return ASSIGNMENT.test(word);
}

/** Split a `NAME=value` word into its name and value. */
function splitAssignmentWord(word: string): [string, string | null] {
  const eq = word.indexOf("=");
  const value = word.slice(eq + 1);
  return [word.slice(0, eq), isKnown(value) ? value : null];
}

/**
 * Resolve a wrapped command through one or more wrapper layers. Given a leaf's
 * full normalized argv (`[head, ...args]`), returns the effective argv of the
 * REAL command plus any `NAME=value` words an `env` wrapper consumed (so the
 * caller can fold them into the leaf's assignment map). If the head is not a
 * wrapper, or the wrapper has no following command, the argv is returned
 * unchanged with an empty assignment set.
 *
 * @internal — the SINGLE answer to "which word is the real command head". Read
 * by `bash-equivalents.ts` (to generate wrapper-prefixed spellings) and by
 * `core/command-files.ts` (to find the interpreter behind a wrapper, so
 * `env python3 guard` names its script). That second reader had its own idea of
 * what a wrapper was — namely none — so it reported no script at all for the
 * wrapped form, and a missing script that is never named is a hook that runs,
 * exits 2, and is scored as a block. One list, or the next wrapper is missed in
 * whichever copy nobody remembered.
 */
export function stripWrappers(argv: readonly string[]): {
  argv: readonly string[];
  envAssigns: Map<string, string | null>;
  chdir: string | null;
} {
  const { at, envAssigns, chdirs } = wrapperLayers(argv);
  return { argv: argv.slice(at), envAssigns, chdir: chdirOf(argv, chdirs) };
}

/** {@link stripWrappers} by position: `at` is where the real command starts. */
interface WrapperLayers {
  readonly at: number;
  readonly envAssigns: Map<string, string | null>;
  readonly chdirs: readonly ChdirAt[];
  /** Indexes of the wrapper heads removed before `at`. */
  readonly wrapperAt: readonly number[];
  /** True when a removed `env` wrapper prints its environment (`-v`/`--debug`). */
  readonly wrapperEnvOutput: boolean;
  /** True when a wrapper option or positional value depends on the run. */
  readonly unresolvedValueWords: boolean;
  /** Indexes of option/positional words a wrapper consumed as values. */
  readonly consumedValueWords: readonly number[];
  /** Indexes of `NAME=value` words consumed by an `env` wrapper. */
  readonly envAssignmentAt: readonly number[];
  /** True when a removed `command` wrapper only inspects its operand (`-v`/`-V`). */
  readonly wrapperInspectsOnly: boolean;
  /** True when a removed `sudo` wrapper used `-R`/`--chroot`. */
  readonly wrapperChroot: boolean;
}

/** sudo short options that consume a value (the rest of the token, or the next word). */
const SUDO_VALUE_SHORT: ReadonlySet<string> = new Set([
  "u",
  "g",
  "p",
  "C",
  "h",
  "r",
  "t",
  "U",
  "R",
  "D",
  "T",
  "a",
  "c",
]);

/** sudo short options that select shell, login, edit or askpass mode. */
const SUDO_MODE_SHORT: ReadonlySet<string> = new Set(["s", "i", "A", "e"]);

/** True when a sudo option token selects shell, login, edit or askpass mode. */
function sudoModeOption(word: string): boolean {
  if (!word.startsWith("-") || word === "-" || word === "--") return false;
  if (word.startsWith("--"))
    return (
      word === "--shell" ||
      word === "--login" ||
      word === "--edit" ||
      word === "--askpass"
    );
  let mode = false;
  for (const char of word.slice(1)) {
    if (SUDO_VALUE_SHORT.has(char)) return mode; // rest is a value, not flags
    if (SUDO_MODE_SHORT.has(char)) mode = true;
  }
  return mode;
}

/** True when a sudo option token selects a chroot (`-R`, `-Rdir`, `--chroot[=]`). */
function sudoChrootOption(word: string): boolean {
  if (word === "--chroot" || word.startsWith("--chroot=")) return true;
  if (!word.startsWith("-") || word.startsWith("--")) return false;
  for (const char of word.slice(1)) {
    if (char === "R") return true;
    if (SUDO_VALUE_SHORT.has(char) && char !== "R") return false;
  }
  return false;
}

/** Options that make GNU `env` print each processing step, including setenv lines. */
function verboseEnvOption(arg: string): boolean {
  if (arg.startsWith("--")) {
    // GNU getopt_long accepts any unambiguous prefix of a long option; `--deb`
    // and longer spellings name --debug, while `--de` and `--d` are ambiguous.
    return arg.length >= 5 && "--debug".startsWith(arg);
  }
  if (!arg.startsWith("-") || arg === "-") return false;
  for (const ch of arg.slice(1)) {
    if (ch === "v") return true;
    // The rest of the token is the value of this option, not more flags.
    if (ch === "C" || ch === "S" || ch === "u") return false;
  }
  return false;
}

/**
 * A value-taking short option inside a clustered token (`env -iC dir` or
 * `env -iCdir`). GNU getopt-style parsing stops the cluster at the option that
 * takes a value: the rest of the token is its value, or the next word when the
 * option is last.
 */
function clusteredValueOption(
  word: string,
  valueOpts: ReadonlySet<string>,
): { option: string; attached: string | undefined; consumesNext: boolean } | null {
  if (!word.startsWith("-") || word.startsWith("--") || word.length <= 2)
    return null;
  const chars = word.slice(1);
  for (let i = 0; i < chars.length; i++) {
    const option = `-${chars[i]}`;
    if (!valueOpts.has(option)) continue;
    const rest = chars.slice(i + 1);
    return {
      option,
      attached: rest.length > 0 ? rest : undefined,
      consumesNext: rest.length === 0,
    };
  }
  return null;
}

function wrapperLayers(argv: readonly string[]): WrapperLayers {
  const envAssigns = new Map<string, string | null>();
  const chdirs: ChdirAt[] = [];
  const wrapperAt: number[] = [];
  let wrapperEnvOutput = false;
  let unresolvedValueWords = false;
  const consumedValueWords: number[] = [];
  const envAssignmentAt: number[] = [];
  let wrapperInspectsOnly = false;
  let wrapperChroot = false;
  let at = 0;
  for (let guard = 0; guard < 8; guard++) {
    const head = argv[at];
    if (head === undefined || !WRAPPER_HEADS.has(head)) break;
    if (head === "command" && inspectsOnly(argv.slice(at)))
      wrapperInspectsOnly = true;
    const valueOpts = WRAPPER_VALUE_OPTS[head] ?? new Set<string>();
    const chdirOpts = WRAPPER_CHDIR_OPTS[head] ?? new Set<string>();
    let positionalsToSkip = WRAPPER_SKIP_POSITIONALS[head] ?? 0;
    let i = at + 1; // start after the wrapper head
    for (; i < argv.length; i++) {
      const a = argv[i];
      if (a === undefined) break;
      if (a === "--") {
        i++;
        break;
      }
      if (a.length > 1 && a.startsWith("-")) {
        if (head === "env" && verboseEnvOption(a)) wrapperEnvOutput = true;
        if (head === "sudo" && sudoChrootOption(a)) wrapperChroot = true;
        // The chdir value is CAPTURED before it is skipped. It was always read
        // here — reading it is how the loop knows to skip past it — and then
        // discarded, so every relative operand of the wrapped command resolved
        // against the wrong directory downstream.
        const clustered = clusteredValueOption(a, valueOpts);
        if (clustered) {
          if (chdirOpts.has(clustered.option)) {
            if (clustered.attached !== undefined) {
              chdirs.push({ index: i, attached: true, value: clustered.attached });
            } else {
              chdirs.push({ index: i + 1, attached: false });
            }
          }
          if (clustered.consumesNext) {
            consumedValueWords.push(i + 1);
            if (!isKnown(argv[i + 1] ?? "")) unresolvedValueWords = true;
            i++; // skip this option's separate value too
          }
          continue;
        }
        chdirs.push(...chdirAt(a, i, chdirOpts));
        if (valueOpts.has(a)) {
          consumedValueWords.push(i + 1);
          if (!isKnown(argv[i + 1] ?? "")) unresolvedValueWords = true;
          i++; // skip this option's separate value too
        }
        continue;
      }
      if (head === "env" && isAssignmentWord(a)) {
        envAssignmentAt.push(i);
        const [name, value] = splitAssignmentWord(a);
        envAssigns.set(name, value);
        continue;
      }
      if (positionalsToSkip > 0) {
        consumedValueWords.push(i);
        if (!isKnown(a)) unresolvedValueWords = true;
        positionalsToSkip--;
        continue;
      }
      break; // argv[i] is the real command head
    }
    if (i >= argv.length) break; // wrapper with no following command → keep as-is
    wrapperAt.push(at);
    at = i;
  }
  return {
    at,
    envAssigns,
    chdirs,
    wrapperAt,
    wrapperEnvOutput,
    unresolvedValueWords,
    consumedValueWords,
    envAssignmentAt,
    wrapperInspectsOnly,
    wrapperChroot,
  };
}

/**
 * Extract every simple command as a {@link NormalizedLeaf} — the operation-level
 * twin of {@link leafCommands}. Same AST-backed structural coverage (a leaf nested
 * in a pipeline / `&&` / subshell is still found), but `$HOME` reads as `~`, a
 * wrapper in front is resolved, the head is reduced to its basename,
 * and flags are expanded to short+long canonical forms. A matcher built on this
 * compares against the OPERATION rather than the surface tokens, so it is robust
 * to wrappers, interpreter path, flag aliasing, and $HOME/~.
 *
 * Each leaf also carries its REDIRECTIONS ({@link LeafRedirect}), which live on
 * the enclosing `Stmt` rather than the `CallExpr` — walking CallExprs alone
 * dropped them, hiding the file a command writes. Every CallExpr in the AST
 * IS a `Stmt.Cmd`, so iterating statements finds exactly the same leaves.
 *
 * Purely additive: reuses the same parse, changes nothing above. Parse
 * failure → []. A leaf with a dynamic head is skipped (can't be normalized).
 *
 * @internal Not on any entry since v53 (#518); the primitive `runs()` and `touches()` match over.
 */
export function leafCommandsNormalized(command: string): NormalizedLeaf[] {
  return shellEffects(command).flatMap((e) =>
    e.kind === "leaf" ? [e.leaf] : [],
  );
}

/** One thing a command does that a gate reads: a simple command, or a redirection. */
export type ShellEffect =
  | {
      readonly kind: "leaf";
      readonly leaf: NormalizedLeaf;
      /**
       * An argument word whose value bash splits into words the parser cannot
       * know: an unquoted `$F`, `${F}` or `$(…)`, or a quoted `"$@"` /
       * `"${a[@]}"`. The leaf's `args` omit it, so any of those words may be a
       * flag the leaf does not show. A quoted `"$F"` is one word, passed as
       * data, and does not count — see {@link splitsWords}.
       */
      readonly unknownWords: boolean;
      /**
       * The leaf's subcommand cannot be told where it decides its short flags
       * (`git "$SUB" -n`, `git --unknown-opt x commit -n`) — see
       * {@link subcommandUnknown}.
       */
      readonly unknownSubcommand: boolean;
    }
  | { readonly kind: "redirect"; readonly redirect: LeafRedirect };

/**
 * The simple commands AND every redirection of a command line, from one parse
 * (testbud#470).
 *
 * Bash attaches a redirection to a STATEMENT, and a statement can be a group
 * (`{ …; } > f`), a subshell, a loop, an `if`, a function definition, a
 * declaration (`export X=1 > f`), a test (`[[ … ]] > f`) or nothing at all
 * (`> f`, which still creates the file). A leaf carries only the redirections of
 * its own statement, so reading writes off the leaves dropped every one of those
 * shapes. Here every statement's redirections are effects of their own, whatever
 * its command is — the parser keeps each redirection on a `Stmt`, so no shape is
 * enumerated and a construct bash adds later is covered too. Order: statements
 * as the walk meets them, each one's leaf before its redirections. Parse
 * failure → `[]`.
 */
export function shellEffects(command: string): readonly ShellEffect[] {
  const file = parseOrNull(command);
  return file ? statements(file).flatMap(stmtEffects) : [];
}

/** The command parsed, or `null` when the parser cannot read it. */
function parseOrNull(src: string): ShNode | null {
  const parsed = parseShell(src);
  return parsed.kind === "ok" ? parsed.file : null;
}

/** Every statement of a parsed command, in walk order. */
function statements(file: Readonly<ShNode>): readonly ShNode[] {
  const out: ShNode[] = [];
  walk(file, (node) => {
    if (nodeType(node) === "Stmt") out.push(node);
    return true;
  });
  return out;
}

/** One statement's effects: its simple command, then its redirections. */
function stmtEffects(stmt: Readonly<ShNode>): readonly ShellEffect[] {
  const redirs = stmt.Redirs ?? [];
  const leaf = stmt.Cmd ? normalizeCallExpr(stmt.Cmd, redirs) : null;
  return [
    ...(leaf
      ? [
          {
            kind: "leaf",
            leaf,
            unknownWords:
              programArgs(stmt.Cmd?.Args ?? []).some(splitsWords) ||
              resolveWords(stmt.Cmd?.Args ?? []).wrapperPathname,
            unknownSubcommand: leafSubcommandUnknown(stmt.Cmd?.Args ?? []),
          } as const,
        ]
      : []),
    ...normalizeRedirects(redirs).map(
      (redirect) => ({ kind: "redirect", redirect }) as const,
    ),
  ];
}

/** {@link subcommandUnknown} over a simple command's words, wrappers resolved, slots kept. */
function leafSubcommandUnknown(words: readonly Readonly<ShWord>[]): boolean {
  const { resolved } = resolveWords(words);
  return subcommandUnknown(programName(resolved[0] ?? ""), resolved.slice(1));
}

/**
 * The words the program itself receives, past any wrapper: `env A="$X" git
 * push` gives git `push`, and the wrapper's own words are not its arguments.
 * A leaf exists only for a CallExpr, whose `Args` are words.
 */
function programArgs(
  words: readonly Readonly<ShWord>[],
): readonly Readonly<ShWord>[] {
  return words.slice(resolveWords(words).at + 1);
}

// ===========================================================================
// A COMMAND HANDED TO ANOTHER PROGRAM (testbud#460). `bash -c "git push -f"`
// parses as ONE simple command, `bash`, whose third word is a string: to the
// grammar that string is data, and only the program `bash` makes it code. So a
// gate keyed on the leaf saw `bash` and allowed the push it was written to
// block (measured against real bash: 53 of the 61 pushing forms were allowed).
//
// Two answers, and deliberately nothing in between:
//
//  - READ. `<shell> -c '<literal>'` with nothing else on the shell, and
//    `eval '<literal>' …`. The string is parsed again by the same parser and
//    its effects join the command's, as if typed directly. Literal means the
//    parser knows every byte: no `$VAR`, no `$(…)`.
//  - HIDDEN. Every other way a program in {@link SHELL_HEADS} or
//    {@link RUNNER_HEADS} is handed a command — options on the shell, a
//    dynamic string, a shell reading stdin, `find -exec`, `su`, `env -S`,
//    `xargs` adding words from stdin, … — is reported with the program's name.
//    The gate runtime turns a gate's `allow` into an `ask` on it.
//
// Reading only the plain forms is the point: learning every option grammar of
// every runner is unbounded, and what is not read is asked about, never
// allowed in silence. A CLOSED world, said out loud: a program not in these two
// tables (a script file, `python -c`, `make`, `npx`, `ssh`) is not looked into.
// ===========================================================================

/** The shells whose `-c '<literal>'` is read. One grammar parses all of them. */
const SHELL_HEADS: ReadonlySet<string> = new Set([
  "sh",
  "bash",
  "dash",
  "zsh",
  "ksh",
  "mksh",
  "ash",
]);

/**
 * Programs that run a command handed to them in their argv — and are NOT in
 * {@link WRAPPER_HEADS}, whose tail is already resolved in place. `su` and
 * `runuser` start a shell even with no argument; the rest need one.
 */
const RUNNER_HEADS: ReadonlySet<string> = new Set([
  "exec",
  "builtin",
  "setsid",
  "stdbuf",
  "ionice",
  "chrt",
  "taskset",
  "flock",
  "script",
  "watch",
  "parallel",
  "su",
  "runuser",
  "sg",
  "chroot",
  "unshare",
  "nsenter",
  "doas",
  "pkexec",
]);

/** `find` actions that run a command. */
const FIND_EXEC: ReadonlySet<string> = new Set([
  "-exec",
  "-execdir",
  "-ok",
  "-okdir",
]);

/** How deep strings are re-parsed: real agent commands nest at most once. */
const MAX_NESTED_DEPTH = 4;
/** The largest nested string that is re-parsed, in UTF-16 units. */
const MAX_NESTED_LENGTH = 256 * 1024;

/** Why a handed-on command could not be read. */
export type HiddenReason =
  /** `bash -c "$CMD"`, `eval "$X"`: the string is not literal. */
  | "dynamic-command-string"
  /** `$CMD`, `$G push -f`, `$(which git) push`: the program itself is not literal. */
  | "dynamic-program"
  /**
   * `git push $F`: the program the gate asked about gets words from an
   * unquoted expansion, which may be the flag it asked about. Reported by the
   * gate runtime, not by {@link readShell} — whether it matters depends on the
   * question (see the leaf's `unknownWords`).
   */
  | "dynamic-argument"
  /** A shell with options or arguments beyond a bare `-c '<literal>'`. */
  | "shell-options"
  /** A shell with no `-c` and no script: it runs whatever arrives on stdin. */
  | "stdin-fed-shell"
  /** A program that runs a command it is handed (`find -exec`, `su`, `env -S`, …). */
  | "runner"
  /** Nested deeper than {@link MAX_NESTED_DEPTH}. */
  | "too-deep"
  /** A nested string longer than {@link MAX_NESTED_LENGTH}. */
  | "too-large"
  /** A literal nested string the parser rejects. */
  | "parse-error"
  /**
   * The command itself does not parse. Bash runs a script line by line, so the
   * lines before a broken one still run (`git push -f` then a stray `fi`
   * pushes); the command is not empty;
   * {@link HiddenCommand.runner} is `""` because nothing handed it on.
   */
  | "unparsable";

/** One place a command was handed on and could not be read. */
export interface HiddenCommand {
  /**
   * The program that was handed it: `bash`, `find`, `env`, …; for
   * `dynamic-program`, the word that stands for the program as written
   * (`$CMD`, `$DIR/git`, or `$(…)` for a command substitution).
   */
  readonly runner: string;
  readonly reason: HiddenReason;
}

/** What a command line does, read through the plain nested forms. */
export interface ShellReading {
  /** {@link shellEffects} of the line, then of every string read inside it. */
  readonly effects: readonly ShellEffect[];
  /** Every nested command string that was read, outermost first. */
  readonly inner: readonly string[];
  /** Every place a command was handed on and not read. */
  readonly hidden: readonly HiddenCommand[];
  /**
   * True when a statement carries a command construct other than a plain
   * `CallExpr` (for example a `DeclClause` such as `export -p`) that
   * {@link stmtEffects} does not turn into a leaf or redirect. Such a
   * construct can read or print state, so a caller must not treat the visible
   * leaves as the whole command.
   */
  readonly unaccounted: boolean;
}

/** What one simple command hands on. */
type Carried =
  | { readonly kind: "none" }
  | { readonly kind: "read"; readonly runner: string; readonly text: string }
  | { readonly kind: "hidden"; readonly hidden: HiddenCommand };

const NONE: Carried = { kind: "none" };
const hiddenBy = (runner: string, reason: HiddenReason): Carried => ({
  kind: "hidden",
  hidden: { runner, reason },
});

/**
 * {@link shellEffects}, followed into the commands the line hands to a shell or
 * to `eval` in the plain form, and a {@link HiddenCommand} for every other
 * hand-off. A command line without a shell, `eval` or runner is parsed once.
 *
 * @internal — the reading behind the Bash gate's words (`runs`, `writesTo`, …)
 * and its ask-on-hidden rule.
 */
export function readShell(command: string): ShellReading {
  const file = parseOrNull(command);
  return file ? readFile(file, 0) : UNPARSABLE_READING;
}

const UNPARSABLE_READING: ShellReading = {
  effects: [],
  inner: [],
  hidden: [{ runner: "", reason: "unparsable" }],
  unaccounted: false,
};

const EMPTY_READING: ShellReading = {
  effects: [],
  inner: [],
  hidden: [],
  unaccounted: false,
};

/**
 * Command node kinds that only group or control nested `Stmt` nodes (which
 * this walk visits separately). Every other non-`CallExpr` command — a
 * `DeclClause` (`export -p`), `ArithmCmd`, `TestClause`, `FuncDecl`, or a
 * construct a later parser adds — is an executable node whose effects the
 * leaf/redirect list does not describe.
 */
const GROUPING_COMMANDS: ReadonlySet<string> = new Set([
  "BinaryCmd",
  "Subshell",
  "Block",
  "IfClause",
  "WhileClause",
  "UntilClause",
  "TimeClause",
  "CoprocClause",
]);

/** True when a leading NAME=value assignment has an expansion that may change state. */
function hasDynamicAssignment(cmd: Readonly<ShNode>): boolean {
  const dynamicWord = (word: Readonly<ShNode>): boolean => {
    let dynamic = false;
    walk(word, (node) => {
      const kind = nodeType(node);
      if (kind && !["Word", "Lit", "SglQuoted", "DblQuoted"].includes(kind)) {
        dynamic = true;
        return false;
      }
      return true;
    });
    return dynamic;
  };
  const stateChangingExpansion = (word: Readonly<ShNode>): boolean => {
    let changing = false;
    walk(word, (node) => {
      const kind = nodeType(node);
      if (!kind || ["Word", "Lit", "SglQuoted", "DblQuoted"].includes(kind))
        return true;
      if (kind === "ParamExp") {
        const fields = node as unknown as Record<string, unknown>;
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
          const value = fields[key];
          return Array.isArray(value) ? value.length > 0 : Boolean(value);
        });
        if (!modified) return true;
      }
      changing = true;
      return false;
    });
    return changing;
  };
  if (
    (cmd.Assigns ?? []).some((a) => {
      const array = (a as { readonly Array?: readonly Readonly<ShNode>[] })
        .Array;
      const words = [a.Value, ...(Array.isArray(array) ? array : [])].filter(
        (w): w is Readonly<ShNode> => Boolean(w),
      );
      return words.some((w) => dynamicWord(w));
    })
  )
    return true;
  // `env NAME=$((...)) cmd` stores the assignment in Args; wrapperLayers consumes
  // it, so a state-changing expansion there can alter PATH without a leaf flag.
  // A plain `NAME="$VAR"` is already tracked as an unresolved assignment.
  const args = cmd.Args ?? [];
  if (!args.length) return false;
  const probe = slotsOf(args).map((w) => w.value);
  return wrapperLayers(probe).envAssignmentAt.some((i) => {
    const word = args[i];
    return (
      word !== undefined && (stateChangingExpansion(word) || splitsWords(word))
    );
  });
}

/** True when any statement has a command other than a plain `CallExpr` and the grouping kinds. */
function hasUnaccountedCommand(file: Readonly<ShNode>): boolean {
  let found = false;
  walk(file, (node) => {
    if (found) return false;
    if (nodeType(node) !== "Stmt") return true;
    const cmd = node.Cmd;
    if (!cmd) return true;
    const kind = nodeType(cmd);
    if (kind === "CallExpr") {
      // An assignment-only statement (`PATH=./scripts; rm …`) is a CallExpr
      // with no Args: it has no leaf, and its persistent shell state is not
      // modeled, so later leaves cannot be trusted as destroy-only.
      if (!node.Cmd.Args?.length || hasDynamicAssignment(node.Cmd)) {
        found = true;
        return false;
      }
      return true;
    }
    if (GROUPING_COMMANDS.has(kind)) return true;
    found = true;
    return false;
  });
  return found;
}

function readFile(file: Readonly<ShNode>, depth: number): ShellReading {
  const stmts = statements(file);
  const nested = stmts.map((st) => followCarried(st, depth));
  return {
    effects: [
      ...stmts.flatMap(stmtEffects),
      ...nested.flatMap((r) => r.effects),
    ],
    inner: nested.flatMap((r) => r.inner),
    hidden: nested.flatMap((r) => r.hidden),
    unaccounted:
      hasUnaccountedCommand(file) || nested.some((r) => r.unaccounted),
  };
}

/** Read one statement's hand-off: parse a literal string, or say why not. */
function followCarried(stmt: Readonly<ShNode>, depth: number): ShellReading {
  const call = stmt.Cmd;
  const c = call && nodeType(call) === "CallExpr" ? carriedBy(call) : NONE;
  if (c.kind === "none") return EMPTY_READING;
  if (c.kind === "hidden") return { ...EMPTY_READING, hidden: [c.hidden] };
  const hide = (reason: HiddenReason): ShellReading => ({
    ...EMPTY_READING,
    hidden: [{ runner: c.runner, reason }],
  });
  if (depth + 1 > MAX_NESTED_DEPTH) return hide("too-deep");
  if (c.text.length > MAX_NESTED_LENGTH) return hide("too-large");
  const file = parseOrNull(c.text);
  if (file === null) return hide("parse-error");
  const inner = readFile(file, depth + 1);
  // The inner command starts where the outer program was moved to
  // (`env -C dir sh -c '…'`); a `cd` inside it stays inside it.
  const outer = call ? normalizeCallExpr(call, []) : null;
  return {
    effects: outer
      ? inner.effects.map((e) => underDirectory(e, outer))
      : inner.effects,
    inner: [c.text, ...inner.inner],
    hidden: inner.hidden,
    unaccounted: inner.unaccounted,
  };
}

/** An effect of a nested command, placed under the directory its shell started in. */
function underDirectory(
  e: ShellEffect,
  outer: Pick<NormalizedLeaf, "chdir" | "chdirWritten">,
): ShellEffect {
  if (outer.chdir === null) return e;
  if (e.kind === "leaf")
    return {
      ...e,
      leaf: {
        ...e.leaf,
        chdir: nestChdir(outer.chdir, e.leaf.chdir ?? undefined),
        chdirWritten: nestChdir(
          outer.chdirWritten,
          e.leaf.chdirWritten ?? undefined,
        ),
      },
    };
  const { target, written, writes } = e.redirect;
  if (target === null || target.startsWith("~") || !writes) return e;
  return {
    kind: "redirect",
    redirect: {
      ...e.redirect,
      target: nestChdir(outer.chdir, target),
      written: nestChdir(outer.chdirWritten, written ?? undefined),
    },
  };
}

/**
 * What a simple command hands on, decided on its words after the wrapper table
 * resolved them — so `sudo sh -c '…'` reads like `sh -c '…'`. A dynamic program
 * (`$G push`, `sudo $CMD`) names no program at all, so it is hidden: whatever it
 * holds could be the command the gate was written to block.
 */
function carriedBy(call: Readonly<ShNode>): Carried {
  const words = call.Args ?? [];
  const { probe, resolved, at } = resolveWords(words);
  const wrapped = wrapperHides(probe, at);
  if (wrapped !== null) return hiddenBy(wrapped, "runner");
  if (resolved[0]?.includes(DYNAMIC_WORD))
    return hiddenBy(sourceText(words[at]) ?? "$(…)", "dynamic-program");
  const head = programName(resolved[0] ?? "");
  const args = resolved.slice(1);
  const argWords = words.slice(at + 1);
  if (SHELL_HEADS.has(head)) return shellCarries(head, args, argWords);
  if (head === "eval") return evalCarries(args, argWords);
  if (head === "find")
    return args.some((a) => FIND_EXEC.has(a))
      ? hiddenBy("find", "runner")
      : NONE;
  return RUNNER_HEADS.has(head) && (args.length > 0 || SHELL_STARTERS.has(head))
    ? hiddenBy(head, "runner")
    : NONE;
}

/**
 * Runners that start a shell reading stdin even with no argument. Measured on
 * util-linux: `printf 'echo X' | unshare` (and `nsenter`, `script`) prints X;
 * `setsid`, `chroot` and `flock` refuse to run without one.
 */
const SHELL_STARTERS: ReadonlySet<string> = new Set([
  "su",
  "runuser",
  "unshare",
  "nsenter",
  "script",
]);

/**
 * The wrappers that hand on MORE than the argv the wrapper table resolves:
 * `xargs` appends words it reads from stdin, `env -S STR` splits a string into
 * a command, `sudo -s`/`-i` runs one through a shell and `sudo -e`/`--edit`
 * opens the operands in an editor instead of running them. `at` is how many words
 * the table dropped; when it dropped none the head is itself a wrapper with no
 * command after it, and its options are all its words.
 */
function envSplitOption(option: string): boolean {
  if (/^-[^-]*S/.test(option)) return true;
  const name = option.split("=", 1)[0] ?? "";
  return (
    name.length > 2 &&
    name.startsWith("--") &&
    "--split-string".startsWith(name)
  );
}

function wrapperHides(probe: readonly string[], at: number): string | null {
  const region = at > 0 ? probe.slice(0, at) : probe;
  const optionsAfter = (name: string): readonly string[] => {
    const i = region.indexOf(name);
    return i < 0 ? [] : region.slice(i + 1).filter((w) => w.startsWith("-"));
  };
  if (at > 0 && region.includes("xargs")) return "xargs";
  if (optionsAfter("env").some(envSplitOption)) return "env";
  return optionsAfter("sudo").some(sudoModeOption) ? "sudo" : null;
}

/** `<shell> -c '<literal>'` is read; a script operand is out of scope; the rest hides. */
function shellCarries(
  shell: string,
  args: readonly string[],
  argWords: readonly Readonly<ShWord>[],
): Carried {
  if (args.length === 2 && args[0] === "-c") {
    const text = literalText(argWords[1]);
    return text === null
      ? hiddenBy(shell, "dynamic-command-string")
      : { kind: "read", runner: shell, text };
  }
  const first = args[0];
  // An argument the parser could not resolve (`"$FLAG"`) may be `-c`: hidden.
  if (first !== undefined && first.includes("\u0000"))
    return hiddenBy(shell, "dynamic-command-string");
  if (first !== undefined && !first.startsWith("-") && !first.startsWith("+"))
    return NONE; // `bash deploy.sh`: a literal script file, not looked into
  return hiddenBy(
    shell,
    args.some((a) => /^-[a-zA-Z]*c/.test(a))
      ? "shell-options"
      : "stdin-fed-shell",
  );
}

/** `eval A B …` runs its literal arguments joined by spaces. */
function evalCarries(
  args: readonly string[],
  argWords: readonly Readonly<ShWord>[],
): Carried {
  if (args.length === 0) return NONE;
  if (args[0]?.startsWith("-")) return hiddenBy("eval", "shell-options");
  const texts = argWords.map(literalText);
  return texts.every(isLiteral)
    ? { kind: "read", runner: "eval", text: texts.join(" ") }
    : hiddenBy("eval", "dynamic-command-string");
}

/**
 * A word with its parameter references kept as references
 * (`"${CLAUDE_PROJECT_DIR}"/x.sh` → `$CLAUDE_PROJECT_DIR/x.sh`), or `null` when
 * another part varies (command substitution, arithmetic, process substitution).
 *
 * A caller that needs the FILE a word names cannot use the `~`-for-`$HOME`
 * reading, which gives up on every other parameter:
 * `$CLAUDE_PROJECT_DIR/.claude/hooks/x.sh` has to survive, because a file
 * resolver matches it by suffix.
 */
function sourceText(word: Readonly<ShWord> | undefined): string | null {
  const read = readWord(word, (name) => `$${name}`);
  return read.kind === "known" ? read.value : null;
}

/**
 * Every simple command's argv, POSITIONALLY, each word reconstructed at source
 * level — the primitive a caller needs to tell an EXECUTED PROGRAM from a DATA
 * OPERAND.
 *
 * 🔴 WHY POSITION, AND WHY A THIRD EXTRACTOR. `leafCommands` DROPS the words it
 * cannot reduce to a literal, so `"$GUARD" --flag` yields `["--flag"]` — a
 * dynamic head silently promotes an argument into head position, which is worse
 * than useless to a positional reader. `leafCommandsNormalized` skips such a leaf
 * outright AND basenames the head, so `./hooks/x.sh` loses the path a file
 * resolver needs. This one keeps every word in its slot (an unreconstructable
 * word becomes `""`) and keeps the head's spelling.
 *
 * Wrappers are still resolved through (`env FOO=1 bash x.sh` → `bash x.sh`)
 * using the same wrapper table as the normalized extractor, not a second copy.
 *
 * 🔴 ONLY THE LEAVES THAT UNCONDITIONALLY RUN, and this used to be a blanket
 * `Walk` over every `CallExpr` in the tree. A syntactic leaf is not an executed
 * command: `false && bash hooks/pre.sh` and `true || bash hooks/pre.sh` never run
 * the hook, and `if false; then bash hooks/x.sh; fi` and a function BODY do not
 * run at all where they are written — yet all four were reported as executed
 * programs. For the one caller (coverage attribution) that is a FALSE GRANT: a
 * hook credited with a run that never happened. Same class as attributing a data
 * operand, one level up in the grammar.
 *
 * So the tree is DESCENDED, not walked, and only through positions whose children
 * always execute: a statement list, both sides of a PIPELINE, a subshell, a
 * block. `&&`/`||` contribute their LEFT side only — the right is conditional.
 * Every other construct (`if`, `while`, `until`, `for`, `case`, a function
 * declaration, `time`, …) is not entered at all: whether its body ran is a
 * runtime fact this parse cannot have, and abstaining costs one warning while
 * guessing costs a false claim that something was tested.
 *
 * ⚠️ THE MEASURED COST, stated rather than assumed: `cd /repo && bash hooks/x.sh`
 * now yields NOTHING, because the hook sits on the right of `&&`. That idiom has
 * a first-class replacement — `runHook(cmd, event, { cwd })` — which is how this
 * repo's own examples already write it.
 *
 * Parse failure → `[]`.
 */
export function leafArgvSource(command: string): string[][] {
  const file = parseOrNull(command);
  if (!file) return [];
  const out: string[][] = [];
  const emit = (node: ShNode): void => {
    if (!node.Args?.length) return;
    const argv = node.Args.map((w) => sourceText(w) ?? "");
    // `command -v x` DESCRIBES x; it does not run it. Without this the wrapper
    // table unwrapped both words and the operand looked executed.
    if (inspectsOnly(argv)) return;
    // The wrapper table keys on the BASENAME head (`/usr/bin/env` is `env`), so
    // detection runs on a basenamed copy while the returned words stay verbatim.
    // Wrappers only ever drop words off the FRONT, so a count maps the result
    // back onto the original spellings.
    const probe = [programName(argv[0] ?? ""), ...argv.slice(1)];
    const dropped = probe.length - stripWrappers(probe).argv.length;
    out.push(argv.slice(dropped));
  };
  // Both return TRUE when control provably does not continue past this node in
  // the ENCLOSING shell — the list stops there.
  const stmts = (list: readonly ShNode[] | undefined): boolean => {
    for (const st of list ?? []) if (descend(st)) return true;
    return false;
  };
  const descend = (node: ShNode | undefined): boolean => {
    if (!node) return false;
    switch (nodeType(node)) {
      case "Stmt":
        // `cmd &` runs in a background SUBSHELL, so a terminator inside it never
        // reaches this shell (measured: `exit 0 & ./x.sh` runs `./x.sh`).
        return descend(node.Cmd) && node.Background !== true;
      case "CallExpr":
        emit(node);
        return terminates(node);
      case "BinaryCmd":
        // `&&` (11) and `||` (12) short-circuit, so only X is certain; a
        // PIPELINE (`|` 13, `|&` 14) runs both sides.
        if (node.Op === PIPE_OP || node.Op === PIPE_ALL_OP) {
          descend(node.X);
          descend(node.Y);
          // Each side of a pipeline is its own subshell — `exit 0 | cat; ./x.sh`
          // runs `./x.sh` (measured).
          return false;
        }
        return descend(node.X);
      case "Subshell":
        stmts(node.Stmts);
        return false; // `( exit 0 ); ./x.sh` runs `./x.sh` (measured)
      case "Block":
        return stmts(node.Stmts); // `{ exit 0; }; ./x.sh` does NOT (measured)
      case "FuncDecl":
        // A declaration executes nothing, so it neither contributes leaves nor
        // terminates: `f() { exit 0; }; ./x.sh` runs `./x.sh` (measured).
        return false;
      default:
        // A conditional or deferred body — not entered, because whether it ran
        // is a runtime fact this parse cannot have. But whether control REACHES
        // the next statement is a separate question, and if the body can
        // terminate the shell the answer is unknown, so the list stops here.
        return mayTerminate(node);
    }
  };
  stmts(file.Stmts);
  return out;
}

/**
 * Does this simple command end the shell, so that nothing after it in the same
 * list runs? MEASURED against bash 5.2 and dash on 2026-08-12 — the numbers and
 * the disagreement below are why this is not read off a POSIX table:
 *
 * ```
 *                                     bash            dash
 * exit 0; ./x.sh                      x NOT run       x NOT run
 * return 0; ./x.sh                    x RAN (+error)  x NOT run
 * exec ./x.sh; echo AFTER             AFTER not run   AFTER not run
 * exec > /dev/null; ./x.sh            x RAN           x RAN
 * ```
 *
 *  - `exit` — unconditional, both shells.
 *  - `return` — the two shells DISAGREE at top level: bash prints "can only
 *    `return' from a function or sourced script" and carries on; dash stops.
 *    `leafArgvSource` never enters a `FuncDecl`, so every `return` it can see is
 *    one of those top-level ones. Where the shells disagree the rule is to
 *    abstain, and for a coverage probe abstaining means NOT crediting what
 *    follows — so it truncates. Under bash that under-credits by one line; the
 *    other choice would be a false grant under `/bin/sh`, which is the shell
 *    `spawnSync(..., { shell: true })` actually uses.
 *  - `exec` — only with a command. `exec > file` (redirections and nothing else)
 *    just rewires the current shell and execution continues; that is the neighbour
 *    this rule would most easily get wrong, and the measurement above is why it
 *    does not. The exec'd program itself is emitted as a leaf like any other.
 */
function terminates(call: ShNode): boolean {
  const head = literalText(call.Args?.[0]);
  if (head === "exit" || head === "return") return true;
  // `exec` with at least one more word. A word that is only an option
  // (`exec -c`) counts too: mistaking it for a terminator drops later leaves,
  // which is the silent direction.
  return head === "exec" && (call.Args?.length ?? 0) > 1;
}

/**
 * Could this un-entered construct end the shell? A conservative YES stops the
 * statement list, because `if [ -z "$X" ]; then exit 1; fi; bash hooks/x.sh` does
 * not necessarily reach the hook (measured: with the branch taken, `./x.sh` does
 * NOT run).
 *
 * Deliberately conservative in the direction of SILENCE: an `exit` that could
 * only ever run inside a nested subshell still stops the list, costing one
 * coverage line. The common guard shape is untouched — a conditional containing
 * no terminator answers `false`, so `if …; then echo warn; fi; bash hooks/x.sh`
 * still attributes the hook.
 */
function mayTerminate(node: ShNode): boolean {
  let found = false;
  walk(node, (n) => {
    if (found) return false;
    // A function BODY is not executed where it is written, so a `return`/`exit`
    // inside one says nothing about control here.
    if (nodeType(n) === "FuncDecl") return false;
    if (nodeType(n) === "CallExpr" && terminates(n)) found = true;
    return !found;
  });
  return found;
}

/**
 * Is this leaf an INSPECTION rather than an execution? Then it contributes no
 * executed program, however script-shaped its operand.
 *
 * Same family as the interpreter's parse-only flags (`bash -n`, `node --check`):
 * a word that turns "run this" into "tell me about this". Bash 5.2's own
 * `help command`: *"Execute a simple command or display information about
 * commands."*
 *
 * MEASURED, bash 5.2, with a marker file the script touches — `ran` is whether
 * the operand actually executed:
 *
 * ```
 *   command -v ./pre.sh     ran=no    prints ./pre.sh
 *   command -V ./pre.sh     ran=no    prints "./pre.sh is ./pre.sh"
 *   command -pv ./pre.sh    ran=no
 *   command -vp ./pre.sh    ran=no
 *   command -Vp ./pre.sh    ran=no
 *   command -p ./pre.sh     ran=YES   ← -p is a PATH choice, not an inspection
 *   command ./pre.sh        ran=YES
 * ```
 *
 * ⚠️ THE REST OF THE WRAPPER TABLE WAS ASKED THE SAME QUESTION, and `command` is
 * the only member with an inspect-only mode. Run against this build, the
 * neighbours the finding names attribute NOTHING ALREADY — not by a rule, but
 * because they are not wrappers at all, so their operand is never reached:
 *
 * ```
 *   commandRefs("type hooks/pre.sh")   → []      (ran=no)
 *   commandRefs("which hooks/pre.sh")  → []      (ran=no)
 *   commandRefs("hash hooks/pre.sh")   → []      (ran=no)
 * ```
 *
 * `sudo -v` (validate) and `sudo -l` (list) take no command operand, so there is
 * nothing to attribute; `xargs -t` PRINTS what it runs and then runs it, so it
 * is not an inspection. Deliberately left out: `env`, `nice`, `timeout`,
 * `nohup` — none has an inspect mode (`--help`/`--version` exit without an
 * operand, so they cannot misattribute one).
 *
 * ⚠️ SCOPED TO THE COVERAGE EXTRACTOR ON PURPOSE. `leafArgvSource` has exactly
 * one caller and it is attribution; the SAFETY extractor (`leafCommands`, a
 * blanket walk) is untouched, keeping the opposite default established when the
 * statement-list truncation landed.
 */
function inspectsOnly(argv: readonly string[]): boolean {
  if (programName(argv[0] ?? "") !== "command") return false;
  for (const w of argv.slice(1)) {
    if (!w.startsWith("-") || w === "-") return false; // reached the operand
    if (w === "--") return false;
    if (/^-[pvV]+$/.test(w) && /[vV]/.test(w)) return true;
  }
  return false;
}

/** `BinaryCmd.Op` for `|` and `|&` — the two that run BOTH sides (sh-syntax `BinCmdOperator`). */
const PIPE_OP = 13;
const PIPE_ALL_OP = 14;

/** Normalize a Stmt's redirections into {@link LeafRedirect}s (source order). */
function normalizeRedirects(redirs: readonly ShRedirect[]): LeafRedirect[] {
  return redirs.map((r) => {
    const fd = Number(r.N?.Value);
    const target = readWord(r.Word);
    const known = target.kind === "known" ? target : null;
    return {
      op: REDIR_OP_NAMES.get(r.Op) ?? String(r.Op),
      target: known?.value ?? null,
      written: known?.written ?? null,
      fd: Number.isInteger(fd) ? fd : null,
      writes: WRITE_REDIR_OPS.has(r.Op),
    };
  });
}

/** Collect a CallExpr's leading `NAME=value` env-assignments into a name→value map. */
function collectAssigns(node: ShNode): Map<string, string | null> {
  const assigns = new Map<string, string | null>();
  for (const a of node.Assigns ?? []) {
    const name = a.Name?.Value;
    if (!name) continue;
    // A naked `NAME=` has no Value word → empty string; a dynamic RHS → null.
    const value = a.Value ? readWord(a.Value) : null;
    if (value === null) assigns.set(name, "");
    else assigns.set(name, value.kind === "known" ? value.value : null);
  }
  return assigns;
}

/** A simple command's words past its wrappers, and what the wrappers said. */
interface Resolved {
  /** The program and its arguments, a placeholder where a word is dynamic. */
  readonly words: readonly KnownWord[];
  readonly envAssigns: ReadonlyMap<string, string | null>;
  readonly chdir: string | null;
  readonly chdirWritten: string | null;
  readonly wrapperExecutables: readonly string[];
  readonly wrapperEnvOutput: boolean;
  readonly wrapperUnresolvedValueWords: boolean;
  readonly wrapperInspectsOnly: boolean;
  readonly wrapperChroot: boolean;
  readonly executable: string;
}

/** Resolve through any command-wrapper (`env`/`command`/`sudo`/`timeout`/…). */
function pastWrappers(
  words: readonly KnownWord[],
  raw: readonly KnownWord[],
): Resolved {
  const values = words.map((w) => w.value);
  const {
    at,
    envAssigns,
    chdirs,
    wrapperAt,
    wrapperEnvOutput,
    unresolvedValueWords,
    wrapperInspectsOnly,
    wrapperChroot,
  } = wrapperLayers(values);
  const written = words.map((w) => w.written);
  return {
    words: words.slice(at),
    envAssigns,
    chdir: chdirOf(values, chdirs),
    chdirWritten: chdirOf(written, chdirs),
    wrapperExecutables: wrapperAt.map((i) => raw[i]?.value ?? ""),
    wrapperEnvOutput,
    wrapperUnresolvedValueWords: unresolvedValueWords,
    wrapperInspectsOnly,
    wrapperChroot,
    executable: raw[at]?.value ?? "",
  };
}

/**
 * {@link pastWrappers} with every dynamic word still in its slot: dropped
 * first, `sudo -u $U git push -f` read as `sudo -u git push -f`, the option
 * took `git` as its value, and the leaf became `push -f`. When the dynamic word
 * lands where the program would be (`sudo $CMD`, `env $X git push -f`) the slot
 * cannot be resolved, and the leaf is read with the word dropped: the gate then
 * answers about the words it can see, and `readShell` reports the program as
 * hidden.
 */
function resolveLeaf(
  words: readonly KnownWord[],
  raw: readonly KnownWord[],
): Resolved {
  const placed = pastWrappers(words, raw);
  if (isKnown(placed.words[0]?.value ?? "")) return placed;
  const known = (w: KnownWord): boolean => isKnown(w.value);
  return pastWrappers(words.filter(known), raw.filter(known));
}

/**
 * Normalize a single CallExpr node (plus the redirections of the `Stmt` that
 * wraps it) to a {@link NormalizedLeaf}, or null if it isn't one / has a dynamic head.
 */
function normalizeCallExpr(
  node: ShNode,
  redirs: readonly ShRedirect[],
): NormalizedLeaf | null {
  if (nodeType(node) !== "CallExpr" || !node.Args?.length) return null;
  const rawSlots = node.Args.map(slotOf);
  const slots = rawSlots.map((w, i) =>
    i === 0 ? { ...w, value: programName(w.value) } : w,
  );
  if (!isKnown(slots[0]?.value ?? "")) return null; // dynamic head → not normalizable
  const {
    words,
    envAssigns,
    chdir,
    chdirWritten,
    wrapperExecutables,
    wrapperEnvOutput,
    wrapperUnresolvedValueWords,
    wrapperInspectsOnly,
    wrapperChroot,
    executable,
  } = resolveLeaf(slots, rawSlots);
  const head = programName(words[0]?.value ?? "");
  const known = words.slice(1).filter((w) => isKnown(w.value));
  const args = known.map((w) => w.value);
  // Command-level assignments: the leading `CallExpr.Assigns` plus any
  // `NAME=value` words an `env` wrapper consumed on the way to the real command.
  const assigns = new Map([...collectAssigns(node), ...envAssigns]);
  // Flags are read with every dynamic word still in its slot, so the
  // subcommand is found where it really is; a slot is never itself a flag.
  const flags = buildFlags(
    head,
    words.slice(1).map((w) => w.value),
  );
  const unknownOptionWords = (node.Args ?? []).some((w) => {
    const read = readWord(w);
    return read.kind === "unknown" && read.prefix.startsWith("-");
  });
  const unresolvedValueWords =
    wrapperUnresolvedValueWords ||
    programArgs(node.Args ?? []).some((w) => readWord(w).kind === "unknown");
  return {
    head,
    executable,
    wrapperExecutables,
    argv: [head, ...args],
    args,
    words: known,
    flags,
    hasFlag: (...names) => names.some((n) => flags.has(n)),
    unknownOptionWords,
    unresolvedValueWords,
    wrapperEnvOutput,
    inspectionOnly: wrapperInspectsOnly,
    wrapperChroot,
    assigns,
    hasAssign: (...names) => names.some((n) => assigns.has(n)),
    redirects: normalizeRedirects(redirs),
    chdir,
    chdirWritten,
  };
}
