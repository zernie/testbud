/**
 * The trigger-rate measurement `testbud audit` runs: does a skill FIRE on the
 * prompts it should, and stay quiet on the ones it should not. It drives a
 * real model through the harness's own eval driver, prompts x trials, and
 * returns a `TriggerRateReport`; `src/scan-behavioral.ts` reads it into the
 * audit. An eval a user writes is a `defineEval` description
 * (`./eval-define.ts`), run by the eval kit, never by this module.
 *
 * AUTH UNDER A CLEAN HOME. With `inherit: "none"` HOME starts empty. A
 * real-model run still authenticates two ways, both explicit: (1) env-var or
 * host-brokered auth passes through the harness's declared allowlist; (2) the
 * harness's own local OAuth FILE — the runtime's declared
 * `runEnv.keepHomeFiles`, nothing else — is copied in. `inherit: "all"` (the
 * declared opt-out, with a `reason`) uses the real HOME and copies nothing.
 *
 * Real model → real cost + statistical, not deterministic. For fast, free,
 * deterministic checks of hook *logic*, see `harness-test.ts`.
 */
import { seal } from "./core/future.js";
import { homeRefusal } from "./core/run-home.js";
import type { FiredSet } from "./core/skill-fired.js";
import { mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { resolve, dirname } from "node:path";

import { appendObservation } from "./observe.js";
import { getAdapter } from "./adapter-registry.js";
import type { HarnessLiveDriver, RunDefaults } from "./core/live-driver.js";
import { runStart, startTarget, type RunStart } from "./eval-run-start.js";
import { type RunEnv } from "./core/run-env.js";
import { emitCostSummary, costFromArm } from "./eval-cost.js";
import type { EvalContext } from "./eval-process.js";
import { driverCaveat, logLine } from "./eval-notices.js";
import type {
  AgentRunner,
  ModelOutputParser,
  ReportedModelRun,
  RunUsage,
} from "./core/eval-driver.js";
import { billedUsageOf } from "./core/parsed-model-run.js";
import {
  classifyRun,
  emptyWorld,
  lossScope,
  type LossCause,
  type LossReader,
  type RunWorld,
} from "./core/run-loss.js";
import {
  liveCheck,
  servedOf,
  servedWatch,
  type NoWatch,
  type ServedWatch,
} from "./core/served-model.js";
import {
  servedIn,
  servedRuns,
  tallyServed,
  type ServedRun,
} from "./core/served-tally.js";
export type {
  AgentRunArgs,
  AgentRunner,
  BuiltInEvalDriver,
  EvalDriver,
  EvalUsage,
  ModelOutputParser,
  ParsedModelRun,
  PlainParsedModelRun,
  ReportedModelRun,
  RunOut,
  RunUsage,
} from "./core/eval-driver.js";
import type {
  PromptTriggerStat,
  TriggerRateReport,
} from "./core/eval-report.js";
export type {
  ArmUsage,
  PromptTriggerStat,
  TriggerRateReport,
} from "./core/eval-report.js";
import { type Trace } from "./harness-test.js";
import { hashDir } from "./dir-hash.js";
import { EVAL_RUNTIME } from "./eval-agent-spawn.js";
import { belowModelFloor } from "./core/model-id.js";
import { reportedOr } from "./core/reported.js";
import { notCaptured } from "./core/run-facts.js";
import { CannotTellError } from "./core/cannot-tell-error.js";
import { textOrAbsent } from "./core/tree-file.js";
import { resolveLock, withEvalLock } from "./eval-lock-run.js";
import {
  placedRunner,
  probePlan,
  probeRuntimeOf,
  readyProbe,
} from "./eval-probe-place.js";
import { pluginSkills, resolveSkillInstall } from "./eval-skill-install.js";
import {
  parsedRun,
  timedRun,
  type FinishedTimed,
  type TimedOut,
} from "./eval-timed-run.js";
import type { EvalLockOptions } from "./eval-lock.js";
import { DISK_SPEC_IO, TRIGGER_RATE_LOCK_SPEC } from "./eval-spec-lock.js";
import { evalNow, type Check } from "./check.js";
import { recordCheck } from "./check-count.js";
import type { SandboxOption } from "./core/confinement.js";
import { claudeRunLoss } from "./eval-run-loss.js";
export { claudeRunLoss };
import {
  claudeCodeLiveDriver as DEFAULT_LIVE,
  claudeRunError,
  parseClaudeRun,
  whichSkillsFired,
} from "./eval-claude-driver.js";
export { parseUsage } from "./claude-usage.js";
export {
  claudeCodeLiveDriver,
  claudeEvalDriver,
  claudeRunError,
  parseClaudeRun,
  parseClaudeRunPlain,
  whichSkillsFired,
} from "./eval-claude-driver.js";
import { makeTmpDir, removeTrees } from "./core/tmp-root.js";
import { aggregateUsage } from "./core/eval-aggregate.js";
import { assertPromptDiversity } from "./core/prompt-diversity.js";
import { erroredInReport } from "./core/eval-report-failures.js";
import { assertKnownKeys } from "./core/known-keys.js";
import { runEffect } from "./core/effect-run.js";
import type { EvalHost } from "./core/eval-host.js";

function writeFiles(cwd: string, files: Record<string, string>): void {
  for (const [p, content] of Object.entries(files)) {
    const full = resolve(cwd, p);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
}

/**
 * Claude Code's run reader: its parser, and its own reasons a run is lost
 * beside the ones every run has. One object, so the loss rule and the scorer
 * read the same parse.
 */
export const CLAUDE_READER: LossReader & { readonly harness: string } = {
  parse: parseClaudeRun,
  runError: claudeRunError,
  experimental_runLoss: claudeRunLoss,
  harness: EVAL_RUNTIME.name,
};

const sleep = (ms: number): Promise<void> =>
  new Promise((r) => setTimeout(r, ms));

/**
 * Classify a timed run once (`classifyRun`): finished, with the timed run a
 * scorer may read, or lost, with why. The trigger-rate path asks this
 * before it reads a trace, so a lost run never reaches a `fired` predicate.
 */
export function classifyTimed(
  run: TimedOut,
  reader: LossReader,
  world: RunWorld,
):
  | { readonly kind: "finished"; readonly run: FinishedTimed }
  | { readonly kind: "lost"; readonly why: string; readonly cause: LossCause } {
  const c = classifyRun(run.out, reader, world);
  return c.kind === "finished"
    ? {
        kind: "finished",
        run: { out: c.out, wallMs: run.wallMs, parsed: c.parsed },
      }
    : { kind: "lost", why: c.loss.why, cause: c.loss.cause };
}

/**
 * What a run reported it spent, read for the bill only: a lost run costs
 * what it cost, and is still never scored.
 */
export function billedUsage(
  run: TimedOut,
  parse: ModelOutputParser,
  harness: string = PARSER_HARNESS,
): RunUsage {
  return {
    ...billedUsageOf(parse, run.out, harness),
    durationMs: run.wallMs,
  };
}

/** The harness an `unreported` fact names when the caller did not say which. */
const PARSER_HARNESS = "the eval driver's parser";

/** The run's turns. A trace's `turns` is a number, so a count the harness did not report has none to give. */
const turnsOf = (p: ReportedModelRun): number =>
  reportedOr(p.turns, (gap) => notCaptured("the turn count is", gap));

/** The run's subagents, where its output shows them. */
function subagentsOf(p: ReportedModelRun): NonNullable<Trace["subagents"]> {
  const gap = p.subagentsNotCaptured;
  if (gap === undefined) return p.subagents;
  return notCaptured("subagents are", { harness: PARSER_HARNESS, ...gap });
}

/** No mock stands between the agent and the model here, so an empty list would say none was sent. */
const noRequests = (): never =>
  notCaptured("model requests are", {
    harness: "the eval tier",
    why: "an eval drives the real model, so no run records the requests it received",
  });

/**
 * A finished run as the `Trace` a check or a `fired` predicate reads, and
 * what the run reported it spent, `unreported` where it wrote nothing: what
 * the engine charges, counts and aggregates. Reading a fact the run did not
 * capture throws "cannot tell", and a check says so.
 */
function traceOf(
  cwd: string,
  run: FinishedTimed,
): { readonly trace: Trace; readonly usage: RunUsage } {
  const p = parsedRun(run);
  const trace = seal<Trace>({
    get turns() {
      return turnsOf(p);
    },
    toolCalls: p.toolCalls,
    hooks: p.hooks,
    output: p.output,
    get subagents() {
      return subagentsOf(p);
    },
    replies: p.replies,
    ...(p.skills === undefined ? {} : { skills: p.skills }),
    get modelRequests() {
      return noRequests();
    },
    file: (path) =>
      textOrAbsent(() => readFileSync(resolve(cwd, path), "utf-8")),
  });
  return { trace, usage: { ...p.usage, durationMs: run.wallMs } };
}

/** One selection-trial outcome: which skills fired (namespaced ids), or errored. */
export interface SelectionTrialResult {
  readonly fired: readonly string[];
  readonly errored: boolean;
  /** The model a scored trial asked for and the model that served it. */
  readonly served?: ServedRun;
}

/** What one selection trial runs: its prompt, the plugin, and how to read it. */
export interface SelectionTrialArgs {
  readonly prompt: string;
  readonly pluginDir: string;
  readonly runner: AgentRunner;
  /**
   * The driver's parser and its own reasons a run is lost, beside the ones
   * every run has (default Claude Code's): one object, so the loss rule and
   * the fired set read the same parse.
   */
  readonly reader?: LossReader;
  readonly model: string;
  readonly effort?: string | number;
  /** How the trial's harness starts: what it approves, and what it must report. */
  readonly start: RunStart;
  readonly timeoutMs?: number;
  readonly fixture?: Record<string, string>;
  /**
   * The measurement's memory of the model that served its first runs: a
   * trial answered by another is errored. A trial in no measurement says so
   * (`noWatch`), and then only a trial that two models answered is.
   */
  readonly served: ServedWatch | NoWatch;
}

/**
 * Run ONE prompt against an installed plugin and report WHICH of its skills fired
 * — the per-run primitive behind the plugin selection-collision matrix
 * (`measurePluginSelection` in `scan-behavioral.ts`). Mirrors the trigger-rate
 * trial (throwaway cwd, fixture seeded, errored turn excluded) but returns the
 * fired-skill SET instead of a single boolean, so the whole N×N collision matrix
 * falls out of one pass over the prompts (N× cheaper than re-running per pair).
 */
export async function runSkillSelectionTrial(
  args: SelectionTrialArgs,
): Promise<SelectionTrialResult> {
  return (await selectionTrialStep(args)).value;
}

/** A run that cannot say what fired is unscored, never "nothing fired". */
const selectionResult = (
  fired: FiredSet,
  served: ServedRun,
): SelectionTrialResult =>
  fired.kind === "unknown"
    ? { fired: [], errored: true }
    : { fired: fired.ids, errored: false, served };

/**
 * One selection trial as a pool step: a trial lost to a cause every run
 * shares (`lossScope`: another model answered it, a refused login) stops the
 * matrix, so no later trial spends on a run that cannot count.
 */
export async function selectionTrialStep(
  args: SelectionTrialArgs,
): Promise<PoolStep<SelectionTrialResult>> {
  const cwd = makeTmpDir("selection");
  try {
    if (args.fixture) writeFiles(cwd, args.fixture);
    const run = await timedRun(args.runner, {
      task: args.prompt,
      cwd,
      model: args.model,
      effort: args.effort,
      ...args.start.args,
      pluginDirs: [args.pluginDir],
      timeoutMs: args.timeoutMs ?? 240000,
    });
    const reader = args.reader ?? CLAUDE_READER;
    // TODO(#651): the plugin's own hooks are not read into the world here, so
    // a run whose harness reports no hooks is scored as before.
    const classified = classifyTimed(
      run,
      reader,
      emptyWorld(
        args.served.kind === "no-watch"
          ? args.served
          : liveCheck(args.served, args.model),
        args.start.asked,
      ),
    );
    if (classified.kind === "lost")
      return stepOf({ fired: [], errored: true }, classified);
    const { trace } = traceOf(cwd, classified.run);
    return stepOf(
      selectionResult(whichSkillsFired(trace), {
        requested: args.model,
        served: servedOf(classified.run.parsed, reader.harness),
      }),
    );
  } finally {
    removeTrees([cwd]); // never throws (#626)
  }
}

/**
 * Map `worker` over `items` with at most `concurrency` in flight, order
 * preserved. When one worker fails, the others are interrupted: the `signal`
 * each received fires, so a run in flight can stop instead of spending until
 * its own timeout (#527). A worker that ignores the signal runs to its end.
 */
export async function runPool<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, signal: Readonly<AbortSignal>) => Promise<R>,
): Promise<R[]> {
  return runEffect(({ Effect }) =>
    Effect.forEach(
      items,
      // The thunk must NAME its parameter: Effect passes the AbortSignal only
      // to a callback that declares one.
      (item) =>
        Effect.tryPromise({
          try: (signal) => worker(item, signal),
          catch: (error) => error,
        }),
      { concurrency: Math.max(1, concurrency) },
    ),
  );
}

/**
 * What a {@link runPoolUntil} worker returns: its value, and whether the pool
 * goes on or stops, with why. A stop is a value the worker returns, never a
 * flag it sets.
 */
export type PoolStep<R> =
  | { readonly kind: "go"; readonly value: R }
  | { readonly kind: "stop"; readonly value: R; readonly why: string };

/** One job of a {@link runPoolUntil} run: the value it gave, or not started. */
export type PoolSlot<R> =
  | { readonly kind: "ran"; readonly value: R }
  | { readonly kind: "not-run" };

/** A {@link runPoolUntil} run: each job's slot, in order, and the first stop's why. */
export interface PoolRun<R> {
  readonly slots: readonly PoolSlot<R>[];
  readonly stop?: string;
}

/**
 * {@link runPool}, with a stop: once a worker returns `stop`, no job starts;
 * the ones in flight finish. A stop an earlier pool of the same measurement
 * returned (`after`) holds before the first job.
 */
export async function runPoolUntil<T, R>(
  run: {
    readonly items: readonly T[];
    readonly concurrency: number;
    readonly after?: string;
  },
  worker: (item: T, signal: Readonly<AbortSignal>) => Promise<PoolStep<R>>,
): Promise<PoolRun<R>> {
  return runEffect((fx) =>
    fx.Effect.gen(function* () {
      const stop = yield* fx.Ref.make(run.after);
      const slots = yield* fx.Effect.forEach(
        run.items,
        poolJob(fx, stop, worker),
        { concurrency: Math.max(1, run.concurrency) },
      );
      const why = yield* fx.Ref.get(stop);
      return why === undefined ? { slots } : { slots, stop: why };
    }),
  );
}

/** A pool's stop: the first stop's why, or undefined while none came. */
type StopRef = import("effect").Ref.Ref<string | undefined>;

/** One {@link runPoolUntil} job: not started once `stop` holds, else run, noting its stop. */
function poolJob<T, R>(
  fx: Readonly<typeof import("effect")>,
  stop: StopRef,
  worker: (item: T, signal: Readonly<AbortSignal>) => Promise<PoolStep<R>>,
) {
  const { Effect, Ref } = fx;
  const notRun: PoolSlot<R> = { kind: "not-run" };
  const noted = (step: PoolStep<R>) =>
    step.kind === "stop"
      ? Ref.update(stop, (why) => why ?? step.why)
      : Effect.void;
  // The thunk must NAME its parameter: Effect passes the AbortSignal only
  // to a callback that declares one.
  const ran = (item: T) =>
    Effect.tryPromise({
      try: (signal) => worker(item, signal),
      catch: (error) => error,
    }).pipe(
      Effect.tap(noted),
      Effect.map((step): PoolSlot<R> => ({ kind: "ran", value: step.value })),
    );
  return (item: T) =>
    Effect.flatMap(Ref.get(stop), (why) =>
      why === undefined ? ran(item) : Effect.succeed(notRun),
    );
}

/** `value` as a pool step: a stop when its run was lost to a cause every run shares. */
export function stepOf<R>(
  value: R,
  loss?: { readonly cause: LossCause; readonly why: string },
): PoolStep<R> {
  return loss !== undefined && lossScope(loss.cause) === "eval"
    ? { kind: "stop", value, why: loss.why }
    : { kind: "go", value };
}

// ---------------------------------------------------------------------------
// The spec boundary — refuse a field the spec does not declare.
//
// A spec usually arrives from a plain-JS `*.eval.mjs` file, where nothing
// type-checks the object literal, so a key that is misspelled (`skillDir`) or
// belongs to another shape used to be dropped without a
// word — and the run then reported a confident number about a setup the author
// never asked for (issue #307). The precedent is `driverMisplaced` in
// eval-entry.ts: a field that would silently do nothing is REFUSED, not ignored.
//
// Each key table is `satisfies Record<keyof Spec, true>`, so the compiler fails
// when a spec gains or loses a field the table does not: the list cannot drift.
// ---------------------------------------------------------------------------

const TRIGGER_RATE_SPEC_KEYS = {
  name: true,
  lock: true,
  pluginDir: true,
  skillsDir: true,
  prompts: true,
  irrelevantPrompts: true,
  fired: true,
  installSet: true,
  stubSkillBodies: true,
  minPrompts: true,
  minDistance: true,
  trials: true,
  model: true,
  effort: true,
  minModel: true,
  allowedTools: true,
  timeoutMs: true,
  spacingSec: true,
  fixture: true,
  concurrency: true,
  env: true,
  sandbox: true,
} satisfies Record<keyof TriggerRateSpec, true>;

// --- trigger-rate: does a skill/behaviour actually FIRE across varied prompts ---

/**
 * Measure how reliably a skill/behaviour *triggers*. A skill's value is its
 * description firing on the right task — the #1 documented skill-authoring pain —
 * and that's a property of the real model, not the wiring (which the
 * deterministic tier already proves). Install the plugin natively (`pluginDir`),
 * give a set of varied `prompts`, and a `fired` predicate over the run's `Trace`
 * (reuse the bare predicates, e.g. `(t) => check.skill(t, "x:y")`).
 */
export interface TriggerRateSpec {
  /**
   * A stable name for this trigger eval — required to engage the {@link lock}
   * (it keys the committed `.testbud/eval-locks/<name>.lock.json`). Two evals over
   * the same skill with different prompts get distinct names. Optional otherwise.
   */
  readonly name?: string;
  /**
   * **The eval LOCK** — the CI staleness gate (see `src/eval-lock.ts`). With
   * `name` set, `testbud eval --update` records this trigger-rate report locally
   * and `--check` verifies it against the current inputs (skill contents, prompts,
   * model, and every other spec value that is not a knob, `fired` included) with
   * NO model call. Mode normally comes from the CLI flags.
   */
  readonly lock?: EvalLockOptions;
  /**
   * Plugin dir installed natively (`--plugin-dir`) so its skills/commands
   * activate. Provide this OR {@link skillsDir}, not both.
   */
  readonly pluginDir?: string;
  /**
   * A directory of LOOSE skills (`<skillsDir>/<name>/SKILL.md`, e.g. a repo's
   * `.claude/skills`) to trigger-test directly. testbud packages them into a
   * throwaway `--plugin-dir` for you and removes it afterward — the one-liner
   * for repo-local skills that aren't a published plugin. Provide this OR
   * {@link pluginDir}, not both.
   */
  readonly skillsDir?: string;
  /** The varied prompts to test the trigger against. */
  readonly prompts: readonly string[];
  /**
   * Optional *irrelevant* prompts the skill should **not** fire on — the
   * precision side of triggering. Firing on these is a false positive (a skill
   * whose description is too broad and hijacks unrelated work). When given, the
   * report adds {@link TriggerRateReport.falsePositiveRate} and
   * {@link TriggerRateReport.precision}; `prompts` alone measures recall only.
   */
  readonly irrelevantPrompts?: readonly string[];
  /**
   * Did the behaviour fire on this run? A check — `fired: skill("x:y")`, which
   * asks the harness's adapter and so works on every harness — or a predicate
   * over the trace, `(t) => check.skill(t, "x:y")`. Either form scores a trial
   * the same way. The eval lock hashes a check with its arguments, so
   * `skill("x:y")` → `skill("x:z")` is stale; a predicate is hashed as "a
   * function", its body tracked as the eval's code.
   */
  readonly fired: Check<Trace> | ((trace: Trace) => boolean | "unknown");
  /**
   * Co-install these skill sources ALONGSIDE the skill-under-test so it competes
   * for selection as it does in the real harness — the **whole-harness** tier.
   * Each entry is a plugin dir (`skills/` or `.claude/skills/`) or a loose skills
   * dir (`<name>/SKILL.md`); their skills are merged into one install under the
   * under-test plugin's name (the under-test skill wins a name collision, so its
   * `<name>:<skill>` id still matches `fired`).
   *
   * WHY: skill selection is competitive and Claude Code evicts the least-used
   * skill descriptions under a context budget, so an ISOLATED trigger-rate (the
   * default, `installSet` absent/empty) **overstates recall and understates
   * false-positives**. Isolated is the cheap authoring loop; populate the set for
   * a release gate. See `research/isolated-vs-whole-harness-eval.md`.
   */
  readonly installSet?: readonly string[];
  /**
   * Replace each skill's BODY with a no-op stub (keeping its frontmatter — name +
   * description). Trigger-rate is decided by the frontmatter ALONE (the model
   * selects a skill before its body loads), so stubbing can't change what's
   * measured — it just stops the run executing an expensive procedure once the
   * skill fires. All descriptions stay present, so selection competition is
   * faithful. **Defaults to `true`** here: testing a description never needs the
   * body, so it's automated, not a knob you must remember. Set `false` only in the
   * rare case you want the real body to run. See {@link stubSkillBody}.
   */
  readonly stubSkillBodies?: boolean;
  /**
   * Minimum number of prompts each set (relevant + irrelevant) must have. A
   * handful of prompts can't tell a real recall/precision rate from noise, so
   * the run is rejected before it spends a token. Default 10; lower it
   * deliberately for a genuinely narrow skill.
   */
  readonly minPrompts?: number;
  /**
   * Reject the run when two prompts in a set are closer than this in NCD
   * (gzip-based distance, 0..1; 0 = identical) — near-duplicate prompts inflate
   * a rate without testing varied phrasings. Default 0.3 (the rule-dup threshold).
   */
  readonly minDistance?: number;
  /** Trials per prompt. Default 1. */
  readonly trials?: number;
  /**
   * Model alias/id. Default `"sonnet"` — the realistic selector most Claude Code
   * users run. NOT haiku: trigger-rate is a *selection* measurement and haiku is a
   * much weaker selector, so it under-reports recall (dogfooded: a skill scored
   * 0.50 on haiku vs 0.90 on Sonnet). Override for a cheaper-but-pessimistic run.
   */
  readonly model?: string;
  /**
   * Reasoning budget for the run (`claude --effort`, e.g. `"low"` or an integer).
   * Lives here beside `model` because it is part of the MEASUREMENT — it moves the
   * output distribution, not the sample size — so it is hashed into the lock and
   * the cache, and never read from an env var. Omit for the harness default.
   */
  readonly effort?: string | number;
  /**
   * Minimum model tier this eval may run on (haiku<sonnet<opus by family). The
   * run **fails** if the resolved `model` is weaker — trigger-rate under-measures
   * selection on a too-weak model, so this stops a cheap model from producing
   * false-negative recall. Default `"sonnet"`. Lower it deliberately for a cheap run.
   */
  readonly minModel?: string;
  /**
   * Tools pre-approved for the run (`--allowedTools`); `[]` approves none.
   * Default: Read Edit Write Bash Skill.
   */
  readonly allowedTools?: readonly string[];
  /** Per-run timeout ms. Default 240000. */
  readonly timeoutMs?: number;
  /** Seconds to wait between runs (avoid rate-limit bursts). Default 4. */
  readonly spacingSec?: number;
  /**
   * Files (path → contents) seeded into every run's cwd before the prompt — the
   * filesystem CONTEXT the skill is measured in. The default empty cwd is faithful
   * for opening-move skills ("describe a feature", "debug this") but biased-low for
   * skills whose trigger is a repo STATE ("in a git repo", "dirty tree"); seed that
   * state here so recall is honest instead of an artifact of the cold start.
   */
  readonly fixture?: Record<string, string>;
  /**
   * How many runs to execute in parallel across the whole prompts × trials grid.
   * Default 1 (serial, the politest to rate limits). Raise it to cut wall-clock on
   * a large prompt set or roster sweep — the `spacingSec` pause still applies per
   * run, so it stays best-effort polite.
   */
  readonly concurrency?: number;
  /**
   * Where each run's agent runs. Default `{ kind: "local", inherit: "none" }`:
   * a throwaway HOME beside a throwaway working folder and a scrubbed
   * environment, in the sandbox. `inherit: "all"` (with
   * its reason) runs on your real HOME without the sandbox. A lock input,
   * all but the `reason`.
   */
  readonly env?: Extract<RunEnv, { readonly kind: "local" }>;
  /**
   * The sandbox of those runs: `"auto"` (the default)
   * runs in it and refuses where there is none, `"strict"` the same, and
   * `{ dangerouslyUnsandboxed: "<why>" }` or `{ external: "<what isolates
   * it>" }` runs them on this machine. Not a lock input.
   */
  readonly sandbox?: SandboxOption;
}

/** Number of `<name>/SKILL.md` skills installed in a plugin — the selection pool. */
function countSkills(pluginDir: string): number {
  return pluginSkills(pluginDir).skills.length;
}

function resolveTriggerPluginDir(spec: TriggerRateSpec): {
  pluginDir: string;
  packaged?: string;
  competitors: number;
  namespace: string;
} {
  const r = resolveSkillInstall(spec, {
    caller: "measureTriggerRate",
    stub: spec.stubSkillBodies ?? true, // trigger = frontmatter; body never needed
    installSet: spec.installSet,
  });
  if (r.pluginDir === undefined || r.namespace === undefined)
    throw new Error("measureTriggerRate: provide `pluginDir` or `skillsDir`.");
  // `competitors` is the REAL selection pressure: every OTHER skill installed in
  // the resolved plugin (siblings already in the source + any installSet), not
  // just the installSet delta — so a multi-skill plugin is never mislabeled
  // "isolated". `max(0, …)` guards a 0-skill pool.
  return {
    pluginDir: r.pluginDir,
    packaged: r.packaged,
    competitors: Math.max(0, countSkills(r.pluginDir) - 1),
    namespace: r.namespace,
  };
}

/**
 * A trigger spec's `fired`, in either form, as the predicate a trial applies.
 * A check that cannot tell, or a predicate that reads a fact the run did not
 * capture, answers `"unknown"`, and that trial is left out of the rate like an
 * errored one: never a miss, never a hit.
 */
function firedPredicate(
  fired: TriggerRateSpec["fired"],
): (trace: Trace) => boolean | "unknown" {
  const verdictOf =
    typeof fired === "function"
      ? (trace: Trace) => predicateVerdict(fired, trace)
      : (trace: Trace) => evalNow(trace, fired).verdict;
  return (trace) => {
    const verdict = verdictOf(trace);
    return verdict === "unknown" ? "unknown" : verdict === "pass";
  };
}

/** What a predicate says of a trial, or `unknown` when it read a fact the run lacks. */
function predicateVerdict(
  fired: (trace: Trace) => boolean | "unknown",
  trace: Trace,
): "pass" | "fail" | "unknown" {
  try {
    const held = fired(trace);
    if (held === "unknown") return "unknown";
    return held ? "pass" : "fail";
  } catch (e) {
    if (e instanceof CannotTellError) return "unknown";
    throw e;
  }
}

/** The per-run knobs a trigger set shares (everything but the prompt list). */
interface TriggerRunConfig {
  readonly trials: number;
  readonly model: string;
  readonly effort?: string | number;
  /** How each run's harness starts: what it approves, and what it must report. */
  readonly start: RunStart;
  readonly timeoutMs: number;
  readonly spacing: number;
  readonly pluginDir: string;
  readonly fired: (trace: Trace) => boolean | "unknown";
  /** Files seeded into each run's cwd (the skill's measured context). */
  readonly fixture?: Record<string, string>;
  /** Parallel runs across the prompts × trials grid (default 1). */
  readonly concurrency: number;
  /**
   * The driver's parser (default Claude stream-json) and its reasons a turn is
   * lost (excluded from the rate, not a miss): one object, so the loss rule
   * and `fired` read the same parse.
   */
  readonly reader: LossReader;
  /** The measurement's memory of the model that served its first runs. */
  readonly served: ServedWatch;
}

/** Run one prompt set × trials through `runner`, aggregating fired counts. */
/** Run one trigger trial in a throwaway cwd (fixture seeded) → fired 0/1. */
async function runTriggerTrial(
  prompt: string,
  cfg: TriggerRunConfig,
  runner: AgentRunner,
): Promise<PoolStep<TriggerOutcome>> {
  const cwd = makeTmpDir("trigger");
  try {
    if (cfg.fixture) writeFiles(cwd, cfg.fixture);
    const run = await timedRun(runner, {
      task: prompt,
      cwd,
      model: cfg.model,
      effort: cfg.effort,
      ...cfg.start.args,
      pluginDirs: [cfg.pluginDir],
      timeoutMs: cfg.timeoutMs,
    });
    return triggerOutcome(cwd, run, cfg);
  } finally {
    removeTrees([cwd]); // never throws (#626)
    await sleep(cfg.spacing);
  }
}

/**
 * One trigger run, read. An errored/rate-limited turn is NOT a "skill didn't
 * fire" miss — it's excluded from the rate, so e.g. a Codex usage limit can't
 * read as recall 0. A run the timeout killed or that crashed is lost too,
 * whatever the driver says. It is classified before any trace is read, so
 * `fired` never sees it; its usage is still billed (a run costs tokens even
 * when it errors). A run lost to a cause every run shares (another model
 * answered it, a refused login) stops the measurement (`stepOf`).
 */
function triggerOutcome(
  cwd: string,
  run: TimedOut,
  cfg: TriggerRunConfig,
): PoolStep<TriggerOutcome> {
  // TODO(#651): the plugin's own hooks are not read into the world here, so
  // a run whose harness reports no hooks is scored as before.
  const classified = classifyTimed(
    run,
    cfg.reader,
    emptyWorld(liveCheck(cfg.served, cfg.model), cfg.start.asked),
  );
  if (classified.kind === "lost")
    return stepOf(
      { fired: 0, errored: true, usage: billedUsage(run, cfg.reader.parse) },
      classified,
    );
  const { trace, usage } = traceOf(cwd, classified.run);
  const fired = cfg.fired(trace);
  // TODO(#808): report "cannot tell" trials apart from errored ones (`unknown: n`).
  if (fired === "unknown") return stepOf({ fired: 0, errored: true, usage });
  const served = servedOf(classified.run.parsed, cfg.reader.harness);
  const by = { requested: cfg.model, served };
  return stepOf({ fired: fired ? 1 : 0, errored: false, usage, served: by });
}

/** One trigger run, read: fired 0/1, or errored; a scored run names its model. */
interface TriggerOutcome {
  readonly fired: number;
  readonly errored: boolean;
  readonly usage: RunUsage;
  readonly served?: ServedRun;
}

/** A report's `experimental_stopped`: absent with no stop. */
export const stopField = (
  stopped: TriggerStop | undefined,
): Pick<TriggerRateReport, "experimental_stopped"> =>
  stopped === undefined ? {} : { experimental_stopped: stopped };

/**
 * One measurement's stop over its two sets: the relevant set's when it
 * stopped (the irrelevant set then started nothing), else the irrelevant's,
 * with every run either left unrun.
 */
function bothStopped(
  relevant: TriggerStop | undefined,
  irrelevant: TriggerStop | undefined,
): TriggerStop | undefined {
  const first = relevant ?? irrelevant;
  if (first === undefined) return undefined;
  const notRun = (relevant?.notRun ?? 0) + (irrelevant?.notRun ?? 0);
  return { why: first.why, notRun };
}

/** A count for reporting: the number if positive, else undefined (omit zero). */
const positiveOrUndefined = (n: number): number | undefined =>
  n > 0 ? n : undefined;

async function runTriggerSet(
  set: {
    readonly prompts: readonly string[];
    /** A stop an earlier set of this measurement returned: no run starts. */
    readonly after?: TriggerStop;
  },
  cfg: TriggerRunConfig,
  runner: AgentRunner,
): Promise<{
  perPrompt: PromptTriggerStat[];
  fired: number;
  n: number;
  errored: number;
  /** Per-run usage across this set (every run, errored or not — cost is cost). */
  usages: RunUsage[];
  /** The scored runs' requested and served models. */
  served: readonly ServedRun[];
  /** The stop that left runs unrun, and how many: absent when every run started. */
  stopped?: TriggerStop;
}> {
  const { prompts } = set;
  // Flatten prompts × trials into one work list so concurrency spans both.
  const jobs = prompts.flatMap((prompt, promptIndex) =>
    Array.from({ length: cfg.trials }, () => ({ prompt, promptIndex })),
  );
  const pool = await runPoolUntil(
    { items: jobs, concurrency: cfg.concurrency, after: set.after?.why },
    (job) => runTriggerTrial(job.prompt, cfg, runner),
  );
  const outcomes = pool.slots.flatMap((slot, i) =>
    slot.kind === "ran" ? [{ job: jobs[i], outcome: slot.value }] : [],
  );
  // Re-aggregate per prompt, preserving input order; errored runs don't count.
  const firedBy = new Array<number>(prompts.length).fill(0);
  const trialsBy = new Array<number>(prompts.length).fill(0);
  let errored = 0;
  outcomes.forEach(({ job, outcome }) => {
    if (outcome.errored) {
      errored += 1;
      return;
    }
    firedBy[job.promptIndex] += outcome.fired;
    trialsBy[job.promptIndex] += 1;
  });
  const perPrompt: PromptTriggerStat[] = prompts.map((prompt, i) => ({
    prompt,
    fired: firedBy[i],
    trials: trialsBy[i],
    rate: trialsBy[i] > 0 ? firedBy[i] / trialsBy[i] : 0,
  }));
  return {
    perPrompt,
    fired: firedBy.reduce((a, b) => a + b, 0),
    n: trialsBy.reduce((a, b) => a + b, 0),
    errored,
    usages: outcomes.map((o) => o.outcome.usage),
    served: servedRuns(outcomes.map((o) => o.outcome)),
    ...stopped(poolStop(pool)),
  };
}

/** A set's `stopped` field: absent when it ran whole. */
const stopped = (
  stop: TriggerStop | undefined,
): { readonly stopped?: TriggerStop } =>
  stop === undefined ? {} : { stopped: stop };

/** Why a measurement stopped, and how many of its runs never started. */
type TriggerStop = NonNullable<TriggerRateReport["experimental_stopped"]>;

/** A pool run's stop and how many of its jobs never started; undefined when it ran whole. */
export function poolStop<R>(pool: PoolRun<R>): TriggerStop | undefined {
  return pool.stop === undefined
    ? undefined
    : {
        why: pool.stop,
        notRun: pool.slots.filter((s) => s.kind === "not-run").length,
      };
}

/** How long a trigger run may take: a scrubbed run's login must outlive it. */
function triggerBudgetMs(
  spec: Pick<TriggerRateSpec, "prompts" | "irrelevantPrompts">,
  cfg: Pick<
    TriggerRunConfig,
    "trials" | "concurrency" | "timeoutMs" | "spacing"
  >,
): number {
  const runs =
    (spec.prompts.length + (spec.irrelevantPrompts?.length ?? 0)) * cfg.trials;
  return Math.ceil(runs / cfg.concurrency) * (cfg.timeoutMs + cfg.spacing);
}

/** Diversity pre-flight: reject a too-small / near-duplicate prompt set (both sides). */
function assertTriggerDiversity(spec: TriggerRateSpec): void {
  const diversity = {
    minPrompts: spec.minPrompts,
    minDistance: spec.minDistance,
  };
  assertPromptDiversity(spec.prompts, { ...diversity, label: "prompts" });
  if (spec.irrelevantPrompts && spec.irrelevantPrompts.length > 0) {
    assertPromptDiversity(spec.irrelevantPrompts, {
      ...diversity,
      label: "irrelevantPrompts",
    });
  }
}

/** `names` in one order, so a list's order never moves a lock. */
const sorted = (
  names: readonly string[] | undefined,
): readonly string[] | undefined =>
  names === undefined ? undefined : [...names].sort();

/** What a trigger-rate measurement runs with besides its runner. */
export interface TriggerWiring extends EvalContext {
  /** The driver's parser and its own reasons a run is lost. */
  readonly reader: LossReader;
  /** The harness the driver runs: a model-facing input of the lock. */
  readonly harness: string;
  /** What the harness's adapter declares of a run: the default a run approves. */
  readonly defaults: RunDefaults;
  /** The machine's sandbox port; the `testbud/eval` entry and the audit wire it. */
  readonly host: EvalHost | undefined;
}

/** Refuse, before any run, a declared home the driven harness never reads. */
async function assertHomeRead(
  spec: Pick<TriggerRateSpec, "env">,
  harness: string,
): Promise<void> {
  const defaults = (await getAdapter(harness)?.liveDriver?.())?.runDefaults;
  const why = homeRefusal(spec.env, { harness, defaults });
  if (why !== undefined) throw new Error(`measureTriggerRate: ${why}`);
}

/**
 * `measureTriggerRate` over any runner: every prompt × trial, the `fired`
 * predicate evaluated per run and aggregated into an overall + per-prompt rate.
 * With `irrelevantPrompts`, also runs the precision side (firing there is a
 * false positive) and adds `falsePositiveRate` + `precision`. Its notices go
 * to `wiring.notify` as they arise.
 */
export async function measureTriggerRateSpec(
  spec: TriggerRateSpec,
  runner: AgentRunner,
  wiring: TriggerWiring,
): Promise<TriggerRateReport> {
  const { reader, harness, defaults, host, notify, proc } = wiring;
  assertKnownKeys(spec, TRIGGER_RATE_SPEC_KEYS, {
    caller: "measureTriggerRate",
    type: "TriggerRateSpec",
  });
  // Where each run goes, parsed before a token is spent; readied below.
  // Planned with the driven harness's runtime, so each run gets its login and
  // no other's; a harness no registered adapter names keeps none.
  const placing = probePlan(
    spec,
    "measureTriggerRate",
    probeRuntimeOf(getAdapter(harness) ?? { name: harness }),
  );
  await assertHomeRead(spec, harness);
  // Tell the CLI runner this script exercised the harness (see check-count.ts).
  recordCheck();
  // Deterministic gate FIRST — before spending a token (or packaging a skillsDir).
  assertTriggerDiversity(spec);

  // Model floor (default Sonnet): trigger-rate under-measures selection on a
  // weaker model, so FAIL before spending a token rather than report a
  // false-negative recall. The floor lives in the spec (`minModel`), not an env
  // override — model choice is part of the measurement definition. Lower it
  // deliberately for a cheap run.
  const model = spec.model ?? "sonnet";
  const minModel = spec.minModel ?? "sonnet";
  if (belowModelFloor(model, minModel))
    throw new Error(
      `measureTriggerRate: model "${model}" is below the minimum "${minModel}" — ` +
        "trigger-rate under-measures selection on a weaker model " +
        "(raise the model, or lower `minModel` for a deliberately cheap run).",
    );

  // Refused before a skillsDir is packaged: a list the harness does not take.
  const start = runStart({ harness, defaults }, spec.allowedTools);
  const { pluginDir, packaged, competitors, namespace } =
    resolveTriggerPluginDir(spec);
  const cfg: TriggerRunConfig = {
    trials: spec.trials ?? 1,
    // Sonnet, not haiku: trigger-rate is a selection measurement and haiku
    // under-selects, producing false-negative recall (see TriggerRateSpec.model).
    model,
    effort: spec.effort,
    start,
    timeoutMs: spec.timeoutMs ?? 240000,
    spacing: (spec.spacingSec ?? 4) * 1000,
    pluginDir,
    fired: firedPredicate(spec.fired),
    fixture: spec.fixture,
    concurrency: Math.max(1, spec.concurrency ?? 1),
    reader,
    served: servedWatch(),
  };

  const lock = resolveLock(spec.lock, proc);
  try {
    // The lock hashes the skill UNDER TEST (its dir contents) + the prompts +
    // model + tools — the inputs that steer whether it fires. `--check` replays
    // the committed report with no model; `--update` records it. Resolved only
    // when the lock is active. `trials` is excluded (a sample-size knob).
    const triggerInputs =
      lock.mode === "off"
        ? undefined
        : {
            pluginDirHash: hashDir(pluginDir),
            prompts: [...spec.prompts],
            irrelevantPrompts: spec.irrelevantPrompts
              ? [...spec.irrelevantPrompts]
              : undefined,
            model: cfg.model,
            effort: cfg.effort,
            allowedTools: sorted(start.args.allowedTools),
            permissionMode: start.asked.permissionMode?.mode,
            fixture: spec.fixture,
            competitors,
            // The harness the driver runs is a model-facing input — a Claude vs
            // Codex run can fire a skill differently — so a recorded report is
            // STALE if the eval is switched to another harness.
            harness,
          };
    return await withEvalLock(
      {
        name: spec.name,
        inputs: triggerInputs,
        spec: { field: TRIGGER_RATE_LOCK_SPEC, value: spec, io: DISK_SPEC_IO },
        model: cfg.model,
        effort: cfg.effort,
        lock,
        // A report with lost runs is not a measurement: `--update` records none.
        refuse: (report: TriggerRateReport) => erroredInReport(report),
        served: servedIn,
        notify,
      },
      async () => {
        const place = await readyProbe(placing, runner, {
          host,
          budgetMs: triggerBudgetMs(spec, cfg),
          proc,
        });
        const run = placedRunner(place, runner);
        const relevant = await runTriggerSet(
          { prompts: spec.prompts },
          cfg,
          run,
        );
        const base: TriggerRateReport = {
          rate: relevant.n > 0 ? relevant.fired / relevant.n : 0,
          n: relevant.n,
          perPrompt: relevant.perPrompt,
          competitors,
          namespace,
          errored: positiveOrUndefined(relevant.errored),
          usage: aggregateUsage(relevant.usages),
          experimental_served: tallyServed(relevant.served),
          ...stopField(relevant.stopped),
        };
        if ((spec.irrelevantPrompts?.length ?? 0) === 0) return base;

        // A stop in the relevant set holds here too: no irrelevant run starts.
        const irrelevant = await runTriggerSet(
          { prompts: spec.irrelevantPrompts ?? [], after: relevant.stopped },
          cfg,
          run,
        );
        const fires = relevant.fired + irrelevant.fired;
        // Every irrelevant run errored: nothing was measured, which is not 0%.
        const measured = irrelevant.n > 0;
        return {
          ...base,
          errored: positiveOrUndefined(relevant.errored + irrelevant.errored),
          falsePositiveRate: measured
            ? irrelevant.fired / irrelevant.n
            : undefined,
          precision: measured && fires > 0 ? relevant.fired / fires : undefined,
          perIrrelevant: irrelevant.perPrompt,
          // Total cost across BOTH sets (the precision runs cost tokens too).
          usage: aggregateUsage([...relevant.usages, ...irrelevant.usages]),
          experimental_served: tallyServed([
            ...relevant.served,
            ...irrelevant.served,
          ]),
          ...stopField(bothStopped(relevant.stopped, irrelevant.stopped)),
        };
      },
    );
  } finally {
    // Remove the throwaway plugin dir we built from a loose `skillsDir`.
    if (packaged) rmSync(packaged, { recursive: true, force: true });
  }
}

/* v8 ignore start -- real claude subprocess; thin wrapper over measureTriggerRateSpec */
/**
 * Measure a skill/behaviour's real trigger rate across prompts × trials. Defaults
 * to the real `claude` CLI (`claudeCodeLiveDriver`); the audit passes the
 * `live` driver of the harness it reads. Requires that harness's binary + auth.
 */
export async function measureTriggerRate(
  spec: TriggerRateSpec,
  opts: EvalContext & {
    readonly live?: Pick<HarnessLiveDriver, "evalDriver" | "runDefaults">;
    readonly host?: EvalHost;
  },
): Promise<TriggerRateReport> {
  const { notify, proc } = opts;
  const live = opts.live ?? DEFAULT_LIVE;
  const d = live.evalDriver;
  const measured = await measureTriggerRateSpec(spec, d.runner, {
    reader: d,
    ...startTarget(live),
    host: opts.host,
    notify,
    proc,
  });
  // Precision-first: if the driver flags its trigger-rate EXPERIMENTAL (Codex),
  // carry the caveat onto the report and warn loudly, so the number is never
  // mistaken for a validated measurement.
  const report = d.experimental
    ? { ...measured, experimental: d.experimental }
    : measured;
  if (d.experimental) notify(driverCaveat(d.harness, d.experimental));
  // Surface what the run spent (tokens + API-equivalent $ + metered warning).
  emitCostSummary(costFromArm(report.usage), {
    billing: proc.billing,
    out: (text) => {
      notify(logLine(text));
    },
  });
  // Feed the flight recorder: recall (+ precision when measured) for this skill.
  const evalName = spec.name ?? "trigger-rate";
  appendObservation({
    kind: "eval",
    name: evalName,
    metric: "recall",
    value: report.rate,
  });
  if (report.precision !== undefined) {
    appendObservation({
      kind: "eval",
      name: evalName,
      metric: "precision",
      value: report.precision,
    });
  }
  return report;
}
/* v8 ignore stop */
