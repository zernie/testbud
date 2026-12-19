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
 * ESLint refuses a read of `runError` anywhere else in `src/`, so a new path
 * that scores runs cannot consult the driver's hook on its own again.
 *
 * Pure.
 */
import type { Opaque } from "ts-essentials";

import type { EvalDriver, ReportedModelRun, RunOut } from "./eval-driver.js";
import type { RunLoss } from "./eval-kit/samples.js";
import type { DeclaredHook } from "./harness-driver.js";
import { unlaunchedHook } from "./hook-launch.js";
import { readModelRun } from "./parsed-model-run.js";

/**
 * The part of a driver the loss rule reads: its own reason a run is lost, its
 * parser, and the harness it runs (named on a fact the parser left
 * unreported). One object, so the parser the rule reads is the scorer's too.
 */
export type LossReader = Pick<EvalDriver, "runError" | "parse" | "harness">;

/** The harness a fact names when the reader did not say which. */
const UNNAMED_HARNESS = "the eval driver's parser";

/**
 * What the run's world registers, read by the caller that built it: the hooks
 * the harness was to load. A run whose hooks the harness did not report is
 * lost only when this is not empty.
 */
export interface RunWorld {
  readonly declared: readonly DeclaredHook[];
}

/** A world that registers no hook: a throwaway directory testbud made empty. */
export const NO_HOOKS: RunWorld = { declared: [] };

/**
 * What ended a lost run, as a type: the timeout, a non-zero exit, a signal,
 * the harness saying the turn failed (a rate limit, an error event), a hook
 * the shell never launched, hooks whose launch the harness did not report, or
 * output the driver's parser could not read.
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
  | { readonly kind: "parse-failed" };

/**
 * Whether a loss is a fact of the run's world rather than of this one run:
 * every other run of the same world would be lost the same way, so the rest
 * of its trials are not started (they would only spend). Read by both eval
 * engines, over the public cause (a {@link LossCause} is one).
 */
export const stopsItsWorld = (cause: RunLoss): boolean =>
  WORLD_LOSS[cause.kind];

/** Each cause's answer: a new kind does not compile until it says. */
const WORLD_LOSS: { readonly [K in RunLoss["kind"]]: boolean } = {
  "hook-not-launched": true,
  "hook-launch-unknown": true,
  "timed-out": false,
  exited: false,
  signal: false,
  "harness-error": false,
  "parse-failed": false,
  "over-budget": false,
  "run-failed": false,
  "not-evidence": false,
};

/** A lost run: what ended it, and the sentence that says so. */
export interface Loss {
  readonly cause: LossCause;
  readonly why: string;
}

/** Why the process itself says the run did not complete, or null for an exit 0. */
function processLoss(out: Readonly<RunOut>): Loss | null {
  if (out.timedOut === true)
    return {
      cause: { kind: "timed-out" },
      why: "the timeout killed the run before it finished",
    };
  // A runner written in JavaScript may hand back `null` for a killed process.
  const code: unknown = out.code;
  if (code === 0) return null;
  if (typeof code === "number" && code > 0)
    return {
      cause: { kind: "exited", code },
      why: `the harness exited ${String(code)}`,
    };
  const signal = out.signal ?? null;
  const named = signal === null ? "" : ` (${signal})`;
  return {
    cause: { kind: "signal", signal },
    why: `a signal${named} ended the run before it exited`,
  };
}

/** The driver's own reason a completed run is lost, or null. */
function harnessLoss(out: Readonly<RunOut>, driver: LossReader): Loss | null {
  const why = driver.runError?.(out) ?? null;
  return why === null ? null : { cause: { kind: "harness-error" }, why };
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
 * Classify `out`: the process facts first, then the driver's own reason, then
 * what its parser reads of the run's hooks against what its `world`
 * registers. The one door to a {@link FinishedOut}.
 */
export function classifyRun(
  out: Readonly<RunOut>,
  driver: LossReader,
  world: RunWorld,
): ClassifiedRun {
  const early = processLoss(out) ?? harnessLoss(out, driver);
  if (early !== null) return { kind: "lost", loss: early, out };
  const read = readRun(out, driver);
  if (read.kind === "lost") return { kind: "lost", loss: read.loss, out };
  const hooks = hookLoss(read.parsed, world);
  return hooks === null
    ? // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the brand's one door: every loss above just found this run finished.
      { kind: "finished", out: out as FinishedOut, parsed: read.parsed }
    : { kind: "lost", loss: hooks, out };
}

/**
 * A run the loss rule read as finished: the only run a trace reader, a
 * measure or a scorer takes. Made by {@link classifyRun} alone.
 */
export type FinishedOut = Opaque<Readonly<RunOut>, "FinishedOut">;
