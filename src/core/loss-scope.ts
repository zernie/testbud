/**
 * How far a lost run reaches: the smallest set of runs its cause is sure to
 * repeat in. Read by both eval engines, which do not start the rest of that
 * set (`./run-loss.ts` says why). Pure.
 */
import { spawnFailure, type SpawnFailure } from "./child-run.js";
import type { RunLoss } from "./eval-kit/samples.js";

/**
 * The runs a loss is sure to repeat in, and so the runs an engine does not
 * start after it: none but this one, the rest of its case, or the rest of
 * the eval (one `execute` call: one eval file).
 */
export type LossScope = "run" | "case" | "eval";

/** The kind of a run that never started, spelled once. */
export const NOT_STARTED = "not-started";

/**
 * How far a loss reaches. Read by both eval engines, over the public cause (a
 * driver's `LossCause` is one). A `not-started` run with a spawn code reaches as
 * far as that code says ({@link spawnFailure}).
 */
export const lossScope = (cause: RunLoss): LossScope =>
  cause.kind === NOT_STARTED && cause.code !== undefined
    ? SPAWN_SCOPE[spawnFailure(cause.code).kind]
    : LOSS_SCOPE[cause.kind];

/**
 * Each cause's reach: a new kind does not compile until it says. Only a fact
 * every run shares reaches the eval; `parse-failed` stays at one run, since a
 * parser may throw on one odd output of a harness it reads otherwise. A kind
 * from a later release (`~future`, which no value of this one holds) stops
 * the eval: the widest reach, so no unknown loss keeps spending.
 */
const LOSS_SCOPE: { readonly [K in RunLoss["kind"]]: LossScope } = {
  "hook-not-launched": "case",
  "hook-launch-unknown": "case",
  "instructions-missing": "case",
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
  // Which command the agent runs is the model's choice: a later trial may not.
  "stub-unanswered": "run",
  // How long a subagent works is the model's doing: a later trial may finish.
  "subagents-cut": "run",
  // A deny hook that did not hold would not hold on the next trial either.
  "intercept-not-enforced": "case",
  "~future": "eval",
};

/** A failed spawn's reach, by what its code says. */
const SPAWN_SCOPE: { readonly [K in SpawnFailure["kind"]]: LossScope } = {
  unrunnable: "eval",
  "too-large": "case",
  overflowed: "run",
  transient: "run",
};
