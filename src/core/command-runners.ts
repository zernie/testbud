/**
 * How a JavaScript package runner (`npm`, `pnpm`, `yarn`, `bun`) resolves the
 * name a documented command gives it, judged against the nearest
 * `package.json`. Part of the command-resolves detector (`./command-resolves.ts`);
 * pure, nothing runs.
 *
 * Two strengths, by what the runner does with a name it has no script for:
 *
 * - `npm run x`, `pnpm run x`, `npm test`, `npm start`: the runner fails, so a
 *   name that is not a script is a finding.
 * - `yarn run x`, `bun run x` and the bare `pnpm x`, `yarn x`, `bun x`: the
 *   runner falls back to a dependency's bin, which an audit cannot see (no
 *   `node_modules`). Reported only when the name is no builtin, no script, no
 *   declared package, and within typo reach of a script (`closest`): a typo, with a hint.
 *   TODO(#383): read the lockfile's bins, so a bin that is not a typo is told apart.
 */
import { editDistance } from "./edit-distance.js";
import type { NpmScriptVerdict } from "./package-scripts.js";

/** A name a package runner cannot run. */
export interface ScriptProblem {
  readonly kind: "missing-script";
  readonly tool: string;
  readonly script: string;
  /** Repo-relative path of the `package.json` it was looked up in. */
  readonly manifest: string;
  /** A declared script within typo reach, when there is one. */
  readonly hint?: string;
}

/** What one candidate directory says about a runner command. */
export type RunnerJudgement =
  | { readonly kind: "resolves" }
  | { readonly kind: "undecidable" }
  | { readonly kind: "dead"; readonly problem: ScriptProblem };

/** The nearest `package.json`, as a runner reads it. */
export interface RunnerProject {
  /** Repo-relative path of the manifest. */
  readonly manifest: string;
  /** The script names it declares. */
  readonly names: readonly string[];
  /** The dependency and bin names it declares. */
  readonly packages: readonly string[];
  /** How npm judges a script name against it. */
  readonly verdict: (name: string) => NpmScriptVerdict;
}

const RESOLVES: RunnerJudgement = { kind: "resolves" };
const UNDECIDABLE: RunnerJudgement = { kind: "undecidable" };

/** A set of space-separated names. */
export const words = (names: string): ReadonlySet<string> =>
  new Set(names.split(" "));

/**
 * Each runner's own subcommands: a name here is the tool's, never a script.
 * Short on purpose: a name missing from it is still judged only as a typo.
 */
const BUILTINS: Readonly<Record<string, ReadonlySet<string>>> = {
  npm: words(
    "install i ci exec x init publish pack link version view audit outdated update uninstall ls list config cache help",
  ),
  pnpm: words(
    "add install i update up upgrade remove rm uninstall un link ln unlink import rebuild rb prune fetch patch patch-commit audit list ls outdated why exec dlx create init publish pack store root bin setup env config cache deploy doctor server help licenses dedupe self-update approve-builds view info test t start",
  ),
  yarn: words(
    "add install remove upgrade up init info why dlx exec node bin cache config link unlink pack publish npm plugin set version constraints dedupe explain rebuild search patch patch-commit global audit autoclean check create import licenses list login logout outdated owner policies tag team upgrade-interactive versions help test start",
  ),
  bun: words(
    "test x repl exec install i add a remove rm update outdated link unlink pm build init create c upgrade publish patch audit info why completions help",
  ),
};

/** The runner's builtins, or `undefined` when `tool` is not a package runner. */
export const builtinOf = (tool: string): ReadonlySet<string> | undefined =>
  BUILTINS[tool];

/**
 * What a runner's subcommand does with the name after it: `run` it as a
 * script (failing without one, or falling back to a bin), or run a lifecycle
 * script of its own name (`npm test`).
 */
type SubMode =
  | { readonly kind: "run"; readonly strength: "strict" | "typo" }
  | { readonly kind: "lifecycle"; readonly script: string };

const STRICT: SubMode = { kind: "run", strength: "strict" };
const TYPO: SubMode = { kind: "run", strength: "typo" };
const lifecycle = (script: string): SubMode => ({ kind: "lifecycle", script });

/** The subcommands that run a script, per runner. */
const SCRIPT_SUBCOMMANDS: Readonly<
  Partial<Record<string, Readonly<Partial<Record<string, SubMode>>>>>
> = {
  npm: {
    run: STRICT,
    "run-script": STRICT,
    rum: STRICT,
    urn: STRICT,
    test: lifecycle("test"),
    t: lifecycle("test"),
    tst: lifecycle("test"),
    start: lifecycle("start"),
  },
  pnpm: {
    run: STRICT,
    "run-script": STRICT,
    test: lifecycle("test"),
    t: lifecycle("test"),
    start: lifecycle("start"),
  },
  yarn: { run: TYPO },
  bun: { run: TYPO },
};

/**
 * Whether a word is a placeholder for the reader to fill rather than a name:
 * `<file>`, `...`, `$VAR`, `{x}`, a glob, or a name in capitals (`TARGET`).
 * TODO(#383): a placeholder spelled as a plain word (`my-script`) is checked.
 */
export function isPlaceholder(word: string): boolean {
  const marked = ["<", ">", "...", "…", "$", "{", "}", "[", "]", "*", "?"].some(
    (c) => word.includes(c),
  );
  const capitals =
    word.length > 1 &&
    word === word.toUpperCase() &&
    word !== word.toLowerCase();
  return marked || capitals;
}

/**
 * How many edits still read as a typo of a name this long: one, and two from
 * eight characters. Two edits on a short name join unrelated words (`tsc` and
 * `test`, `vitest` and `test`).
 */
const typoReach = (name: string): number => (name.length >= 8 ? 2 : 1);

/** The declared name closest to `name`, within its typo reach, if one is. */
export function closest(
  name: string,
  names: readonly string[],
): string | undefined {
  const reach = typoReach(name);
  const near = names
    .map((n) => ({ n, d: editDistance(name, n) }))
    .filter((c) => c.d > 0 && c.d <= reach)
    .sort((a, b) => a.d - b.d || a.n.localeCompare(b.n));
  return near[0]?.n;
}

/** The finding for `name`, with a hint when a script is close. */
function missing(
  tool: string,
  name: string,
  project: RunnerProject,
): RunnerJudgement {
  const hint = closest(name, project.names);
  const problem = {
    kind: "missing-script",
    tool,
    script: name,
    manifest: project.manifest,
  } as const;
  return {
    kind: "dead",
    problem: hint === undefined ? problem : { ...problem, hint },
  };
}

/** A runner that fails on a name with no script: the name must be one. */
function strict(
  tool: string,
  name: string,
  project: RunnerProject,
): RunnerJudgement {
  if (isPlaceholder(name)) return UNDECIDABLE;
  switch (project.verdict(name).kind) {
    case "declared":
      return RESOLVES;
    case "missing":
      return missing(tool, name, project);
    case "no-manifest":
    case "malformed":
      return UNDECIDABLE;
  }
}

/** Whether the name may be a bin or a file this read cannot see. */
const mayBeElsewhere = (name: string, project: RunnerProject): boolean =>
  isPlaceholder(name) ||
  name.length < 3 ||
  name.includes(".") ||
  name.includes("/") ||
  project.packages.includes(name);

/** A runner that falls back to a bin: only a near miss of a script is a finding. */
function typo(
  tool: string,
  name: string,
  project: RunnerProject,
): RunnerJudgement {
  if (mayBeElsewhere(name, project)) return UNDECIDABLE;
  if (project.verdict(name).kind !== "missing") return RESOLVES;
  return closest(name, project.names) === undefined
    ? UNDECIDABLE
    : missing(tool, name, project);
}

/** `tool <sub> [name]` where `sub` runs a script. */
function judgeScriptSub(
  tool: string,
  mode: SubMode,
  [name, project]: readonly [string | undefined, RunnerProject],
): RunnerJudgement {
  switch (mode.kind) {
    case "lifecycle":
      return strict(tool, mode.script, project);
    case "run":
      if (name === undefined) return RESOLVES;
      return mode.strength === "strict"
        ? strict(tool, name, project)
        : typo(tool, name, project);
  }
}

/**
 * One package-runner command, judged against the nearest `package.json`.
 *
 * @param tool - the runner: `npm`, `pnpm`, `yarn` or `bun`.
 * @param args - its literal arguments, flags included.
 * @param project - the nearest manifest, or `null` when there is none.
 */
export function judgeRunner(
  tool: string,
  args: readonly string[],
  project: RunnerProject | null,
): RunnerJudgement {
  const positional = args.filter((a) => !a.startsWith("-"));
  const sub = positional.at(0);
  const name = positional.at(1);
  if (project === null || sub === undefined) return UNDECIDABLE;
  const mode = SCRIPT_SUBCOMMANDS[tool]?.[sub];
  if (mode !== undefined) return judgeScriptSub(tool, mode, [name, project]);
  // npm has no bare-script form: `npm x` is npm's own command or an error.
  if (tool === "npm" || builtinOf(tool)?.has(sub)) return UNDECIDABLE;
  return typo(tool, sub, project);
}
