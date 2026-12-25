/**
 * Does each command an instruction file, skill or subagent tells the agent to
 * run name something the repository declares? A package script, a make target,
 * a Cargo or .NET project. The detector behind `instruction-command-resolves`:
 * pure over two models, the commands (`./documented-commands.ts`) and what each
 * directory declares (`./project-facts.ts`). Nothing is executed.
 *
 * 🔴 DEAD ONLY WHEN EVERY CANDIDATE DIRECTORY FAILS, and only on what a static
 * read can decide. A command whose answer lives outside the declared files is
 * undecidable and stays silent: a runner that falls back to a dependency's bin
 * (`pnpm vitest`, `bun tsc`: an audit has no `node_modules`), a flag that moves
 * the command (`--filter`, `-C`, `--prefix`), a placeholder (`<file>`, `$X`).
 *
 * A MISSING PROJECT FILE (no Makefile, no `Cargo.toml`, no .NET project) is a
 * finding only when a literal `cd <dir>` before the command names the folder.
 * Without one the prose usually means a folder it names in words ("from
 * `docs/`", the repository the skill is used in), so that candidate is set
 * aside rather than judged; a missing target in a Makefile that is there, or a
 * missing script in a `package.json` that is there, still counts. Without a
 * `cd`, a script is looked up in every `package.json` on the way up from each
 * candidate, not only the nearest; after one, the nearest decides, as it does
 * for the runner.
 *
 * A command no `cd` placed is also tried from the folders the prose of its
 * section names (`named`: "The docs app lives in `apps/docs/`" over a
 * `pnpm run x`): one that runs it, or cannot be judged, clears it. Those
 * folders never fault it.
 *
 * TODO(#383): a folder the prose names only by a word that is no path
 * ("in the docs app"), or in another section, is not tried.
 */
import {
  builtinOf,
  closest,
  isPlaceholder,
  judgeRunner,
  words,
  type RunnerProject,
  type ScriptProblem,
} from "./command-runners.js";
import type { CommandWord, DocumentedCommand } from "./documented-commands.js";
import { npmScriptRef, scriptNames } from "./package-scripts.js";
import { dirChain, type DirFacts, type ProjectFacts } from "./project-facts.js";

/** Why a command fails. A tagged union: each reason is its own fact. */
export type CommandProblem =
  | ScriptProblem
  | {
      readonly kind: "missing-target";
      readonly target: string;
      readonly makefile: string;
      readonly hint?: string;
    }
  | { readonly kind: "no-makefile"; readonly dir: string }
  | {
      readonly kind: "no-project";
      readonly tool: "dotnet" | "cargo";
      readonly dir: string;
    };

/** What one candidate directory says about a command. */
export type Judgement =
  | { readonly kind: "resolves" }
  /** The answer is not in the files a static read sees. */
  | { readonly kind: "undecidable" }
  | { readonly kind: "dead"; readonly problem: CommandProblem };

/** A command no candidate directory runs, and why it fails from the first. */
export type DeadCommand<C extends DocumentedCommand = DocumentedCommand> = C & {
  readonly problem: CommandProblem;
};

const RESOLVES: Judgement = { kind: "resolves" };
const UNDECIDABLE: Judgement = { kind: "undecidable" };

/** What a directory that is not in the facts declares: nothing. */
const NOTHING: DirFacts = {
  scripts: { kind: "absent" },
  hasServerJs: false,
  packages: [],
  make: { kind: "no-makefile" },
  cargoToml: false,
  dotnetProject: false,
};

/** Each argument's text; a word that varies reads `null`. */
const textsOf = (argv: readonly CommandWord[]): readonly (string | null)[] =>
  argv.map((w) => (w.kind === "literal" ? w.text : null));

/** Arguments that move the command somewhere this read does not follow. */
const MOVERS: ReadonlySet<string> = words(
  "--filter -F workspace workspaces -w --workspace --prefix -C " +
    "--dir --directory --cwd -f --file --makefile -r --recursive " +
    "--manifest-path --project --solution",
);

/** Arguments that make a missing script succeed: `npm run --if-present x` exits 0. */
const TOLERATES_MISSING: ReadonlySet<string> = words("--if-present");

/** Whether an argument takes the command out of this read: a mover or `--if-present`, alone or as `--flag=value`. */
const moves = (arg: string | null): boolean => {
  const flag = arg?.split("=")[0];
  return (
    flag !== undefined && (MOVERS.has(flag) || TOLERATES_MISSING.has(flag))
  );
};

/** The directory's facts, or nothing when the scan did not read it. */
const factsAt = (project: ProjectFacts, dir: string): DirFacts =>
  project[dir] ?? NOTHING;

/** The nearest directory at or above `dir` with a `package.json`, or `null`. */
export function nearestPackage(
  project: ProjectFacts,
  dir: string,
): string | null {
  return (
    dirChain(dir).find((d) => factsAt(project, d).scripts.kind !== "absent") ??
    null
  );
}

/** The arguments that are make targets: not a flag, an assignment or a job count. */
const makeTargets = (args: readonly string[]): readonly string[] =>
  args.filter((a) => !a.startsWith("-") && !a.includes("=") && !isCount(a));

/** A job count (`make -j 4`): digits only. */
const isCount = (a: string): boolean => a !== "" && !Number.isNaN(Number(a));

/** The first target a known Makefile lacks, as a finding, or `RESOLVES`. */
function missingTarget(
  args: readonly string[],
  make: Extract<DirFacts["make"], { readonly kind: "known" }>,
): Judgement {
  const target = makeTargets(args)
    .filter((t) => !isPlaceholder(t))
    .find((t) => !make.targets.includes(t));
  if (target === undefined) return RESOLVES;
  const hint = closest(target, make.targets);
  const problem = {
    kind: "missing-target",
    target,
    makefile: make.makefile,
  } as const;
  return {
    kind: "dead",
    problem: hint === undefined ? problem : { ...problem, hint },
  };
}

/** `make [targets]`: each target is a rule of the Makefile in the directory. */
function judgeMake(
  args: readonly string[],
  facts: DirFacts,
  dir: string,
): Judgement {
  const make = facts.make;
  switch (make.kind) {
    case "no-makefile":
      return { kind: "dead", problem: { kind: make.kind, dir } };
    case "unknown":
      return UNDECIDABLE;
    case "known":
      return missingTarget(args, make);
  }
}

/** Options of `dotnet run|build|test` that take the next word as their value. */
const DOTNET_VALUED: ReadonlySet<string> = words(
  "-c --configuration -f --framework -r --runtime -o --output -v " +
    "--verbosity -a --arch --os -e --environment --launch-profile -lp " +
    "--filter -l --logger -s --settings",
);

/** Whether every positional word before `--` is an option's value. */
function onlyOptionValues(args: readonly string[]): boolean {
  const own = args.includes("--") ? args.slice(0, args.indexOf("--")) : args;
  return own.every(
    (a, i) => a.startsWith("-") || DOTNET_VALUED.has(own[i - 1] ?? ""),
  );
}

/** `dotnet run|build|test` with no project named: a project file is in the directory. */
function judgeDotnet(
  args: readonly string[],
  facts: DirFacts,
  dir: string,
): Judgement {
  const [sub, ...rest] = args;
  if (!["run", "build", "test"].includes(sub ?? "") || !onlyOptionValues(rest))
    return UNDECIDABLE;
  return facts.dotnetProject
    ? RESOLVES
    : { kind: "dead", problem: { kind: "no-project", tool: "dotnet", dir } };
}

/** Cargo subcommands that need no `Cargo.toml`. */
const CARGO_ANYWHERE: ReadonlySet<string> = words(
  "install uninstall new init search login logout help version " +
    "owner yank binstall generate install-update info",
);

/** `cargo <sub>`: a `Cargo.toml` in the directory or above it. */
function judgeCargo(
  args: readonly string[],
  project: ProjectFacts,
  dir: string,
): Judgement {
  const sub = args.find((a) => !a.startsWith("-") && !a.startsWith("+"));
  if (sub === undefined || CARGO_ANYWHERE.has(sub)) return UNDECIDABLE;
  return dirChain(dir).some((d) => factsAt(project, d).cargoToml)
    ? RESOLVES
    : { kind: "dead", problem: { kind: "no-project", tool: "cargo", dir } };
}

/** The arguments before the first one that varies: nothing past a placeholder is judged. */
function literalPrefix(args: readonly (string | null)[]): readonly string[] {
  const end = args.indexOf(null);
  return (end === -1 ? args : args.slice(0, end)).filter(
    (a): a is string => a !== null,
  );
}

/** The programs this detector judges: a scan keeps only their commands. */
export const isJudgedTool = (head: string): boolean =>
  head === "make" ||
  head === "dotnet" ||
  head === "cargo" ||
  builtinOf(head) !== undefined;

/** One command, judged from one candidate directory. */
export function judgeFrom(
  argv: readonly CommandWord[],
  project: ProjectFacts,
  dir: string,
): Judgement {
  const texts = textsOf(argv);
  const head = texts.at(0);
  const rest = texts.slice(1);
  if (head === null || head === undefined || rest.some(moves))
    return UNDECIDABLE;
  const args = literalPrefix(rest);
  switch (head) {
    case "make":
      return judgeMake(args, factsAt(project, dir), dir);
    case "dotnet":
      return judgeDotnet(args, factsAt(project, dir), dir);
    case "cargo":
      return judgeCargo(args, project, dir);
    default:
      return builtinOf(head) === undefined
        ? UNDECIDABLE
        : judgeRunner(head, args, runnerProjectAt(project, dir));
  }
}

/** The nearest `package.json` from `dir`, as a runner reads it, or `null`. */
function runnerProjectAt(
  project: ProjectFacts,
  dir: string,
): RunnerProject | null {
  const at = nearestPackage(project, dir);
  if (at === null) return null;
  const { scripts, hasServerJs, packages } = factsAt(project, at);
  return {
    manifest: at === "" ? "package.json" : `${at}/package.json`,
    names: scriptNames(scripts),
    packages,
    verdict: (name) => npmScriptRef({ scripts, hasServerJs }, name),
  };
}

/** A problem that says a project file is absent, rather than what it lacks. */
const isMissingProject = (problem: CommandProblem): boolean =>
  problem.kind === "no-makefile" || problem.kind === "no-project";

/**
 * The directories a command is judged from: its candidates, and for a package
 * runner no `cd` placed, every directory with a `package.json` above each.
 */
function candidatesOf(
  cmd: Readonly<DocumentedCommand>,
  project: ProjectFacts,
): readonly string[] {
  const head = cmd.argv.at(0);
  const runner = head?.kind === "literal" && builtinOf(head.text) !== undefined;
  if (!runner || cmd.movedByCd) return cmd.cwds;
  const above = cmd.cwds.flatMap((d) =>
    dirChain(d).filter((a) => factsAt(project, a).scripts.kind !== "absent"),
  );
  return [...new Set([...cmd.cwds, ...above])];
}

/** Why a command is dead from every candidate, or `null` when one runs it. */
function problemOf(
  cmd: Readonly<DocumentedCommand>,
  project: ProjectFacts,
): CommandProblem | null {
  const judged = candidatesOf(cmd, project)
    .map((d) => judgeFrom(cmd.argv, project, d))
    .filter(
      (j) => cmd.movedByCd || j.kind !== "dead" || !isMissingProject(j.problem),
    );
  const [first] = judged;
  if (first?.kind !== "dead") return null;
  const dead =
    judged.every((j) => j.kind === "dead") && !clearedNearby(cmd, project);
  return dead ? first.problem : null;
}

/** Whether a folder the prose around the command names runs it, or cannot judge it. */
const clearedNearby = (
  cmd: Readonly<DocumentedCommand>,
  project: ProjectFacts,
): boolean =>
  cmd.named.some((d) => judgeFrom(cmd.argv, project, d).kind !== "dead");

/**
 * Every command no candidate directory runs, in the order given.
 *
 * @param commands - the documented commands, as the scan read them.
 * @param project - what each directory they may run from declares.
 */
export function deadCommands<C extends DocumentedCommand>(
  commands: readonly C[],
  project: ProjectFacts,
): readonly DeadCommand<C>[] {
  return commands.flatMap((cmd) => {
    const problem = problemOf(cmd, project);
    return problem === null ? [] : [{ ...cmd, problem }];
  });
}
