/**
 * May a `test` / `eval` invocation run the scripts it found? The question is the
 * same for every harness, so it lives outside the adapter that runs them. Pure.
 */
import type { Audience, Person } from "./core/audience.js";

/**
 * What a `test`/`eval` invocation should do about actually RUNNING the discovered
 * scripts:
 * - `run`     — proceed.
 * - `confirm` — interactive human, no explicit intent: ask before firing `count`.
 * - `refuse`  — headless, no explicit intent: don't silently fire the whole tree.
 */
export type RunScriptsDecision =
  | { readonly kind: "run" }
  | {
      readonly kind: "confirm";
      readonly count: number;
      readonly person: Person;
    }
  | { readonly kind: "refuse"; readonly count: number };

export interface RunScriptsEnv {
  /** `test` is free/deterministic → always runs. `eval` spends model quota. */
  readonly kind: "test" | "eval";
  /** The user named explicit target files/globs (positional args) — clear intent. */
  readonly explicitTargets: boolean;
  /** How many script files the discovery matched. */
  readonly matchedCount: number;
  /** Who can answer. */
  readonly audience: Audience;
  /** `--all` — opt in to running the whole discovered set without a prompt. */
  readonly all: boolean;
  /** `--yes` / `--no-interactive`: for an eval, "run them all without asking". */
  readonly optedOut: boolean;
  /**
   * `--check` — VERIFY committed eval locks rather than measure. `decideLock`
   * in check mode returns only `replay` (the recorded report, no model call) or
   * `stale` (a failure), NEVER `run` — so this path cannot spend quota, and the
   * quota consent below must not stand in its way.
   *
   * Measured 2026-09-09: the CI `eval-check` step had never once executed. With
   * no lock committed anywhere, `eval --check` short-circuited on
   * `anyLocksCommitted` and returned "skip"; the first repo to commit a lock got
   * past that early return, reached this gate, and was refused exit 2. A gate
   * that is green because it never runs is the failure this repo keeps naming.
   */
  readonly lockCheck: boolean;
}

/**
 * Consent gate for a bare (no-target) `testbud eval`. `eval` runs the REAL model
 * on your subscription, and a no-target run discovers every `*.eval.*` over the
 * whole tree — so a repo with many evals fires them all and spends quota. Mirrors
 * `audit`'s read-vs-run consent (`decideExecute`): a paid, side-effecting verb
 * never fans out over an unbounded glob without either an explicit target, an
 * `--all` opt-in, or an interactive yes. `test` is free + deterministic, so it
 * always runs. Total + pure, first match wins; the IO (prompt/refuse) lives in the
 * CLI.
 */
export function decideRunScripts(o: RunScriptsEnv): RunScriptsDecision {
  const askedForByName = o.explicitTargets || o.all || o.optedOut;
  // `test` is free, and verifying a lock calls no model (see `lockCheck`).
  const free = o.kind === "test" || o.lockCheck;
  // A bounded no-target run (0 = no-op, 1 = a single obviously-intended eval) is
  // not the footgun; the footgun is fanning out over the whole tree.
  if (askedForByName || free || o.matchedCount <= 1) return { kind: "run" };
  if (o.audience.kind === "nobody")
    return { kind: "refuse", count: o.matchedCount };
  return { kind: "confirm", count: o.matchedCount, person: o.audience };
}
