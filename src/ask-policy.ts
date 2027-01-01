/**
 * May this run ask a person anything? Read once per run, from the command line
 * and the terminal, by the composition root. Pure.
 */
import * as Result from "effect/Result";
import type { Verb } from "./cli-commands.js";
import { parseAuditFormat } from "./core/audit-flags.js";

/** "Do not ask me", in every spelling a command accepts. */
export const OPT_OUT_FLAGS = ["--yes", "-y", "--no-interactive"] as const;

/**
 * Whether the command line says {@link OPT_OUT_FLAGS "do not ask me"}. What a
 * command does INSTEAD of asking is its own: `audit` stays a read, `eval` runs
 * every matched file, `init` takes its defaults.
 */
export function optedOutOfQuestions(args: readonly string[]): boolean {
  return OPT_OUT_FLAGS.some((f) => args.includes(f));
}

/** Which of the run's streams are a terminal. */
interface Terminal {
  readonly stdin: boolean;
  readonly stdout: boolean;
}

/** What a verb needs, besides no opt-out, before it may ask. */
type AskPolicy = (at: Terminal, args: readonly string[]) => boolean;

const never = () => false;
/** With `init | tee setup.log` the questions still reach the screen. */
const stdinOnly = (at: Terminal) => at.stdin;
const bothStreams = (at: Terminal) => at.stdin && at.stdout;

/** stdout is a person's to read: no `--json` / `--md`, and no contradiction. */
function printsText(args: readonly string[]): boolean {
  return Result.match(parseAuditFormat(args), {
    onSuccess: (format) => format === "text",
    onFailure: () => false,
  });
}

/**
 * Every verb says how it may ask, and a new one does not compile until it does.
 * The same answer covers the programs a verb starts: `migrate` asks nothing
 * itself, but the package manager it runs may.
 */
const POLICY: Readonly<Record<Verb, AskPolicy>> = {
  init: stdinOnly,
  migrate: stdinOnly,
  eval: bothStreams,
  audit: (at, args) => bothStreams(at) && printsText(args),
  compile: never,
  eject: never,
  lint: never,
  test: never,
  generate: never,
  "hook-runtime": never,
};

/** Whether `testbud <verb> <args>` may ask, with these streams. */
export function mayAsk(
  verb: Verb,
  args: readonly string[],
  at: Terminal,
): boolean {
  return !optedOutOfQuestions(args) && POLICY[verb](at, args);
}
