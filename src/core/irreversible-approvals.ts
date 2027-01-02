/**
 * DETECTOR: the Bash commands a skill's `allowed-tools:` pre-approves in advance
 * that cannot be undone.
 *
 * `allowed-tools:` is a PRE-APPROVAL (see `./lethal-trifecta.ts`): while the
 * skill is active the listed commands run without a permission prompt. A grant
 * narrowed to `Bash(rm -rf:*)` or `Bash(git push --force:*)` therefore lets the
 * agent destroy files or remote history with nobody asked. The lethal-trifecta
 * check does not say so: `rm` deletes, it does not read a secret or send data
 * out, so it is not one of the three legs.
 *
 * The reading is done by the Bash effect classifier (`./bash-effects.ts`): the
 * pattern inside `Bash(…)` is turned into the command prefix it approves
 * (`rm -rf:*` → `rm -rf`) and parsed to its leaves, so wrappers (`sudo rm -rf`,
 * `env X=1 git push --force`), short/long flags (`-f`/`--force`, `--hard`) and
 * quoting are read as Bash reads them instead of by a regex.
 *
 * What it flags (`IrreversibleKind`):
 *  - `delete-files` — `rm`, `rmdir`, `unlink`, `shred`, and `git clean` with
 *    force (`-f`/`--force`), which removes untracked files for good;
 *  - `force-push` — `git push` with `--force`/`-f` (not `--force-with-lease`);
 *  - `reset-hard` — `git reset --hard`;
 *  - `drop-database` — `DROP`/`TRUNCATE` passed to a SQL client (`psql`,
 *    `mysql`, `mariadb`, `sqlite3`).
 *
 * What it stays silent on: a bare `Bash` (no restriction — lethal-trifecta
 * already names it as a leg tool), a grant whose pattern names no irreversible
 * command (`Bash(git status:*)`), and anything the classifier cannot read — a
 * miss is a false negative, never a false alarm. The rule built on this is in
 * the `experimental` group: off by default, never in the audit score.
 */
import { readShell, type NormalizedLeaf } from "./bash-effects.js";
import type { AllowedToolEntry } from "./allowed-tools.js";
import {
  gitTriggered,
  PUSH_VALUE_OPTIONS,
  suppliesPrivateRead,
} from "./git-config-callbacks.js";
import { restriction } from "./whole-grant.js";

/** What a pre-approved command destroys. */
export type IrreversibleKind =
  | "delete-files"
  | "force-push"
  | "reset-hard"
  | "drop-database";

/** One `allowed-tools:` entry that pre-approves a command that cannot be undone. */
export interface IrreversibleApproval {
  /** The entry as written, e.g. `Bash(rm -rf:*)`. */
  readonly entry: string;
  readonly kind: IrreversibleKind;
  /** The deed, in the words a finding prints: "deletes files". */
  readonly what: string;
}

const WHAT: Readonly<Record<IrreversibleKind, string>> = {
  "delete-files": "deletes files",
  "force-push": "force-pushes, which can overwrite remote history",
  "reset-hard": "resets hard, which discards uncommitted work",
  "drop-database": "drops or truncates database objects",
};

/** Programs that delete what they are given. */
const DELETE_HEADS: ReadonlySet<string> = new Set([
  "rm",
  "rmdir",
  "unlink",
  "shred",
]);

/** Clients that run SQL given on the command line. */
const SQL_HEADS: ReadonlySet<string> = new Set([
  "psql",
  "mysql",
  "mariadb",
  "sqlite3",
]);

/** SQL that removes schema or rows for good. */
// `TRUNCATE(X, D)` is a scalar numeric function, not the destructive statement.
const SQL_DESTRUCTIVE = /\bDROP\b|\bTRUNCATE\b(?!\s*\()/i;

/** SQL client options whose value is a SQL statement the client runs. */
const SQL_COMMAND_OPTIONS: Readonly<Record<string, ReadonlySet<string>>> = {
  psql: new Set(["-c", "--command"]),
  mysql: new Set(["-e", "--execute"]),
  mariadb: new Set(["-e", "--execute"]),
};

/** No SQL command option for this client. */
const NO_SQL_OPTIONS: ReadonlySet<string> = new Set();

/** sqlite3 options that consume the next word as a value (not SQL to run). */
const SQLITE_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  "-init",
  "-separator",
  "-newline",
  "-nullvalue",
  "-mmap",
  "-pagecache",
  "-lookaside",
  "-maxsize",
  "-vfs",
  "-heap",
  "-deserialize",
]);

/** sqlite3 options whose value is a SQL statement the client runs. */
const SQLITE_COMMAND_OPTIONS: ReadonlySet<string> = new Set(["-cmd", "--cmd"]);

/** The SQL run by a sqlite3 `-cmd` option, then the remaining arguments. */
function sqliteCommandSql(rest: readonly string[]): readonly string[] {
  const sql = rest.at(0);
  return sql === undefined
    ? []
    : [sql, ...sqliteStatements(rest.slice(1), false)];
}

/** sqlite3 arguments before the database path: options and their values. */
function sqliteOptions(
  arg: string,
  rest: readonly string[],
): readonly string[] {
  if (arg === "--") return sqliteStatements(rest, false);
  if (arg === "-" || !arg.startsWith("-")) return sqliteStatements(rest, true);
  if (SQLITE_COMMAND_OPTIONS.has(arg)) return sqliteCommandSql(rest);
  return sqliteStatements(
    SQLITE_VALUE_OPTIONS.has(arg) ? rest.slice(1) : rest,
    false,
  );
}

/** The SQL statements among sqlite3's arguments; the first positional is the database. */
function sqliteStatements(
  args: readonly string[],
  databaseSeen = false,
): readonly string[] {
  const arg = args.at(0);
  if (arg === undefined) return [];
  const rest = args.slice(1);
  if (databaseSeen) return [arg, ...sqliteStatements(rest, true)];
  return sqliteOptions(arg, rest);
}

/** The SQL statements passed to a client through `option value` or `option=value`. */
function optionSql(
  args: readonly string[],
  options: ReadonlySet<string>,
): readonly string[] {
  const arg = args.at(0);
  if (arg === undefined) return [];
  const rest = args.slice(1);
  if (options.has(arg)) {
    const sql = rest.at(0);
    return sql === undefined ? [] : [sql, ...optionSql(rest.slice(1), options)];
  }
  const attached = [...options]
    .filter((option) => arg.startsWith(`${option}=`))
    .map((option) => arg.slice(option.length + 1));
  return [...attached, ...optionSql(rest, options)];
}

/** The SQL statements passed on the command line to a SQL client. */
function sqlStatements(
  head: string,
  args: readonly string[],
): readonly string[] {
  if (head === "sqlite3") return sqliteStatements(args);
  return optionSql(args, SQL_COMMAND_OPTIONS[head] ?? NO_SQL_OPTIONS);
}

/** String literals, quoted identifiers, and comments in SQL. */
const SQL_NON_EXECUTABLE =
  /'[^']*'|"[^"]*"|`[^`]*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?\*\//g;

/** SQL with string literals and comments removed, leaving executable code. */
function executableSql(sql: string): string {
  return sql.replace(SQL_NON_EXECUTABLE, " ");
}

/** SQLite argument text without dot-command lines (their payload is not SQL). */
function sqliteExecutableSql(sql: string): string {
  return sql
    .split(/\r?\n/)
    .map((line) => (/^\s*\./.test(line) ? "" : line))
    .join("\n");
}

/** The Bash tool's name in Claude Code's `allowed-tools` vocabulary. */
const BASH_TOOL = "Bash";

/** Global git options that take a value before the subcommand (`git -C dir push`). */
const GIT_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--super-prefix",
  "--config-env",
  "--",
]);

/** Remove one matched quote pair only when it encloses the whole restriction. */
function unwrapQuotes(pattern: string): string {
  const trimmed = pattern.trim();
  const quote = ['"', "'"].find(
    (candidate) =>
      trimmed.length >= 2 &&
      trimmed.startsWith(candidate) &&
      trimmed.endsWith(candidate),
  );
  return quote === undefined ? trimmed : trimmed.slice(1, -1).trim();
}

/** True when the restriction leaves the arguments open (`:*` or ` *`). */
function hasOpenArguments(pattern: string): boolean {
  return /(?::\*|\s\*)\s*$/.test(pattern.trim());
}

/** The approved command prefix of a `Bash(…)` pattern, or "" when it is unrestricted. */
function commandPrefix(pattern: string): string {
  const bare = unwrapQuotes(pattern);
  if (bare === "" || bare === "*" || bare === ":*") return "";
  return bare.replace(/:\*$/, "").replace(/ \*$/, "").trim();
}

/** The git subcommand of a leaf's args, skipping global options and their values. */
function gitSubcommand(args: readonly string[]): string | undefined {
  const scan = args.reduce<{ skip: boolean; found: string | undefined }>(
    (acc, arg) => {
      if (acc.found !== undefined || acc.skip)
        return { skip: false, found: acc.found };
      if (GIT_VALUE_OPTIONS.has(arg)) return { skip: true, found: acc.found };
      return arg.startsWith("-") ? acc : { skip: false, found: arg };
    },
    { skip: false, found: undefined },
  );
  return scan.found;
}

/** The git subcommands that cannot be undone, and the flag that makes it so. */
const GIT_IRREVERSIBLE: ReadonlyMap<
  string,
  { readonly kind: IrreversibleKind; readonly flags: readonly string[] }
> = new Map([
  ["push", { kind: "force-push", flags: ["force", "f"] }],
  ["reset", { kind: "reset-hard", flags: ["hard"] }],
  ["clean", { kind: "delete-files", flags: ["force", "f"] }],
]);

/** Options that consume the next git clean argument as data. */
const CLEAN_VALUE_OPTIONS: ReadonlySet<string> = new Set(["--exclude"]);

/** Dry-run setting and next-word consumption of one git argument. */
interface DryRunStep {
  readonly flag: boolean | null;
  readonly skip: boolean;
}

function dryRunOption(sub: string, arg: string): DryRunStep {
  if (arg === "--dry-run") return { flag: true, skip: false };
  if (arg === "--no-dry-run") return { flag: false, skip: false };
  if (arg.startsWith("--")) {
    const valueOpts = sub === "push" ? PUSH_VALUE_OPTIONS : CLEAN_VALUE_OPTIONS;
    return { flag: null, skip: valueOpts.has(arg) };
  }
  if (arg.length < 2 || !arg.startsWith("-"))
    return { flag: null, skip: false };
  const cluster = arg.slice(1);
  const marker = sub === "push" ? "o" : sub === "clean" ? "e" : null;
  const at = marker === null ? -1 : cluster.indexOf(marker);
  const scanned = at === -1 ? cluster : cluster.slice(0, at);
  return {
    flag: scanned.includes("n") ? true : null,
    skip: at !== -1 && at === cluster.length - 1,
  };
}

/** Dry-run state after one git argument; `--` stops option parsing. */
type DryRunState = {
  readonly dryRun: boolean;
  readonly stopped: boolean;
  readonly skip: boolean;
};

function nextDryRunState(
  state: DryRunState,
  arg: string,
  sub: string,
): DryRunState {
  if (state.stopped) return state;
  if (state.skip) return { dryRun: state.dryRun, stopped: false, skip: false };
  if (arg === "--") return { dryRun: state.dryRun, stopped: true, skip: false };
  const step = dryRunOption(sub, arg);
  return {
    dryRun: step.flag === null ? state.dryRun : step.flag,
    stopped: false,
    skip: step.skip,
  };
}

/**
 * True when a git push/clean leaf runs in dry-run mode, so it changes nothing.
 * `-n, --dry-run` previews the work; `--no-dry-run` turns it off again.
 */
function gitDryRun(args: readonly string[], sub: string): boolean {
  if (sub !== "push" && sub !== "clean") return false;
  return args.reduce((state, arg) => nextDryRunState(state, arg, sub), {
    dryRun: false,
    stopped: false,
    skip: false,
  }).dryRun;
}

/** A git leaf's arguments after its subcommand, skipping global options and values. */
function subcommandArgs(args: readonly string[]): readonly string[] {
  let skip = false;
  let seen = false;
  return args.filter((arg) => {
    if (seen) return true;
    if (skip) {
      skip = false;
      return false;
    }
    if (GIT_VALUE_OPTIONS.has(arg)) {
      skip = true;
      return false;
    }
    if (arg.startsWith("-")) return false;
    seen = true;
    return false;
  });
}

/** True when an exact `git reset` ends in --hard mode. */
function gitResetHard(args: readonly string[]): boolean {
  let hard = false;
  for (const arg of args) {
    if (arg === "--") break;
    if (arg === "--hard") hard = true;
    else if (
      arg === "--soft" ||
      arg === "--mixed" ||
      arg === "--merge" ||
      arg === "--keep"
    )
      hard = false;
  }
  return hard;
}

/** True when `git clean` has an effective force flag outside an -e/--exclude payload. */
function gitCleanForced(args: readonly string[], exact: boolean): boolean {
  let skip = false;
  let forced = false;
  for (const arg of args) {
    if (skip) {
      skip = false;
      continue;
    }
    if (arg === "--") break;
    if (arg === "-e" || arg === "--exclude") {
      skip = true;
      continue;
    }
    if (arg.startsWith("--exclude=")) continue;
    if (arg === "--no-force") {
      if (exact) forced = false;
      continue;
    }
    if (arg === "--force") {
      if (!exact) return true;
      forced = true;
      continue;
    }
    if (arg.length < 2 || !arg.startsWith("-") || arg.startsWith("--"))
      continue;
    const cluster = arg.slice(1);
    const e = cluster.indexOf("e");
    const scanned = e === -1 ? cluster : cluster.slice(0, e);
    if (scanned.includes("f")) {
      if (!exact) return true;
      forced = true;
    }
    if (e !== -1 && e === cluster.length - 1) skip = true;
  }
  return forced;
}

/** True when --help/--version appears before the option terminator. */
function deleteHelpOrVersion(leaf: NormalizedLeaf): boolean {
  for (const arg of leaf.args) {
    if (arg === "--") break;
    if (arg === "--help" || arg === "--version") return true;
  }
  return false;
}

/** What a `git` leaf destroys, or null. */
function gitKind(
  leaf: NormalizedLeaf,
  exact: boolean,
): IrreversibleKind | null {
  const sub = gitSubcommand(leaf.args);
  const rule = sub === undefined ? undefined : GIT_IRREVERSIBLE.get(sub);
  // Exact push grants follow the last force flag; an open-ended grant keeps
  // the conservative presence check because later words can add `--force`.
  if (
    rule === undefined ||
    !gitTriggered({
      args: subcommandArgs(leaf.args),
      sub,
      exact,
      flagPresent:
        sub === "clean"
          ? gitCleanForced(subcommandArgs(leaf.args), exact)
          : sub === "reset" && exact
            ? gitResetHard(subcommandArgs(leaf.args))
            : leaf.hasFlag(...rule.flags),
    })
  )
    return null;
  if (exact && sub !== undefined && gitDryRun(subcommandArgs(leaf.args), sub))
    return null;
  return rule.kind;
}

/**
 * A bare name or a system bin path; a project script (`./scripts/rm`) is not
 * trusted. A bare name follows PATH, so a PATH assignment on the leaf can
 * redirect it to a project script. Paths with `..` are rejected before the
 * prefix check because the OS resolves `/usr/bin/../../tmp/rm` to `/tmp/rm`.
 */
const isTrustedExecutable = (path: string, pathAssigned: boolean): boolean => {
  if (path === "") return false;
  if (!path.includes("/")) return !pathAssigned;
  if (path.split("/").includes("..")) return false;
  return /^\/(?:usr\/)?s?bin\//.test(path);
};

const isSystemExecutable = (leaf: NormalizedLeaf): boolean => {
  if (leaf.wrapperChroot) return false;
  const pathAssigned = leaf.assigns.has("PATH");
  return (
    isTrustedExecutable(leaf.executable, pathAssigned) &&
    leaf.wrapperExecutables.every((path) =>
      isTrustedExecutable(path, pathAssigned),
    )
  );
};

/** True when sqlite3 opens the database read-only, so writes cannot run. */
function sqliteReadOnly(args: readonly string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "--" || arg === "-" || !arg.startsWith("-")) return false;
    if (arg === "-readonly" || arg === "--readonly") return true;
    if (SQLITE_VALUE_OPTIONS.has(arg) || SQLITE_COMMAND_OPTIONS.has(arg)) i++;
  }
  return false;
}

function sqlKind(
  leaf: NormalizedLeaf,
  exact: boolean,
): IrreversibleKind | null {
  if (!SQL_HEADS.has(leaf.head)) return null;
  const statements = sqlStatements(leaf.head, leaf.args);
  const reopens = statements.some((sql) => /^\s*\.open(?:\s|$)/i.test(sql));
  if (leaf.head === "sqlite3" && exact && sqliteReadOnly(leaf.args) && !reopens)
    return null;
  const destructive = (sql: string) => {
    const executable = executableSql(
      leaf.head === "sqlite3" ? sqliteExecutableSql(sql) : sql,
    );
    const checked =
      leaf.head === "sqlite3"
        ? executable
            .split(";")
            .filter(
              (statement) =>
                !/^\s*EXPLAIN(?:\s+QUERY\s+PLAN)?\b/i.test(statement),
            )
            .join(";")
        : executable;
    return SQL_DESTRUCTIVE.test(checked);
  };
  return statements.some(destructive) ? "drop-database" : null;
}

/** What running one leaf destroys, or null when it is not one of the four. */
function leafKind(leaf: NormalizedLeaf, ex: boolean): IrreversibleKind | null {
  if (leaf.inspectionOnly) return null;
  if (!isSystemExecutable(leaf)) return null;
  if (DELETE_HEADS.has(leaf.head))
    return deleteHelpOrVersion(leaf) ? null : "delete-files";
  return leaf.head === "git" ? gitKind(leaf, ex) : sqlKind(leaf, ex);
}

/** What running the approved command prefix destroys, or null. */
function kindOfCommand(
  command: string,
  exact: boolean,
): IrreversibleKind | null {
  const reading = readShell(command);
  if (reading.hidden.length > 0) return null;
  // An unaccounted construct (for example an uninvoked function definition)
  // means the leaves do not prove what the grant runs; abstain.
  if (reading.unaccounted) return null;
  const kinds = reading.effects.flatMap((e) =>
    e.kind === "leaf" ? [leafKind(e.leaf, exact)] : [],
  );
  return kinds.find((k) => k !== null) ?? null;
}

/**
 * True when a `Bash(…)` restriction pattern pins a command that can only
 * destroy — it neither reads private data nor sends data out, so it supplies
 * none of the lethal-trifecta legs (`rm -rf`, `git reset --hard`). A force
 * push is NOT here: it sends repository data to a remote.
 */
export function destroysWithoutReading(pattern: string): boolean {
  const reading = readShell(commandPrefix(pattern));
  // A hidden hand-off (`env -S`, `xargs`, `sudo -s`, `sudo -e`) can run
  // anything, so the visible leaves do not prove the grant is destroy-only.
  // A statement the leaf reader does not model (`export -p`, `declare -p`,
  // …) can also read or print state, so it keeps the legs too.
  if (reading.hidden.length > 0) return false;
  if (reading.unaccounted) return false;
  const effects = reading.effects;
  const exact = !hasOpenArguments(pattern);
  if (effects.length === 0) return false;
  return effects.every((effect) => {
    if (effect.kind !== "leaf") return false;
    if (effect.unknownWords || effect.unknownSubcommand) return false;
    if (suppliesPrivateRead(effect.leaf, exact)) return false;
    const kind = leafKind(effect.leaf, exact);
    return kind === "delete-files" || kind === "reset-hard";
  });
}

/**
 * The `allowed-tools:` entries that pre-approve a command that cannot be undone,
 * in the order they were written. Empty for a bare `Bash` and for any pattern
 * the classifier cannot read.
 */
export function irreversibleApprovals(
  entries: readonly AllowedToolEntry[],
): readonly IrreversibleApproval[] {
  return entries.flatMap((entry) => {
    if (entry.tool !== BASH_TOOL) return [];
    const pattern = restriction(entry.raw);
    if (pattern === null) return [];
    const kind = kindOfCommand(
      commandPrefix(pattern),
      !hasOpenArguments(pattern),
    );
    return kind === null ? [] : [{ entry: entry.raw, kind, what: WHAT[kind] }];
  });
}
