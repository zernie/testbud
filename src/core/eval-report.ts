/**
 * What the trigger-rate measurement returns (`TriggerRateReport`), which the
 * audit reads, and a check serialized to plain data (`CheckJSON`), which
 * `src/check.ts` re-exports. Pure data, no behaviour.
 */
import type { ServedTally } from "./served-tally.js";

/**
 * A check serialized to plain data — what `Check.toJSON()` returns.
 *
 * @public
 */
export interface CheckJSON {
  readonly kind: string;
  readonly [field: string]: unknown;
}

/**
 * Aggregated cost / latency / tokens across a measurement's runs.
 */
export interface ArmUsage {
  /** The cost the runs reported; a floor when `costUnreportedRuns` > 0. */
  readonly totalCostUsd: number;
  /** Mean over the runs that reported a cost; 0 when none did (see `costUnreportedRuns`). */
  readonly meanCostUsd: number;
  /**
   * Runs whose harness reported no cost. Absent in a report recorded before
   * the count existed, which reads as 0.
   */
  readonly costUnreportedRuns?: number;
  /** Mean wall-clock ms per run; 0 for an arm with no run. */
  readonly meanDurationMs: number;
  readonly totalInputTokens: number;
  readonly totalOutputTokens: number;
  /**
   * Runs whose harness reported no input and output tokens. Absent in a
   * report recorded before the count existed, which reads as 0.
   */
  readonly tokensUnreportedRuns?: number;
  readonly totalCacheCreationTokens: number;
  readonly totalCacheReadTokens: number;
}

/**
 * Per-prompt trigger result: how many of its trials fired.
 */
export interface PromptTriggerStat {
  readonly prompt: string;
  readonly fired: number;
  readonly trials: number;
  /** `fired / trials` (0 when no trials). */
  readonly rate: number;
}

/**
 * What `measureTriggerRate` returns: how often a skill fired on prompts it
 * should match (recall) and, when irrelevant prompts were given, on ones it
 * should not.
 */
export interface TriggerRateReport {
  /** Overall fraction of relevant runs in which the behaviour fired (recall, 0..1). */
  readonly rate: number;
  /** Total relevant runs (prompts × trials). */
  readonly n: number;
  readonly perPrompt: readonly PromptTriggerStat[];
  /**
   * Which model served the scored runs, per requested model; `mixed` when two
   * models served one request's runs, which makes the report incomplete and
   * writes no lock. Absent on a report recorded before it was tallied.
   *
   * @beta
   */
  readonly experimental_served?: ServedTally;
  /**
   * Fraction of *irrelevant* runs that wrongly fired (lower is better). Present
   * only when `TriggerRateSpec.irrelevantPrompts` was given AND at least one of
   * those runs did not error — absent means not measured, never 0%.
   */
  readonly falsePositiveRate?: number;
  /**
   * `relevantFired / (relevantFired + irrelevantFired)` — of all firings, the
   * share on the right prompts. Present only when irrelevant prompts were
   * measured (see `falsePositiveRate`) AND something fired (undefined when nothing fired at all). Pairs with `rate`
   * (recall) to catch a skill that fires on everything _or_ nothing.
   */
  readonly precision?: number;
  /** Per-prompt stats for the irrelevant set. Present with irrelevant prompts. */
  readonly perIrrelevant?: readonly PromptTriggerStat[];
  /**
   * Competitor skills co-installed via `TriggerRateSpec.installSet`. `0`
   * (the default) means the skill was measured **ISOLATED** — so `rate` is an
   * UPPER bound on real recall and `falsePositiveRate` a LOWER bound, because
   * selection is competitive (a populated harness can evict or out-compete the
   * description). A non-zero count is the whole-harness measurement.
   */
  readonly competitors: number;
  /**
   * The plugin namespace the skills actually installed under — the `<plugin>`
   * half of the `<plugin>:<skill>` id `check.skill` matches.
   *
   * Reported because with `skillsDir` the name is chosen by the packager, not by
   * the caller, so the single most common cause of a 0% run was a value the
   * caller had no way to know. Optional so a report recorded before this field
   * still parses.
   */
  readonly namespace?: string;
  /**
   * Runs LOST (the timeout killed them, they crashed, the turn errored or was
   * rate-limited, or `fired` could not tell), present only when > 0. They are
   * NOT counted in `n` or as misses, and a report with any is not a
   * measurement: the eval ends incomplete (exit 3), never passed or failed.
   */
  readonly errored?: number;
  /**
   * Set when a lost run's cause reaches every run (another model answered
   * it, a refused login, a rate limit past its retries): no run started after
   * it. `why` is that run's loss, `notRun` the runs that never started. A
   * report with one is not a measurement: no lock is written and the eval is
   * incomplete, never a lower rate.
   *
   * @beta
   */
  readonly experimental_stopped?: {
    readonly why: string;
    readonly notRun: number;
  };
  /** Cost / tokens SPENT across all runs (relevant + irrelevant) — feeds the cost summary. */
  readonly usage: ArmUsage;
  /**
   * Present when the driver's harness measures trigger-rate on an EXPERIMENTAL
   * basis (copied from `EvalDriver.experimental`) — the number is not
   * validated and can be wrong. `formatTriggerRateReport` prints it as a loud
   * caveat. Absent = a supported, trustworthy measurement (Claude Code).
   */
  readonly experimental?: string;
}
