/**
 * The eval REPORT shapes — what the eval runners produce (an eval file's
 * `assert` receives one) and what the readers take (`compare`, `assertRates`,
 * `assertRates`, a baseline).
 *
 * They live in core, not beside the runners in `src/eval.ts`, because more than
 * one package entry speaks them: the root (`defineEval`, `testbudMatchers`) and
 * `testbud/eval` (the paid runners and the readers). Each entry imports them
 * from here, and none imports another entry's barrel. Pure data, no behaviour.
 *
 * A run scored with `checks` returns the same `EvalReport` as one scored with
 * `measure(ctx)`: each check is one 0/1 metric, and `EvalReport.checks` names
 * the check behind each such metric. So the serialized check shape (`CheckJSON`)
 * is declared here too, and `src/check.ts` re-exports it.
 */
import type { StubCall } from "./stub-rules.js";
import type { ContextEvidence } from "./context-evidence.js";
import type { UnconfinedWhy } from "./confinement.js";
import type { ServedTally } from "./served-tally.js";

/**
 * A check serialized to plain data — what `Check.toJSON()` returns and what a
 * report records about the check behind a metric.
 *
 * @public
 */
export interface CheckJSON {
  readonly kind: string;
  readonly [field: string]: unknown;
}

/**
 * Per-metric summary statistics across an arm's runs.
 *
 * @deprecated Part of the older eval shape; the cases/task/score/report form's report is what its `report` aggregator builds (`abTest` returns `AbReport`).
 * Removed in the major that removes the older eval shape.
 * @public
 */
export interface MetricStat {
  /** Mean (numbers) / fraction-true (booleans). */
  readonly mean: number;
  /** Sample standard deviation (0 when n < 2). */
  readonly std: number;
  /** Standard error of the mean (std / √n). */
  readonly se: number;
  /** Number of runs the metric was observed in. */
  readonly n: number;
  /**
   * How many trials scored 1 — set only when EVERY observed value was 0 or 1
   * (a boolean counts as 0/1). Its presence is what makes the metric a pass/fail
   * tally, judged by Wilson intervals (`experimental_verdict`). Absent for any
   * other metric, and in reports written before this field existed: those are
   * judged by Welch's test.
   */
  readonly successes?: number;
  /**
   * pass^k (τ-bench): 1 if the metric succeeded on EVERY trial, else 0. The
   * reliability question a non-deterministic harness needs — "worked every time"
   * is not "worked on average". A trial counts as a success when its value is
   * truthy (booleans true, counts > 0), so model your metric as success/fail.
   */
  readonly passK: number;
}

/**
 * Aggregated cost / latency / tokens across an arm's runs.
 *
 * @deprecated Part of the older eval shape; the cases/task/score/report form's report is what its `report` aggregator builds (`abTest` returns `AbReport`).
 * Removed in the major that removes the older eval shape.
 * @public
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
 * The result of one arm of an eval across all its trials: aggregated metrics,
 * significance stats, usage and the evidence that the context reached the model.
 * Read it from `EvalReport.arms`.
 *
 * @deprecated Part of the older eval shape; the cases/task/score/report form's report is what its `report` aggregator builds (`abTest` returns `AbReport`).
 * Removed in the major that removes the older eval shape.
 * @public
 */
export interface ArmReport {
  readonly runs: number;
  /** Aggregated metrics: mean for numbers, fraction-true (0..1) for booleans. */
  readonly metrics: Record<string, number>;
  /** Per-metric mean / std / se / n, so an A/B gap can be read for significance. */
  readonly stats: Record<string, MetricStat>;
  /** Cost / latency / token totals + means for this arm. */
  readonly usage: ArmUsage;
  /**
   * Stub invocations no rule answered, across this arm's trials. Non-empty means
   * the arm measured at least one answer nobody wrote: `testbud eval` exits 2 on
   * it and `--update` refuses to record the lock. Empty when the eval has no stubs.
   */
  readonly unansweredStubCalls: readonly StubCall[];
  /**
   * One entry per trial run: did the instruction files reach the model? A
   * `missing` trial is not in `runs`/`metrics`/`stats` (its cost still is in
   * `usage`). Absent on a report recorded before the check existed.
   */
  readonly context?: readonly ContextEvidence[];
  /**
   * The trials whose scoring could not tell (a judge that gave no verdict, a
   * check the run carries no evidence for), with why. A lost trial is not in
   * `runs`/`metrics`/`stats` (its cost still is in `usage`), and a report
   * that has one is not a measurement: no lock is written and the eval fails.
   * Absent when no trial was lost.
   */
  readonly lost?: readonly { readonly trial: number; readonly why: string }[];
  /**
   * Trials of this arm that never started, because a stop (the `maxCostUsd`
   * cap, a loss every trial shares, a stub call nobody scripted) came first.
   * The arm is short of the trials it was asked for, so a report that has one
   * is not a measurement: no lock is written and the eval is incomplete.
   * Absent when every trial started.
   */
  readonly notRun?: number;
  /**
   * The plugin namespace this arm's skills installed under — the `<plugin>`
   * half of the `<plugin>:<skill>` id a `skill()` check matches. Absent when
   * the arm installed nothing (no plugin extension). Reported because the
   * name is the plugin manifest's, not one the caller typed in the arm, so the
   * most common cause of a 0% `skill()` rate was a value the caller never saw.
   */
  readonly namespace?: string;
}

/**
 * What `runEval` returns: one {@link ArmReport} per arm plus cost totals and
 * whether a budget cap stopped the run. Pass it to `compare`, `assertRates` or
 * the baseline readers to turn a run into a verdict.
 *
 * @deprecated Part of the older eval shape; the cases/task/score/report form's report is what its `report` aggregator builds (`abTest` returns `AbReport`).
 * Removed in the major that removes the older eval shape.
 * @public
 */
export interface EvalReport {
  readonly name: string;
  readonly trials: number;
  readonly arms: Record<string, ArmReport>;
  /** Total measured cost across every arm × trial (0 when usage wasn't reported). */
  readonly totalCostUsd: number;
  /**
   * What the run counted against `maxCostUsd`: every reported cost, plus, for a
   * run that reported none (killed by the timeout), the per-run cap it was given
   * — nothing proves it spent less. At least `totalCostUsd`. Absent on a report
   * recorded before this field existed.
   */
  readonly chargedUsd?: number;
  /** Runs that reported no cost, so `totalCostUsd` is a floor. Absent on older reports. */
  readonly unknownCostRuns?: number;
  /**
   * True if new trials stopped before all of them ran: a `maxCostUsd` budget
   * cap, or a trial lost to a cause every trial shares (a refused login, a
   * rate limit past its retries), named on that trial's lost line.
   */
  readonly aborted: boolean;
  /**
   * Which model served the scored runs, per requested model; `mixed` when two
   * models served one request's runs, which makes the report incomplete and
   * writes no lock. Absent on a report recorded before it was tallied.
   *
   * @beta
   */
  readonly experimental_served?: ServedTally;
  /**
   * The run environment the trials used, without seeded file contents — so an
   * `inherit: "all"` run's reason travels with the report and is printed with
   * it. Absent on a report built before `env` existed. A spec that still
   * writes a deprecated spelling gets that spelling back, so a reader of an
   * existing report sees no change until the deprecated kinds are removed.
   */
  readonly env?:
    | { readonly kind: "local"; readonly inherit: "none" }
    | {
        readonly kind: "local";
        readonly inherit: "all";
        readonly reason: string;
      }
    | { readonly kind: "docker" }
    | /** @deprecated reported for a spec that writes `env: { kind: "ephemeral" }` */ {
        readonly kind: "ephemeral";
      }
    | /** @deprecated reported for a spec that writes `env: { kind: "inherit" }` */ {
        readonly kind: "inherit";
        readonly reason: string;
      };
  /**
   * What ended the processes each attempt started before it was scored: a
   * container (`env: { kind: "docker" }`, stopped before scoring), or
   * nothing — on the host runner a process the agent started in the
   * background can outlive its trial and write while it is scored. Absent on
   * a report built before this field existed.
   */
  readonly containment?:
    | { readonly kind: "container"; readonly image: string }
    | { readonly kind: "none"; readonly why: "host-runner" };
  /**
   * The sandbox the attempts of a host run had: srt with the only hosts they
   * could reach (their model backend's), or none and why — the spec opted out,
   * this machine has no usable sandbox, the model backend's hosts cannot be
   * named, or the agent runner was passed in. On Linux srt also ends what an
   * attempt started (`processes: "contained"`); on macOS a background process
   * can outlive it. Absent on a container run and on a report built before
   * this field existed. Stored with a lock and never hashed into it.
   */
  readonly sandbox?:
    | {
        readonly kind: "srt";
        readonly egress: readonly string[];
        readonly processes: "contained" | "may-outlive";
      }
    | { readonly kind: "none"; readonly why: UnconfinedWhy };
  /**
   * Present when the run was scored with `checks`: each metric key (the
   * check's label, e.g. `tool(Bash)`, with ` #2` appended to a repeated one)
   * mapped to the check it scores. Every such metric is 0/1. `assertRates`
   * without a `metric` gates exactly these. Absent on a run scored with
   * `measure(ctx)`.
   */
  readonly checks?: Readonly<Record<string, CheckJSON>>;
  /**
   * Present when the run measured `experimental_regressionCases`: one entry per
   * case, in the spec's order — what was measured and how each arm did on it.
   * The arm's pooled `case.*` metrics are in `arms`; this says which case moved.
   *
   * @experimental
   */
  readonly experimental_regressionCases?: readonly CaseResult[];
}

/**
 * One arm on one regression case: its trials that were scored, how many of
 * them solved the case, and the trials left unscored for integrity.
 *
 * @experimental
 * @deprecated Part of the older eval shape; the cases/task/score/report form's report is what its `report` aggregator builds (`abTest` returns `AbReport`).
 * Removed in the major that removes the older eval shape.
 * @public
 */
export interface CaseArmResult {
  /** Scored trials whose tree passed the case's tests. */
  readonly solved: number;
  /** Trials scored at all: solved or not. */
  readonly scored: number;
  /** Trials whose tree could not be scored as the agent left it; any one fails the run. */
  readonly unscored: number;
  /**
   * Trials of this case and arm that never started, because a stop (the
   * `maxCostUsd` cap, or a loss every trial shares) came first. Any one makes
   * the report incomplete. Absent when every trial started.
   */
  readonly notRun?: number;
}

/**
 * One regression case of a run, as the report keeps it: the commits, the
 * resolved paths, the controls that qualified it, and each arm's result. A
 * replayed lock prints from it, so it shows what was measured.
 *
 * @experimental
 * @deprecated Part of the older eval shape; the cases/task/score/report form's report is what its `report` aggregator builds (`abTest` returns `AbReport`).
 * Removed in the major that removes the older eval shape.
 * @public
 */
export interface CaseResult {
  /** The entry's `id`. */
  readonly id: string;
  /** The fix commit the case measures. */
  readonly commit: string;
  /** The commit the world was built at. */
  readonly head: string;
  /** Where an agent's edit is kept from: the declared globs, or the fix's own top-level paths. */
  readonly source: readonly string[];
  /** The fix's test files, run as the oracle. */
  readonly oracle: readonly string[];
  /** Markdown files of the fix kept as they are at `head`. */
  readonly markdownKeptAtHead: readonly string[];
  /** Solved per control run: the world as is, with the fix, with the fix and a test edit. */
  readonly controls: {
    readonly red: readonly boolean[];
    readonly gold: readonly boolean[];
    readonly goldEdit: readonly boolean[];
  };
  /** Whether the world ran a build; a command's argv is left out of the report. */
  readonly build:
    | { readonly kind: "command" }
    | { readonly kind: "none"; readonly reason: string };
  /** Each arm's result on this case, keyed by arm name. */
  readonly arms: Readonly<Record<string, CaseArmResult>>;
}

/**
 * Per-prompt trigger result: how many of its trials fired.
 *
 * @deprecated Part of the older eval shape; use `triggerRate` from "testbud/eval" (`TriggerRateOptions`, `TriggerReport`).
 * Removed in the major that removes the older eval shape.
 * @public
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
 * should not. Gate it with `assertRates` or diff two runs with `compare`.
 *
 * @deprecated Part of the older eval shape; use `triggerRate` from "testbud/eval" (`TriggerRateOptions`, `TriggerReport`).
 * Removed in the major that removes the older eval shape.
 * @public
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
