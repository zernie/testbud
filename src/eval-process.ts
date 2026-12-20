/**
 * What the eval engine knows of the process it runs in, parsed ONCE at a root
 * (`testbud eval`'s child, `paid_runEval`, the audit's measure) and handed in:
 * one SNAPSHOT, every field from the same moment, taken after the user's code
 * has loaded (the child reads it after importing the eval file, since that
 * file may set its own environment). The engine reads no `process` global
 * and prints nothing itself, so a run
 * cannot ask where it runs, and every message it has is a notice the root's
 * printer renders.
 */
import type { Notify } from "./core/notice.js";
import type { ProcessFacts } from "./core/process-facts.js";
import { detectBilling, type Billing } from "./eval-cost.js";
import {
  evalApiVersionFromEnv,
  lockModeFromEnv,
  type LockMode,
} from "./eval-lock.js";

/** The process an eval runs in: its facts, and what the engine reads off its environment. */
export interface EvalProcess extends ProcessFacts {
  /** The lock mode `testbud eval --check` / `--update` set (`TESTBUD_EVAL_LOCK`), `off` without one. */
  readonly lockMode: LockMode;
  /** The behaviour epoch `.testbudrc.json` set (`TESTBUD_EVAL_API_VERSION`), 1 without one. */
  readonly evalApiVersion: number;
  /** Whether the runs' model calls are billed to a metered key. */
  readonly billing: Billing;
}

/** `facts`, with what the engine reads off their environment parsed. Pure. */
export function evalProcessOf(facts: ProcessFacts): EvalProcess {
  return {
    ...facts,
    lockMode: lockModeFromEnv(facts.env),
    evalApiVersion: evalApiVersionFromEnv(facts.env),
    billing: detectBilling(facts.env),
  };
}

/** What a root hands one eval run: the process it runs in, and where its notices go. */
export interface EvalContext {
  readonly notify: Notify;
  readonly proc: EvalProcess;
}
