/**
 * RUN LOSS: whether a real-model run is evidence a scorer may read, or a run
 * that was lost. The one rule every path that scores or counts a real run
 * decides by: `runEval`'s trials, the six-concept eval's run port,
 * `measureTriggerRate`, the selection runs, the audit's gate eval and its
 * reference draft.
 *
 * ONE SEAM, BEFORE ANY SCORER: {@link classifyRun} turns a raw run into a
 * tagged value, finished or lost, and only its finished branch carries a
 * {@link FinishedOut}. The trace reader every scorer reads through takes a
 * `FinishedOut`, never a raw `RunOut`, so a path that would score a lost run
 * does not type-check: loss is decided by the type of the input, not by a
 * check each caller has to remember (three rounds of review found a shape
 * that forgot it).
 *
 * WHY HERE AND NOT IN A DRIVER: loss used to be decided by each driver's
 * optional `runError` alone, and a driver can only name the failures it knows
 * about. Codex's read only its `error` and `turn.failed` events, so a run the
 * timeout killed, or one that crashed with no event (exit 101), was scored
 * as a clean "the agent did not do it": a should-not gate passed on a run that
 * never finished, `--update` recorded it and `--check` replayed it. A
 * third-party driver with no `runError` at all had the same hole. So the facts
 * every run has decide first, whatever the driver says: a run the timeout
 * killed, one a signal ended, and one that exited non-zero are lost. The
 * evidence a run completed is positive: its own exit 0, the one completion
 * signal every harness process gives. A driver's `runError` can then only ADD
 * a reason (a 429 inside a zero-exit run, a turn the harness marked failed);
 * it is never asked about a run already lost, so it cannot clear one.
 *
 * A HOOK THAT NEVER LAUNCHED (testbud#651): a hook whose command the shell
 * could not run (126/127) is non-blocking to the harness, so the run exits 0
 * and looks finished, yet it measured a harness without that hook. The
 * driver's own `parse` already reports each hook's exit, so the rule reads it
 * here, after the driver's reason: one rule for every placement (host,
 * sandbox, container) and every path. The reader is the driver whole, so the
 * parser the loss rule reads is the one the scorer reads; a run whose
 * hooks were not observable is lost only when its world registers hooks.
 *
 * A DRIVER THAT NAMES THE CAUSE (`experimental_runLoss`): the process facts
 * say a run was lost, not why; a 429 and a crash both exit 1. A driver's
 * verdict is asked on every run that started, so it can REFINE an `exited`
 * run into `rate-limited` or `setup-failed`, or add a loss to an exit 0. Its
 * answer is a closed set of lost kinds with no "finished" among them, so it
 * can move a lost run between causes but never make one evidence. A verdict
 * that throws, or returns something else, loses the run as `harness-error`.
 * Where it has no opinion on an exit 0, the driver's `runError` is asked.
 *
 * HOW FAR A LOSS REACHES ({@link lossScope}): each cause has the smallest set
 * of runs it is sure to repeat in, and the engines do not start the rest of
 * that set. A run, its case (a hook the case's project registers, a prompt
 * too large to pass), or the whole eval (a binary that is not there, a login
 * or key the harness refused, a rate limit on the account). A cause that
 * might not repeat stays at one run: a false stop ends an eval incomplete
 * for nothing.
 *
 * A RUN ANSWERED BY ANOTHER MODEL (`model-substituted`, `./served-model.ts`):
 * two served ids in one run, or one that is not the eval's first under the
 * same request (`RunWorld.served`), lose the run and stop the eval.
 *
 * ESLint refuses a read of `runError` or `experimental_runLoss` anywhere else
 * in `src/`, so a new path that scores runs cannot consult the driver's hook
 * on its own again.
 *
 * Pure.
 */
import * as Schema from "effect/Schema";
import type { Opaque } from "ts-essentials";

import { spawnFailure, type SpawnFailure } from "./child-run.js";
import type { EvalDriver, ReportedModelRun, RunOut } from "./eval-driver.js";
import type { RunLoss } from "./eval-kit/samples.js";
import type { DeclaredHook } from "./harness-driver.js";
import { unlaunchedHook } from "./hook-launch.js";
import { readModelRun } from "./parsed-model-run.js";
import { servedLoss, type ServedCheck } from "./served-model.js";

/**
 * The part of a driver the loss rule reads: its own reason a run is lost, its
 * parser, and the harness it runs (named on a fact the parser left
 * unreported). One object, so the parser the rule reads is the scorer's too.
 */
export type LossReader = Pick<
  EvalDriver,
  "runError" | "experimental_runLoss" | "parse" | "harness"
>;

/** The harness a fact names when the reader did not say which. */
const UNNAMED_HARNESS = "the eval driver's parser";

/**
 * What the run's world registers, read by the caller that built it: the hooks
 * the harness was to load. A run whose hooks the harness did not report is
 * lost only when this is not empty. `served` places the run in its eval: the
 * model that served the eval's first runs, which this one must match.
 */
export interface RunWorld {
  readonly declared: readonly DeclaredHook[];
  readonly served?: ServedCheck;
}

/** A world that registers no hook: a throwaway directory testbud made empty. */
export const NO_HOOKS: RunWorld = { declared: [] };

/**
 * What ended a lost run, as a type: the timeout, a non-zero exit, a signal,
 * the harness saying the turn failed (an error event), a hook the shell never
 * launched, hooks whose launch the harness did not report, output the
 * driver's parser could not read, a process that never started, a setup the
 * harness refused before any model call, a rate limit, or a model other than
 * the eval's own that answered the run.
 */
export type LossCause =
  | { readonly kind: "timed-out" }
  | { readonly kind: "exited"; readonly code: number }
  | { readonly kind: "signal"; readonly signal: string | null }
  | { readonly kind: "harness-error" }
  | {
      readonly kind: "hook-not-launched";
      readonly hook: string;
      readonly event: string;
      readonly exit: 126 | 127;
    }
  | { readonly kind: "hook-launch-unknown" }
  | { readonly kind: "parse-failed" }
  | { readonly kind: "not-started"; readonly code?: string }
  | { readonly kind: "setup-failed" }
  | { readonly kind: "rate-limited" }
  | { readonly kind: "model-substituted" };

/**
 * The runs a loss is sure to repeat in, and so the runs an engine does not
 * start after it: none but this one, the rest of its case, or the rest of
 * the eval (one `execute` call: one eval file).
 */
export type LossScope = "run" | "case" | "eval";

/** The kind of a run that never started, spelled once. */
const NOT_STARTED = "not-started";

/**
 * How far a loss reaches. Read by both eval engines, over the public cause (a
 * {@link LossCause} is one). A `not-started` run with a spawn code reaches as
 * far as that code says ({@link spawnFailure}).
 */

export const lossScope = (cause: RunLoss): LossScope =>
  cause.kind === NOT_STARTED && cause.code !== undefined
    ? SPAWN_SCOPE[spawnFailure(cause.code).kind]
    : LOSS_SCOPE[cause.kind];

/**
 * Each cause's reach: a new kind does not compile until it says. Only a fact
 * every run shares reaches the eval; `parse-failed` stays at one run, since a
 * parser may throw on one odd output of a harness it reads otherwise.
 */
const LOSS_SCOPE: { readonly [K in RunLoss["kind"]]: LossScope } = {
  "hook-not-launched": "case",
  "hook-launch-unknown": "case",
  "not-started": "eval",
  "setup-failed": "eval",
  "rate-limited": "eval",
  "model-substituted": "eval",
  "timed-out": "run",
  exited: "run",
  signal: "run",
  "harness-error": "run",
  "parse-failed": "run",
  "over-budget": "run",
  "run-failed": "run",
  "not-evidence": "run",
};

/** A failed spawn's reach, by what its code says. */
const SPAWN_SCOPE: { readonly [K in SpawnFailure["kind"]]: LossScope } = {
  unrunnable: "eval",
  "too-large": "case",
  overflowed: "run",
  transient: "run",
};

/** A lost run: what ended it, and the sentence that says so. */
export interface Loss {
  readonly cause: LossCause;
  readonly why: string;
}

/** How the process ended, decoded once from what the runner returned. */
type ProcessEnd =
  | {
      readonly kind: "not-started";
      readonly why: string;
      readonly code?: string;
    }
  | { readonly kind: "timed-out" }
  | { readonly kind: "exited"; readonly code: number }
  | { readonly kind: "signalled"; readonly signal: string | null };

const NotStartedSchema = Schema.Struct({
  why: Schema.String,
  code: Schema.optional(Schema.String),
});
const isNotStarted = Schema.is(NotStartedSchema);

/**
 * How `out`'s process ended: a runner's "never started" first, then the
 * timeout, then the exit code. A runner written in JavaScript may hand back
 * `null` or a negative code for a killed process: that reads as a signal,
 * never as an exit.
 */
function processEnd(out: Readonly<RunOut>): ProcessEnd {
  const said: unknown = out.experimental_notStarted;
  if (said !== undefined && said !== null) return notStartedEnd(said);
  if (out.timedOut === true) return { kind: "timed-out" };
  const code: unknown = out.code;
  return typeof code === "number" && code >= 0
    ? { kind: "exited", code }
    : { kind: "signalled", signal: out.signal ?? null };
}

/** A runner's "never started", with its reason when it gave one in the port's shape. */
function notStartedEnd(said: unknown): ProcessEnd {
  if (!isNotStarted(said))
    return {
      kind: NOT_STARTED,
      why: "the runner said the run never started",
    };
  return said.code === undefined
    ? { kind: NOT_STARTED, why: said.why }
    : { kind: NOT_STARTED, why: said.why, code: said.code };
}

/** The loss an end that is not an exit carries. */
function unexitedLoss(end: Exclude<ProcessEnd, { kind: "exited" }>): Loss {
  switch (end.kind) {
    case "not-started":
      return {
        cause:
          end.code === undefined
            ? { kind: NOT_STARTED }
            : { kind: NOT_STARTED, code: end.code },
        why: `the harness never started: ${end.why}`,
      };
    case "timed-out":
      return {
        cause: { kind: "timed-out" },
        why: "the timeout killed the run before it finished",
      };
    case "signalled":
      return signalLoss(end.signal);
  }
}

function signalLoss(signal: string | null): Loss {
  const named = signal === null ? "" : ` (${signal})`;
  return {
    cause: { kind: "signal", signal },
    why: `a signal${named} ended the run before it exited`,
  };
}

/** A non-zero exit with no cause named for it, or null for an exit 0. */
const exitLoss = (code: number): Loss | null =>
  code === 0
    ? null
    : {
        cause: { kind: "exited", code },
        why: `the harness exited ${String(code)}`,
      };

const VerdictSchema = Schema.Struct({
  kind: Schema.Literals(["rate-limited", "setup-failed", "harness-error"]),
  why: Schema.String,
});
const isVerdict = Schema.is(VerdictSchema);

/** What a driver's hook threw or returned outside its shape: a loss of this one run. */
const verdictFault = (why: string): Loss => ({
  cause: { kind: "harness-error" },
  why: `the driver could not say whether the run was lost: ${why}`,
});

/** A driver's answer read as a loss, or null for none. */
function verdictLoss(v: unknown): Loss | null {
  if (v === null || v === undefined) return null;
  if (isVerdict(v)) return { cause: { kind: v.kind }, why: v.why };
  return verdictFault(
    `its verdict is not one testbud reads (${JSON.stringify(v)})`,
  );
}

/** Ask `hook` about `out`; a throw is this run's loss, never a crash of the seam. */
function asked(
  hook: (out: Readonly<RunOut>) => unknown,
  out: Readonly<RunOut>,
): Loss | null {
  try {
    return verdictLoss(hook(out));
  } catch (e) {
    return verdictFault(
      `it threw: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

/**
 * The driver's cause for a run that exited `code`, or null. `experimental_runLoss`
 * is asked whatever the code; the older `runError` is asked about an exit 0
 * the verdict had no opinion on, as before the verdict existed, so a driver
 * spread from a built-in one with only `runError` overridden still has it read.
 */
function driverLoss(
  out: Readonly<RunOut>,
  driver: LossReader,
  code: number,
): Loss | null {
  const named = driver.experimental_runLoss;
  const verdict = named === undefined ? null : asked(named, out);
  return verdict ?? legacyLoss(out, driver.runError, code);
}

/** An older driver's `runError`, asked about an exit 0 alone. */
function legacyLoss(
  out: Readonly<RunOut>,
  legacy: LossReader["runError"],
  code: number,
): Loss | null {
  return legacy === undefined || code !== 0
    ? null
    : asked((o) => legacyVerdict(legacy(o)), out);
}

/** An older driver's `runError` reason as the cause it always meant. */
const legacyVerdict = (why: string | null) =>
  why === null ? null : ({ kind: "harness-error", why } as const);

/** Why `out` is lost before its output is read: the process, then the driver. */
function earlyLoss(out: Readonly<RunOut>, driver: LossReader): Loss | null {
  const end = processEnd(out);
  if (end.kind !== "exited") return unexitedLoss(end);
  return driverLoss(out, driver, end.code) ?? exitLoss(end.code);
}

/** Why a completed run's hooks make it no evidence, or null. */
function hookLoss(parsed: ReportedModelRun, world: RunWorld): Loss | null {
  const launch = unlaunchedHook(parsed.hooks, world.declared);
  switch (launch.kind) {
    case "launched":
    case "none-declared":
      return null;
    case "not-launched": {
      const { hook, event, exit } = launch;
      return {
        cause: { kind: "hook-not-launched", hook, event, exit },
        why: `${launch.why}. The run measured a harness without that hook`,
      };
    }
    case "cannot-tell":
      return { cause: { kind: "hook-launch-unknown" }, why: launch.why };
  }
}

/**
 * A run read by the driver's parser, decoded and normalised once, or why it
 * could not be: the parser threw, or returned a result outside the port's
 * shapes (the reason names the field).
 */
type Read =
  | { readonly kind: "read"; readonly parsed: ReportedModelRun }
  | { readonly kind: "lost"; readonly loss: Loss };

function readRun(out: Readonly<RunOut>, driver: LossReader): Read {
  try {
    const harness = driver.harness ?? UNNAMED_HARNESS;
    return { kind: "read", parsed: readModelRun(driver.parse, out, harness) };
  } catch (e) {
    const said = e instanceof Error ? e.message : String(e);
    return {
      kind: "lost",
      loss: {
        cause: { kind: "parse-failed" },
        why: `the driver's parser could not read the run: ${said}`,
      },
    };
  }
}

/**
 * A raw run, classified once: `finished`, evidence a scorer may read, with
 * what the driver's parser read of it (decoded and normalised), or `lost`,
 * with what ended it. A lost run keeps its raw output for what it billed,
 * which is never a score.
 */
export type ClassifiedRun =
  | {
      readonly kind: "finished";
      readonly out: FinishedOut;
      readonly parsed: ReportedModelRun;
    }
  | {
      readonly kind: "lost";
      readonly loss: Loss;
      readonly out: Readonly<RunOut>;
    };

/**
 * Classify `out`: the process facts first, then the driver's own cause (which
 * can name why a lost run was lost, never clear it), then the model its
 * parser says answered it (against the eval's earlier runs when `world`
 * places it in one), then what its parser reads of the run's hooks against
 * what its `world` registers. The one door to a {@link FinishedOut}.
 */
export function classifyRun(
  out: Readonly<RunOut>,
  driver: LossReader,
  world: RunWorld,
): ClassifiedRun {
  const early = earlyLoss(out, driver);
  if (early !== null) return { kind: "lost", loss: early, out };
  const read = readRun(out, driver);
  if (read.kind === "lost") return { kind: "lost", loss: read.loss, out };
  const late =
    servedLoss(read.parsed, world.served) ?? hookLoss(read.parsed, world);
  return late === null
    ? // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the brand's one door: every loss above just found this run finished.
      { kind: "finished", out: out as FinishedOut, parsed: read.parsed }
    : { kind: "lost", loss: late, out };
}

/**
 * A run the loss rule read as finished: the only run a trace reader, a
 * measure or a scorer takes. Made by {@link classifyRun} alone.
 */
export type FinishedOut = Opaque<Readonly<RunOut>, "FinishedOut">;
