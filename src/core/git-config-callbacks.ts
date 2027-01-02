/**
 * Git configuration passed on a command line that can start a program, and the
 * effective force setting of an exact `git push`.
 */
import { namesProgram } from "./git-config-programs.js";
import { HELD_ENV_NAMES } from "./srt-launch.js";

const CODE_LOADING_ENV = new Set(HELD_ENV_NAMES);
/** Variables that print diagnostics or prompts, including unresolved values. */
const DIAGNOSTIC_ENV = new Set(["LD_DEBUG", "SUDO_PROMPT"]);

const CONFIG_ENV_PREFIX = "--config-env=";
const ATTACHED_CONFIG = /^-c./;
const GIT_CONFIG_ENV = /^GIT_CONFIG_(?:COUNT|PARAMETERS|KEY_\d+|VALUE_\d+)$/i;

/** True when `pair` (`key=value`) names a program start through git config. */
function configNamesProgram(pair: string): boolean {
  const eq = pair.indexOf("=");
  return eq > 0 && namesProgram(pair.slice(0, eq), pair.slice(eq + 1));
}

/** True when `pair` (`key=envvar`) may name a program start via unknown value. */
function configEnvNamesProgram(pair: string): boolean {
  const eq = pair.indexOf("=");
  const key = eq > 0 ? pair.slice(0, eq) : pair;
  return key !== "" && namesProgram(key);
}

/** True when the git argument at `at` passes a program-naming config. */
function configCallbackAt(args: readonly string[], at: number): boolean {
  const arg = args[at] ?? "";
  if (arg === "-c") return configNamesProgram(args[at + 1] ?? "");
  if (arg === "--config-env") return configEnvNamesProgram(args[at + 1] ?? "");
  if (ATTACHED_CONFIG.test(arg)) return configNamesProgram(arg.slice(2));
  if (arg.startsWith(CONFIG_ENV_PREFIX))
    return configEnvNamesProgram(arg.slice(CONFIG_ENV_PREFIX.length));
  return false;
}

/** True when a `git` leaf's config can start a program that reads a secret. */
export function gitConfigCallback(
  args: readonly string[],
  assigns: ReadonlyMap<string, string | null>,
): boolean {
  if ([...assigns.keys()].some((name) => GIT_CONFIG_ENV.test(name)))
    return true;
  const end = args.indexOf("--");
  const scanned = end === -1 ? args : args.slice(0, end);
  return scanned.some((_arg, i) => configCallbackAt(scanned, i));
}

/** Long `git push` options that consume the next word as their value. */
export const PUSH_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  "--push-option",
  "--repo",
  "--receive-pack",
  "--exec",
]);

interface PushFlag {
  readonly force: boolean | null;
  readonly skip: boolean;
}

/** The force flag and next-word consumption of one `git push` argument. */
function pushFlag(arg: string): PushFlag {
  if (arg === "--force") return { force: true, skip: false };
  if (arg === "--no-force") return { force: false, skip: false };
  if (arg.length < 2 || !arg.startsWith("-") || arg.startsWith("--"))
    return { force: null, skip: false };
  const cluster = arg.slice(1);
  const o = cluster.indexOf("o");
  const scanned = o === -1 ? cluster : cluster.slice(0, o);
  return {
    force: scanned.includes("f") ? true : null,
    skip: o === cluster.length - 1,
  };
}

interface PushState {
  readonly forced: boolean;
  readonly stopped: boolean;
  readonly skip: boolean;
}

function pushStep(state: PushState, arg: string): PushState {
  if (state.stopped) return state;
  if (state.skip) return { forced: state.forced, stopped: false, skip: false };
  if (arg === "--") return { forced: state.forced, stopped: true, skip: false };
  if (PUSH_VALUE_OPTIONS.has(arg))
    return { forced: state.forced, stopped: false, skip: true };
  const flag = pushFlag(arg);
  if (flag.force !== null)
    return { forced: flag.force, stopped: false, skip: flag.skip };
  return { forced: state.forced, stopped: false, skip: flag.skip };
}

/**
 * The effective force setting of a `git push` command line. A later
 * `--no-force` cancels an earlier `--force`/`-f`; `--` stops option parsing,
 * and option values (`-o --no-force`) are consumed as data, not flags.
 */
export function gitPushForced(args: readonly string[]): boolean {
  return args.reduce(pushStep, { forced: false, stopped: false, skip: false })
    .forced;
}

/** True when a git leaf's irreversible flag counts: exact pushes use the last force flag. */
export function gitTriggered(input: {
  readonly args: readonly string[];
  readonly sub: string | undefined;
  readonly exact: boolean;
  readonly flagPresent: boolean;
}): boolean {
  if (input.exact && input.sub === "push") return gitPushForced(input.args);
  return input.flagPresent;
}

interface PrivateReadLeaf {
  readonly head: string;
  readonly args: readonly string[];
  readonly assigns: ReadonlyMap<string, string | null>;
  readonly unknownOptionWords: boolean;
  readonly unresolvedValueWords: boolean;
  readonly wrapperEnvOutput: boolean;
  hasFlag(...names: readonly string[]): boolean;
}

/** Open-ended `shred` accepts `--random-source=FILE`; config callbacks run code. */
export function suppliesPrivateRead(
  leaf: PrivateReadLeaf,
  exact: boolean,
): boolean {
  // `env -v`/`--debug` prints each setenv line, including an unresolved
  // assignment such as `TOKEN="$TOKEN"`, to stderr before the command runs.
  if (leaf.wrapperEnvOutput) return true;
  // A dynamic operand is dropped from `args`; a command that echoes or
  // diagnoses its operands (`rmdir -v "$TOKEN"`) can print its value.
  if (leaf.unresolvedValueWords) return true;
  // A code-loading variable (`LD_PRELOAD`, `NODE_OPTIONS`, `PATH`, …) makes the
  // executed program load bytes the grant does not name, so the executable
  // path alone does not prove the command reads nothing.
  for (const name of leaf.assigns.keys())
    if (CODE_LOADING_ENV.has(name) || DIAGNOSTIC_ENV.has(name)) return true;
  // A granted git command runs in the user's repository with its hooks and
  // config active (e.g. post-index-change, core.fsmonitor), not under
  // testbud's gitEnv(); implicit callbacks cannot be ruled out from argv.
  if (leaf.head === "git") return true;
  if (leaf.head !== "shred") return false;
  // An unresolved option word (`--random-source="$SOURCE"`) is dropped from
  // `args`, so `hasFlag` cannot see it; keep the read leg when one is present.
  const randomSource = (arg: string) => {
    const name = arg.split("=", 1)[0] ?? "";
    return (
      name.startsWith("--") &&
      name.length >= 3 &&
      "--random-source".startsWith(name)
    );
  };
  return (
    !exact ||
    leaf.hasFlag("random-source") ||
    leaf.args.some(randomSource) ||
    leaf.unknownOptionWords
  );
}
