/**
 * testbud — Claude Code harness *evals*.
 *
 * Measure whether a harness change actually changes agent behaviour. Define a
 * set of **arms** (e.g. a hook on vs off, with/without a CLAUDE.md rule), each a
 * `project` (`{ dir }` or `{ files }`) plus the `extensions` it loads, a task
 * prompt, and a **metric**; `runEval` drives the real `claude` CLI N trials per
 * arm and aggregates. This is the generalized form of the benchmark harness
 * under `bench/` — the empirical half of testing your harness.
 *
 *   const files = { files: { "src/billing.ts": "export function chargeCard(){}" } };
 *   const report = await runEval({
 *     env: { kind: "local", inherit: "none" },
 *     arms: {
 *       vanilla: { project: files },
 *       gated:  { project: files, extensions: [{ kind: "plugin", dir: "./my-plugin" }] },
 *     },
 *     task: "document chargeCard in SKILL.md, referencing it by name",
 *     measure: (ctx) => ({ marked: ctx.file("SKILL.md")?.includes("testbud:symbol") === true }),
 *     trials: 6,
 *   });
 *
 * Each trial's world is built by the SAME builder as `runHarnessTest`
 * (`buildWorld`): `<run>/project` (the copy), `<run>/home`, `<run>/ext/<n>` (one
 * snapshot per extension). An arm's `settings` go to `<run>/settings.json` and
 * reach the CLI as `--settings` (the flag layer), never into a HOME.
 *
 * AUTH UNDER A CLEAN HOME. With `inherit: "none"` (and in a container) HOME is
 * `<run>/home`, which starts empty. A real-model run still authenticates two
 * ways, both explicit: (1) env-var/host-brokered auth passes through the
 * allowlist of `ephemeralRunEnv`; (2) the harness's own local OAuth FILE — the
 * runtime's declared `runEnv.keepHomeFiles`, nothing else — is copied in by
 * `seedEphemeralHome`. Those copies are the FIRST thing `executeTrial`'s
 * `finally` removes, so a credential never outlives its trial even when the rest
 * of the run dir is left behind. `inherit: "all"` (the declared opt-out, with a
 * `reason`) uses the real HOME and copies nothing.
 *
 * Real model → real cost + statistical, not deterministic. For fast, free,
 * deterministic checks of hook *logic*, see `harness-test.ts`.
 */
import { execSync } from "node:child_process";
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  existsSync,
  rmSync,
} from "node:fs";
import { resolve, join, dirname } from "node:path";

import { appendObservation } from "./observe.js";
import {
  defaultAdapter,
  defaultHarnessTestAdapter,
  type DefaultTestAdapter,
} from "./adapter-registry.js";
import {
  buildWorld,
  type BuiltWorld,
  type WorldTools,
} from "./harness-world-run.js";
// TODO(#901): the app layer imports the machine adapter; inject the host from src/entries/eval.ts as runHarnessTestOn does.
import { worldHost } from "./host/world-host.io.js";
import {
  projectRefusal,
  projectSchema,
  projectSource,
  type Extension,
  type Project,
} from "./core/project.js";
import {
  RETIRED_SPEC_KEYS,
  type HarnessTestSpec,
  type Refused,
} from "./core/harness-test-spec.js";
import { refuseUndeliverableSettings } from "./core/eval-arm-settings.js";
import type { HarnessAdapter } from "./core/adapter.js";
import type { PlannedProject } from "./core/harness-world.js";
import type { CopyResult } from "./core/world-host.js";
import * as Result from "effect/Result";
import {
  keptHomePaths,
  type LocalRunEnv,
  type NormalizedRunEnv,
  type RunEnv,
} from "./core/run-env.js";
import {
  emitCostSummary,
  costFromEvalReport,
  costFromArm,
} from "./eval-cost.js";
import type { Notify } from "./core/notice.js";
import type { EvalContext, EvalProcess } from "./eval-process.js";
import {
  driverCaveat,
  floatingModelNotice,
  lockWarning,
  logLine,
  reportNotices,
} from "./eval-notices.js";
import type { HarnessLiveDriver } from "./core/live-driver.js";
import {
  hasModelAccess,
  isMeteredAccess,
  CLAUDE_CODE_ACCESS_FIX,
} from "./adapters/claude-code/model-access.js";
import type {
  AgentRunArgs,
  AgentRunner,
  BuiltInEvalDriver,
  EvalDriver,
  EvalUsage,
  ModelOutputParser,
  PlainParsedModelRun,
  ReportedModelRun,
  RunOut,
  RunUsage,
} from "./core/eval-driver.js";
import {
  billedUsageOf,
  experimental_withReportedRead as withReportedRead,
} from "./core/parsed-model-run.js";
import {
  classifyRun,
  emptyWorld,
  lossScope,
  type LossCause,
  type LossReader,
  type RunWorld,
} from "./core/run-loss.js";
import {
  keptRun,
  liveCheck,
  servedOf,
  servedWatch,
  type KeptRun,
  type NoWatch,
  type ServedSource,
  type ServedWatch,
} from "./core/served-model.js";
import {
  servedIn,
  servedRuns,
  tallyServed,
  type ServedRun,
} from "./core/served-tally.js";
import {
  reported,
  reportedNumber,
  unreported,
  type Reported,
} from "./core/reported.js";
// The executing tiers' shared shapes moved to core so a core PORT
// (`HarnessLiveDriver`) can reference them — the core may not import this
// module. Re-exported here unchanged, so `testbud/eval` and every existing
// `from "./eval.js"` import resolve exactly as before.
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
// The report shapes moved to core so every entry that speaks them imports them
// from one module and none imports another entry's barrel. Re-exported here so
// existing `from "./eval.js"` imports resolve as before.
import type {
  ArmReport,
  EvalReport,
  PromptTriggerStat,
  TriggerRateReport,
} from "./core/eval-report.js";
export type {
  ArmReport,
  ArmUsage,
  EvalReport,
  MetricStat,
  PromptTriggerStat,
  TriggerRateReport,
} from "./core/eval-report.js";
import {
  parseToolCalls,
  parseResultEvent,
  streamHookFacts,
  replyFacts,
  parseSubagents,
  servedModelOf,
  streamSkillFacts,
  toolCallGap,
  type ToolCall,
  type Trace,
} from "./harness-test.js";
import {
  cacheKey,
  readCache,
  writeCache,
  snapshotDir,
  restoreDir,
  type CacheMode,
} from "./eval-cache.js";
import { hashDir } from "./dir-hash.js";
import {
  EVAL_RUNTIME,
  harnessVersion,
  localTrialEnv,
  spawnAgent,
  startFailure,
  throwawayEnv,
  type TrialEnv,
  type TrialEnvAt,
} from "./eval-agent-spawn.js";
import { belowModelFloor, isDatedModel } from "./core/model-id.js";
import {
  resolveLock,
  withEvalLock,
  type ResolvedLock,
} from "./eval-lock-run.js";
import {
  attemptRunner,
  credentialCopies,
  machineFor,
  placedRunner,
  probePlan,
  readyOrDeferred,
  readyProbe,
} from "./eval-probe-place.js";
import {
  isSkillDirEntry,
  LOOSE_SKILLS_NAMESPACE,
  pluginName,
  pluginSkills,
  resolveSkillInstall,
} from "./eval-skill-install.js";
import {
  parsedRun,
  timedRun,
  type FinishedTimed,
  type TimedOut,
} from "./eval-timed-run.js";
import { EVAL_CACHE_DIR, TESTBUD_DIR } from "./local-files.js";
import type { EvalLockOptions } from "./eval-lock.js";
import {
  DISK_SPEC_IO,
  EVAL_SPEC_LOCK,
  TRIGGER_RATE_LOCK_SPEC,
} from "./eval-spec-lock.js";
import type { Check } from "./check.js";
import { recordCheck } from "./check-count.js";
import {
  type ToolIntercept,
  buildInterceptSettings,
  serializeIntercepts,
  INTERCEPT_TOOLS_ENV,
} from "./tool-intercept.js";
import { readStubCalls, resetStubCalls, writeStubDir } from "./tool-stub.js";
import {
  isUnanswered,
  unloggedMisses,
  encodeStub,
  type StubCall,
  type ToolStub,
} from "./core/stub-rules.js";
import { parseRepoWorkspace, parseToolStubs } from "./core/eval-spec-parse.js";
import { parseRunEnv } from "./core/run-env-parse.js";
import { ownFields } from "./core/own-fields.js";
import {
  planExecution,
  type ReadyMachine,
  type ExecutionPlan,
  type TrialExecution,
} from "./eval-container.js";
import { confinedShell } from "./eval-confined-attempt.js";
import { parseEvalSandbox } from "./core/eval-sandbox.js";
import { hostShRefusal } from "./core/sandbox-texts.js";
import type { SandboxOption } from "./core/confinement.js";
import {
  attemptMounts,
  containmentOf,
  executionCacheView,
  executionLockView,
  interceptCommand,
  launcherFor,
  sandboxReportOf,
} from "./eval-container-attempt.js";
import type { Mount } from "./core/container.js";
import { uniqueBy } from "remeda";
import type { RepoWorkspace, TrialWorkspaceView } from "./core/workspace.js";
import {
  disposeWorkspace,
  prepareWorkspace,
  recordView,
  seedTrial,
  type PreparedWorkspace,
} from "./eval-workspace.js";
import { z } from "zod";
import {
  claudeResultOf,
  claudeRunLoss,
  isRateLimited,
  resultErrorWhy,
} from "./eval-run-loss.js";
export { claudeRunLoss, isRateLimited };
import { makeTmpDir, removeTrees } from "./core/tmp-root.js";
import type { ContextEvidence } from "./core/context-evidence.js";
import { startContextCapture } from "./eval-context.js";
import {
  aggregate,
  aggregateStats,
  aggregateUsage,
  type Metrics,
} from "./core/eval-aggregate.js";
import { assertPromptDiversity } from "./core/prompt-diversity.js";
import {
  contextInReport,
  lostInReport,
  notRunInReport,
  erroredInReport,
  unansweredInReport,
  unscoredInReport,
} from "./core/eval-report-failures.js";
import { CannotTellError, cannotTellWhy } from "./core/cannot-tell-error.js";
import { assertKnownKeys } from "./core/known-keys.js";
import { stubSkillBody } from "./core/eval-skill-files.js";
import {
  SINGLE_ARM_KEYS,
  shapeEvalSpec,
  type EvalShape,
} from "./eval-spec-shape.js";
import { runEffect } from "./core/effect-run.js";
import type { EvalHost } from "./core/eval-host.js";
import type { RegressionCaseEntry } from "./core/regression-case-entries.js";
import {
  casesReport,
  disposeCases,
  prepareCases,
  type AgentProbe,
  type RunCase,
  type TrialPlan,
  type TrialScore,
} from "./eval-cases.js";
import { casesLock, type CasesLock } from "./eval-cases-lock.js";

/**
 * The adapter the eval runtime drives today (#325): an arm's `extensions` are
 * typed from ITS `harnessTest` capability record, the same way a
 * `HarnessTestSpec` is, so an extension kind it cannot load does not compile.
 */
type EvalAdapter = DefaultTestAdapter;

/**
 * The `settings` field an arm typed over `A` takes: a settings record is one
 * harness's format, so an arm typed over several harnesses cannot carry one.
 *
 * @deprecated Part of the older eval shape; `abTest` takes its arms as `AbArm`s.
 * Removed in the major that removes the older eval shape.
 * @public
 */
export type ArmSettingsField<
  A extends HarnessAdapter,
  All extends HarnessAdapter = A,
> =
  // `true` when `A` names two or more harnesses, as in `UserSettingsField`.
  true extends (
    A extends unknown
      ? [All["name"]] extends [A["name"]]
        ? false
        : true
      : never
  )
    ? {
        readonly settings?: Refused<"settings: a settings record is one harness's format; this arm is typed over several harnesses">;
      }
    : {
        /**
         * Settings (Claude Code: hooks, permissions) for this arm, passed as a
         * `--settings` file written BESIDE the project copy (never into it),
         * so it outranks the project's own settings, which is what an "on" arm
         * needs. `{cwd}` in it is replaced with the copy's path. A harness
         * that takes no settings file for one run refuses an arm that sets
         * them.
         */
        readonly settings?: Readonly<Record<string, unknown>>;
      };

/**
 * One arm of the comparison: the world its trials run in, and what this arm
 * adds to it.
 *
 * The world is built by the same path as `runHarnessTest`: the `project` is
 * byte-copied into a run dir (`{ dir }` copies the working tree as the user's
 * git sees it; nothing ignored unless named in `includeIgnored`), each
 * extension is snapshotted beside it, and HOME sits beside the copy, never
 * inside it.
 *
 * `A` types the arm for the adapter it runs on. Its limit: nothing infers it
 * from a spec (`EvalSpec.arms` holds the default `EvalArm`), so it bites only
 * where you annotate an arm yourself, e.g. `EvalArm<ClaudeCode | Codex>`
 * refuses `settings`. At run time `runEval` checks the arm against the
 * adapter it actually runs on.
 *
 * @deprecated Part of the older eval shape; `abTest` takes its arms as `AbArm`s.
 * Removed in the major that removes the older eval shape.
 * @public
 */
export type EvalArm<A extends HarnessAdapter = HarnessAdapter> = {
  /**
   * The one project the agent runs in: `{ dir, includeIgnored?, overlay?,
   * ref? }` or `{ files }`. Omitted: an empty `{ files: {} }`. Beside
   * `experimental_workspace` or regression cases it must be `{ files }`,
   * whose files are written over the workspace's world.
   */
  readonly project?: Project;
  /**
   * Extensions loaded for this arm beside the project (Claude Code: a plugin
   * dir, `{ kind: "plugin", dir }`, loaded with `--plugin-dir`), each
   * snapshotted, never loaded in place. Loose skills are not an extension:
   * they are part of the project, at the harness's skills path.
   */
  readonly extensions?: HarnessTestSpec<EvalAdapter>["extensions"];
  /**
   * Tools to intercept for this arm (the tool-call spy). Each
   * {@link ToolIntercept} is denied its real execution by an auto-wired PreToolUse
   * hook — the model still emits the `tool_use` (so its arguments land in the
   * `Trace` for `check.tool(name, { with })`), but the side effect (a paid API call, a
   * `git push`, a paid subagent) never happens: the call is intercepted
   * (prevented), NOT executed. This makes a real-model eval **side-effect-free and
   * safe** (it does NOT cut the model-call cost); and because CC surfaces the
   * denial as a *blocked* call, it's for asserting the agent's ATTEMPT, not for
   * stubbing a tool to continue a multi-step flow. See `src/tool-intercept.ts`.
   */
  readonly interceptTools?: readonly ToolIntercept[];
  /**
   * Model alias/id for THIS arm, overriding the eval-level `model`. A model
   * comparison IS a harness A/B — `arms: { sonnet: { model: "claude-sonnet-4-6" },
   * opus: { model: "claude-opus-4-8" } }` — so model-as-an-arm answers "does my
   * harness still hold on the cheaper tier / after a model upgrade?" through the
   * same significance machinery, with no separate model-matrix runner. Omit to
   * use the eval-level model. See `research/eval-architecture.md` (model strategy).
   */
  readonly model?: string;
  /**
   * Reasoning budget for the run (`claude --effort`, e.g. `"low"` or an integer).
   * Lives here beside `model` because it is part of the MEASUREMENT — it moves the
   * output distribution, not the sample size — so it is hashed into the lock and
   * the cache, and never read from an env var. Omit for the harness default.
   */
  readonly effort?: string | number;
} & ArmSettingsField<A>;

/**
 * Context handed to `measure` after a run, to compute that run's metrics. It is
 * a `Trace` (so every check — `check.tool`, `check.skill`, a custom
 * `check(name, fn)` — evaluates over it, the same as over a
 * `runHarnessTest` result) plus the eval-only `sh` end-state probe and `usage`.
 *
 * @deprecated Part of the older eval shape; a scorer reads the `Run` (`testbud/eval`).
 * Removed in the major that removes the older eval shape.
 * @public
 */
export interface RunContext extends Trace {
  readonly cwd: string;
  /** The harness's exit code; -1 when a signal ended it (see {@link timedOut}). */
  readonly exitCode: number;
  /**
   * True when `timeoutMs` ran out and the run was killed. Its metrics are still
   * computed from what the agent did before the kill; its cost was not reported,
   * so `usage` is a floor (see `EvalReport.chargedUsd`).
   */
  readonly timedOut: boolean;
  readonly stdout: string;
  /** `num_turns` reported by claude, or 0. */
  readonly turns: number;
  /** The tools the agent invoked, each paired with its result (parsed from the stream). */
  readonly toolCalls: readonly ToolCall[];
  /** Cost / latency / tokens for this run (use as metrics, e.g. `{ cost: ctx.usage.costUsd }`). */
  readonly usage: EvalUsage;
  /**
   * Run a shell command in the working dir; returns trimmed stdout ("" on error).
   *
   * It runs only inside the trial's sandbox (the trial's env and HOME, its
   * model hosts, its writable dirs). Wherever it would run ON THE HOST — an
   * unconfined trial, a container trial's check, a trigger-rate run — it
   * throws, since the command may run a file the agent wrote (a `test`
   * script, a Makefile, a `conftest.py`). Read files with
   * {@link RunContext.file} instead, or pass `unconfinedSh: { reason }` on
   * the eval to run it on the host with your environment and network. A
   * container trial's `sh` throws under `TESTBUD_EXPECT_SANDBOX=1` either way.
   */
  sh(command: string): string;
  /**
   * @experimental Present exactly when the spec sets `experimental_workspace`.
   * Written by the parent before the agent starts: the trial's own tree, held
   * in a git dir beside the trial, so a scorer can diff what the agent changed.
   */
  readonly experimental_workspace?: TrialWorkspaceView;
}

/**
 * What `paid_runEval` runs: one task, N trials per configuration, each trial
 * scored. Two choices shape it, and each is exactly-one — a type error in
 * TypeScript and a refusal before any trial runs in plain JavaScript:
 *
 * - **Configurations.** `arms` — named configurations compared against each
 *   other (a hook on vs off, two models) — or no `arms`, which is ONE arm named
 *   `"default"`, configured by the top-level `settings` / `plugin` /
 *   `pluginDir` / `skillsDir` / `interceptTools`. Those five fields are refused
 *   beside `arms`: set them on each arm there.
 * - **Scoring.** `checks` — the `check.*` vocabulary, each a 0/1 metric keyed by
 *   its label (`tool(Bash)`), listed in `EvalReport.checks` — or `measure(ctx)`,
 *   your own metrics (numbers or booleans) computed from each run.
 *
 * @deprecated Part of the older eval shape; describe the eval as `defineEval({ cases, task, score, report })` from "testbud/eval".
 * Removed in the major that removes the older eval shape.
 * @public
 */
export type EvalSpec<M extends Metrics = Metrics> = {
  readonly name?: string;
  /**
   * @experimental Run every trial on a sealed copy of a commit of your own
   * repository: the commit's stored bytes of `ref` (no attribute runs, so an
   * `export-ignore` path stays) plus `patch`, one `baseline` commit, no
   * history, no remote, no untracked or ignored file. With `deps: { kind:
   * "node-modules" }` each trial gets its own byte copy of the checkout's
   * installs. Each arm's `project` must then be `{ files }`, written over
   * it. Refused beside an arm's `{ dir }` project, with the cache on, and when
   * the repo's `.testbudrc.json` declares harnesses this runner does not drive.
   * The workspace does not change where the agent runs: `env` and `sandbox`
   * decide it, as for any trial. With `inherit: "none"` it runs in the
   * sandbox, writing only the trial's own folders (the copy among them); with
   * `inherit: "all"` or a sandbox opt-out it runs with your rights.
   */
  readonly experimental_workspace?: RepoWorkspace;
  /**
   * Stub each arm's skill BODIES (frontmatter kept) before the run — for firing
   * comparisons (does the skill get SELECTED?), where a selected skill should
   * stop at selection instead of running its (often expensive) procedure. Each
   * `SKILL.md` in an arm's extension snapshots is stubbed in the snapshot (the
   * source is never touched); arms without an extension are untouched, and a
   * spec where no arm has one is refused.
   * Don't combine with quality metrics: the body is gone, so there is nothing to
   * grade — a `judged` check beside it is refused. See {@link stubSkillBody}.
   */
  readonly stubSkillBodies?: boolean;
  /** Trials per arm. Default 5. */
  readonly trials?: number;
  /** Model alias. Default "haiku". */
  readonly model?: string;
  /**
   * Reasoning budget for the run (`claude --effort`, e.g. `"low"` or an integer).
   * Lives here beside `model` because it is part of the MEASUREMENT — it moves the
   * output distribution, not the sample size — so it is hashed into the lock and
   * the cache, and never read from an env var. Omit for the harness default.
   */
  readonly effort?: string | number;
  /**
   * Tools pre-approved for the run (`--allowedTools`, a permission allowlist);
   * the default tools stay available either way. `[]` approves none.
   * Default: Read Edit Write Bash.
   */
  readonly allowedTools?: readonly string[];
  /** Per-run timeout ms. Default 240000. */
  readonly timeoutMs?: number;
  /** Seconds to wait between runs (avoid rate-limit bursts). Default 4. */
  readonly spacingSec?: number;
  /**
   * Record/replay cache mode. Default `"off"` (always re-sample). `"readwrite"`
   * records each trial (output + post-run files) and replays it on a matching
   * re-run — so editing `measure` re-scores for free; the model is re-called only
   * when a model-affecting input changes. `"read"` replays but never records.
   * The cache key excludes `measure`, so changing your metric still hits.
   */
  readonly cache?: CacheMode;
  /** Where cache records live. Default `.testbud/eval-cache` under cwd. */
  readonly cacheDir?: string;
  /**
   * How many trials to run at once (across all arms × trials). Default 1 (fully
   * sequential — the safe, no-surprise default). Raise it to cut wall-clock time;
   * rate-limit bursts are absorbed by the retry/backoff below.
   */
  readonly concurrency?: number;
  /**
   * Abort the run once measured cost reaches this many USD. In-flight trials
   * finish; remaining ones are skipped, counted in each arm's `notRun`, and
   * `report.aborted` is set. A short arm is not a measurement: the eval is
   * incomplete and writes no lock. Needs the model to report
   * `total_cost_usd` (the eval tier does).
   */
  readonly maxCostUsd?: number;
  /** Retries on a detected rate-limit/overload before giving up. Default 3. */
  readonly rateLimitRetries?: number;
  /** Base backoff ms (doubled each retry). Default 1000. */
  readonly retryBackoffMs?: number;
  /**
   * **Where each trial runs — required, no default.** Three kinds, a ladder:
   *
   * - `{ kind: "local", inherit: "all", reason }` — your real HOME and
   *   environment, minus the parent session's identity, on your machine.
   *   `reason` is printed with the report.
   * - `{ kind: "local", inherit: "none" }` — a throwaway HOME (under the trial's temp dir) and
   *   a scrubbed environment: the OS essentials, the harness's own auth
   *   (`runEnv.keep`, plus its auth file copied in), the eval's own `TESTBUD_*`
   *   variables, and nothing else. `home: { kind: "files", files }` seeds that
   *   HOME first (HOME-relative paths; the harness's auth file cannot be
   *   overwritten). Running a model-driven skill is itself a side effect, so a
   *   `git push` or a write to `~` lands in a disposable HOME. A process the
   *   agent started in the background can still outlive its trial and write
   *   into the trial's folder while it is scored.
   * - `{ kind: "docker", home?, …options }` — the same throwaway HOME and
   *   environment, with every ATTEMPT in a fresh container, stopped before the
   *   attempt is scored, so nothing the agent started survives into scoring.
   *   Needs Docker and the `testcontainers` package; the trial's folders are
   *   mounted at their own paths. The options are the settings that cannot
   *   break that containment (`image`, `platform`, `pullPolicy`, `networkMode`,
   *   `resourcesQuota`, `sharedMemorySize`, `ulimits`, `extraHosts`, `tmpFs`,
   *   `droppedCapabilities`); any other field is refused. Hashed into the
   *   cache and the lock.
   *
   * `{ kind: "inherit", reason }` and `{ kind: "ephemeral", home? }` still
   * parse, as the first two kinds, and print one deprecation warning naming the
   * new spelling; a lock recorded under either stays valid.
   *
   * There is no default because each is wrong silently in one case: inheriting
   * measures the author's machine (their config, their tokens), and a
   * throwaway HOME fails if a user's credential is not where the harness says
   * it is — loudly, on trial 1, which is why it is the one to try first. See
   * `docs/safety.md` (what a child run inherits).
   */
  readonly env: RunEnv;
  /**
   * **The sandbox of a local run** (`env: { kind: "local", inherit: "none" }`).
   * On a machine with srt, each attempt runs in the sandbox: it can reach only
   * its model backend's hosts (named by the harness adapter) and write only the
   * trial's own directories. `runEval` prints one `sandbox:` line per run, and
   * the report's `sandbox` says what ran.
   *
   * - `"auto"` (the default) — the sandbox when this machine has one; without
   *   one, when the adapter cannot name the model hosts (a cloud backend such
   *   as Bedrock), or when the agent runner was passed in (testbud does not
   *   start that agent, so it cannot confine it), the eval is refused before
   *   trial 1 and the refusal names this opt-out.
   * - `"strict"` — refuse to run without the sandbox, as `"auto"` does; it
   *   says so in the spec (as does `TESTBUD_EXPECT_SANDBOX=1`).
   * - `{ dangerouslyUnsandboxed: "<why>" }` — run without the sandbox; the
   *   reason is printed.
   * - `{ external: "<what isolates it>" }` — run without it because a
   *   container or VM isolates the run; one more line says so when no
   *   container or hosted-runner marker is found, and under
   *   `TESTBUD_EXPECT_SANDBOX=1` that case is refused.
   *
   * Before trial 1 one check inside the sandbox reaches every model host and
   * names the hop that failed (the sandbox, the host's HTTPS proxy, the host,
   * TLS). Not a lock input: the same spec locks the same with or without it.
   * `inherit: "all"` gives the run your own machine, so it never uses the
   * sandbox, so `"strict"` or an opt-out beside it is refused; refused with a
   * docker env.
   */
  readonly sandbox?: SandboxOption;
  /**
   * Let `ctx.sh` run ON THE HOST where the trial has no sandbox (an
   * unconfined trial, a container trial's check): with your environment,
   * HOME and network, in the folder the agent wrote. Without it `ctx.sh`
   * throws there; inside a sandboxed trial it runs in the sandbox either way.
   * The reason must not be blank.
   */
  readonly unconfinedSh?: { readonly reason: string };
  /**
   * **Tool stubs on PATH (rung R2)** — fake binaries that answer PER INVOCATION.
   * Build each with {@link experimental_stub}: a list of rules over the argv
   * tokens, first match wins. testbud writes a shim per stub into a temp dir
   * BESIDE the trial's working dir and puts it first on the run's PATH, so a
   * skill/hook/agent — or a script it runs — that calls `gh`/`psql`/`git` gets
   * the recorded answer instead of the real service.
   *
   * An invocation no rule answers is UNANSWERED: the model sees one neutral
   * stderr line and a non-zero exit, no new trials start, the report lists the
   * call (`ArmReport.unansweredStubCalls`), `testbud eval` exits 2 and
   * `--update` writes no lock. Every call is recorded in `RunContext.stubCalls`,
   * so `experimental_stub.called(...)` can assert one happened.
   *
   * The answers are author/recorded fixtures, **never** model-synthesized — a
   * synthesized tool output looks plausible but diverges from the real tool.
   */
  readonly stubs?: readonly ToolStub[];
  /**
   * **The eval LOCK** — a committed staleness gate for CI (see `src/eval-lock.ts`).
   * With a `name` set, `testbud eval --update` (local, on your subscription)
   * records the report to `.testbud/eval-locks/<name>.lock.json`; `--check` (CI)
   * verifies the committed result against the current inputs WITHOUT a model call,
   * failing "stale" when they diverge. Mode normally comes from the CLI; set
   * `lock` to drive it programmatically or point a test at a throwaway dir. The
   * lock engages only when `name` is set (it keys the lock file).
   */
  readonly lock?: EvalLockOptions;
  /**
   * The per-trial context check (testbud#416), on by default: every trial
   * checks that the instruction files the harness should load from the trial's
   * world (`CLAUDE.md`, `AGENTS.md`, their `@`-imports) reached the model's
   * first request. A trial where one did not is NOT scored and the eval fails.
   * `false` turns the check off; the report then says "not checked".
   *
   * @experimental
   */
  readonly experimental_contextCheck?: false;
} & (
  | {
      /** The configurations to compare, by name. */
      readonly arms: Record<string, EvalArm>;
      /**
       * The arm the others are judged against. Named, `testbud eval` prints one
       * verdict line per other arm and metric under the report (`BETTER`,
       * `WORSE`, `NO SIGNAL` with the statistic behind it); left out, it prints
       * none, because which arm is the reference is the author's call. Must be a
       * key of `arms`. Not a measurement input: it never makes a lock stale.
       */
      readonly baseline?: string;
      readonly project?: never;
      readonly extensions?: never;
      readonly settings?: never;
      readonly interceptTools?: never;
    }
  | {
      /** Omitted: one arm, named `"default"`, set up by the fields below. */
      readonly arms?: never;
      readonly baseline?: never;
      /** The one arm's project — see {@link EvalArm.project}. */
      readonly project?: Project;
      /** The one arm's extensions — see {@link EvalArm.extensions}. */
      readonly extensions?: EvalArm["extensions"];
      /** The one arm's settings — see {@link EvalArm}. */
      readonly settings?: EvalArm["settings"];
      /** Tools to intercept — see {@link EvalArm.interceptTools}. */
      readonly interceptTools?: readonly ToolIntercept[];
    }
) &
  (
    | {
        /**
         * The checks to score each trial with — any check over the run:
         * `Trace` checks (`tool`/`skill`/`output`/`mcp`/`judged`) and resource
         * checks (`cost`/`latency`/`tokens`, which read the eval-only `usage`).
         * Each becomes a 0/1 metric keyed by its label; an empty list is refused.
         */
        readonly checks: readonly Check<RunContext>[];
        /** The task prompt given to the agent. */
        readonly task: string;
        readonly measure?: never;
        readonly experimental_regressionCases?: never;
      }
    | {
        /** Compute this run's metrics from its outcome. */
        readonly measure: (ctx: RunContext) => M;
        /** The task prompt given to the agent. */
        readonly task: string;
        readonly checks?: never;
        readonly experimental_regressionCases?: never;
      }
    | {
        /**
         * @experimental Score every trial against fix commits of your own
         * repository (testbud#416): each case's world is its fix reverted at
         * `head`, its task is the symptom file, and a trial is solved when the
         * fix's own tests pass on the agent's tree. Each case is qualified
         * (red fails, gold passes) before any trial. Refused beside `task`,
         * `checks`, `measure`, `experimental_workspace`, and with the cache
         * on.
         */
        readonly experimental_regressionCases: readonly RegressionCaseEntry[];
        readonly task?: never;
        readonly checks?: never;
        readonly measure?: never;
        readonly experimental_workspace?: never;
        readonly cache?: "off";
      }
  );

function writeFiles(cwd: string, files: Record<string, string>): void {
  for (const [p, content] of Object.entries(files)) {
    const full = resolve(cwd, p);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
}

/**
 * Why a Claude Code run errored, or null for one that is evidence. The
 * driver's older `runError`, as Codex's `codexRunError` is for Codex: a run
 * the timeout killed, a `result` the harness marked `is_error` (a 429, a
 * 5xx, a refused request), or a non-zero exit with no `result` at all. Each
 * reads as "the skill did not fire, cost $0" when scored, so a should-not
 * gate would pass on nothing. A run that printed no `result` and exited 0
 * stays evidence. The run-loss rule reads `claudeRunLoss`, its successor,
 * which names the cause. Pure.
 */
export function claudeRunError(out: Readonly<RunOut>): string | null {
  if (out.timedOut === true)
    return "the timeout killed the run before it reported a result";
  const result = claudeResultOf(out);
  if (result !== undefined) return resultErrorWhy(result);
  return out.code === 0
    ? null
    : `the harness exited ${String(out.code)} with no result`;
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

/**
 * How each real runner tells a regression-case run whether its agent binary
 * is there. An injected runner (a test's fake) has none and is not probed.
 */
const AGENT_PROBES = new WeakMap<AgentRunner, () => AgentProbe>();

/** Give `runner` its agent-binary probe. */
export function registerAgentProbe(
  runner: AgentRunner,
  probe: () => AgentProbe,
): void {
  AGENT_PROBES.set(runner, probe);
}

/* v8 ignore start -- the rest of the real-model runtime, as above */

/**
 * Run the eval: every arm × every trial against the real `claude` CLI, each
 * trial scored by `checks` or `measure(ctx)` and aggregated per arm. Requires
 * `claude` on PATH and working model auth. Thin wrapper over `runEvalSpec` with
 * the real agent runner.
 *
 * @public
 */
export async function runEval<M extends Metrics>(
  spec: EvalSpec<M>,
  wiring: EvalWiring,
): Promise<EvalReport> {
  return runEvalReporting(spec, spawnAgent, wiring);
}
/* v8 ignore stop */

const sleep = (ms: number): Promise<void> =>
  new Promise((r) => setTimeout(r, ms));

/** Why a run with no `result` event (one the timeout killed) reports nothing. */
const NO_RESULT = "the run ended without a result event";

/** Two numeric fields of one record, under new names, reported only when both are numbers. */
function reportedPair<K extends string>(
  record: Readonly<Record<string, unknown>>,
  fields: Readonly<Record<K, string>>,
  why: string,
): Reported<Readonly<Record<K, number>>> {
  const entries = Object.entries<string>(fields).map(
    ([name, key]) => [name, record[key]] as const,
  );
  return entries.every(([, v]) => typeof v === "number")
    ? reported(Object.fromEntries(entries) as Record<K, number>)
    : unreported(EVAL_RUNTIME.name, why);
}

/** The `result` event's `usage` keys behind each reported pair. */
const TOKEN_FIELDS = { input: "input_tokens", output: "output_tokens" };
const CACHE_FIELDS = {
  creation: "cache_creation_input_tokens",
  read: "cache_read_input_tokens",
};

/**
 * What a run spent, read from its `result` event. A field the event lacks is
 * `unreported`, and a run with no `result` event reports nothing: its cost is
 * unknown, never $0.
 */
function usageFrom(
  result: Record<string, unknown> | null,
): Omit<RunUsage, "durationMs"> {
  const usage = isRecord(result?.usage) ? result.usage : {};
  const why = (text: string): string =>
    result === null ? NO_RESULT : `the result event carries no ${text}`;
  return {
    costUsd: reportedNumber(
      result?.total_cost_usd,
      EVAL_RUNTIME.name,
      why("total_cost_usd"),
    ),
    tokens: reportedPair(usage, TOKEN_FIELDS, why("token counts")),
    cacheTokens: reportedPair(usage, CACHE_FIELDS, why("cache token counts")),
  };
}

/** Parse per-run cost and tokens from a stream — pure, model-free. */
export function parseUsage(stdout: string): Omit<RunUsage, "durationMs"> {
  return usageFrom(parseResultEvent(stdout));
}

/** `runEval`'s `ctx.usage` from a Claude Code `result` event (0 when absent). */
function legacyUsageFrom(result: Readonly<Record<string, unknown>>): EvalUsage {
  const num = (v: unknown): number => (typeof v === "number" ? v : 0);
  const usage = isRecord(result.usage) ? result.usage : {};
  return {
    costUsd: num(result.total_cost_usd),
    durationMs: num(result.duration_ms),
    inputTokens: num(usage.input_tokens),
    outputTokens: num(usage.output_tokens),
    cacheCreationTokens: num(usage.cache_creation_input_tokens),
    cacheReadTokens: num(usage.cache_read_input_tokens),
  };
}

/** An `assistant` event's message id and usage, or null for any other line. */
function assistantUsage(
  line: string,
): readonly [string, Readonly<Record<string, unknown>>] | null {
  try {
    const evt: unknown = JSON.parse(line);
    if (!isRecord(evt) || evt.type !== "assistant" || !isRecord(evt.message))
      return null;
    const { id, usage } = evt.message;
    return typeof id === "string" && isRecord(usage) ? [id, usage] : null;
  } catch {
    return null;
  }
}

/**
 * What a run with no `result` event had spent, read from its `assistant`
 * events: a FLOOR, not a measurement. Each API response is counted once (the
 * events of one response share its message id). Input and cache tokens are
 * exact; `output_tokens` is the count at `message_start`, a placeholder far
 * below the real one, and no USD is reported at all — Claude Code's cost
 * tracking docs say the same of this recovery path.
 */
function streamUsage(stdout: string): EvalUsage {
  const byId = Object.fromEntries(
    stdout
      .split("\n")
      .map(assistantUsage)
      .filter((e) => e !== null),
  );
  const sum = (key: string): number =>
    Object.values(byId).reduce(
      (acc, u) => acc + (typeof u[key] === "number" ? u[key] : 0),
      0,
    );
  return {
    costUsd: 0,
    durationMs: 0,
    inputTokens: sum("input_tokens"),
    outputTokens: sum("output_tokens"),
    cacheCreationTokens: sum("cache_creation_input_tokens"),
    cacheReadTokens: sum("cache_read_input_tokens"),
  };
}

/** A reported value, or 0 for one the harness did not report: the old shape's reading. */
const orZero = <T>(r: Reported<T>, zero: T): T =>
  r.state === "reported" ? r.value : zero;

/** A parser's own `usage`, when it is written in the plain-number spelling. */
function plainUsageOf(
  parse: ModelOutputParser,
  out: Readonly<RunOut>,
): Readonly<Record<string, unknown>> | undefined {
  const u: unknown = parse(out).usage;
  if (!isRecord(u)) return undefined;
  const cost = u.costUsd;
  return isRecord(cost) ? undefined : u;
}

/**
 * `ctx.usage` as `runEval` has always shaped it: plain numbers, 0 where
 * nothing was reported. A Claude Code run reads its stream as it always did
 * (the `result` event, or the assistant events' floor for a run with none).
 * A parser in the plain-number spelling has its own numbers passed through,
 * its own `durationMs` included, as they always were; a parser in the
 * `Reported` spelling is read off what it reported, timed by the engine.
 */
export function legacyUsage(
  out: Readonly<RunOut>,
  usage: RunUsage,
  parse: ModelOutputParser,
): EvalUsage {
  if (parse === parseClaudeRun || parse === parseClaudeRunPlain) {
    const result = parseResultEvent(out.stdout);
    return result === null ? streamUsage(out.stdout) : legacyUsageFrom(result);
  }
  const plain = plainUsageOf(parse, out);
  const num = (k: string, fallback: number): number => {
    const v = plain?.[k];
    return typeof v === "number" ? v : fallback;
  };
  const tokens = orZero(usage.tokens, { input: 0, output: 0 });
  const cache = orZero(usage.cacheTokens, { creation: 0, read: 0 });
  return {
    costUsd: num("costUsd", orZero(usage.costUsd, 0)),
    durationMs: num("durationMs", usage.durationMs),
    inputTokens: num("inputTokens", tokens.input),
    outputTokens: num("outputTokens", tokens.output),
    cacheCreationTokens: num("cacheCreationTokens", cache.creation),
    cacheReadTokens: num("cacheReadTokens", cache.read),
  };
}

/**
 * Parse Claude Code's stream-json stdout into the common trace fields.
 *
 * @public
 */
export function parseClaudeRun(out: RunOut): ReportedModelRun {
  const result = parseResultEvent(out.stdout);
  const toolCalls = parseToolCalls(out.stdout);
  return {
    turns: reportedNumber(
      result?.num_turns,
      EVAL_RUNTIME.name,
      result === null ? NO_RESULT : "the result event carries no num_turns",
    ),
    output: typeof result?.result === "string" ? result.result : "",
    toolCalls,
    ...toolCallGap(out.stdout),
    skills: streamSkillFacts(out.stdout, toolCalls),
    hooks: streamHookFacts(out.stdout),
    subagents: parseSubagents(out.stdout),
    replies: replyFacts(out.stdout),
    experimental_servedModel: servedModelOf(out.stdout),
    usage: usageFrom(result),
  };
}

/**
 * Claude Code's stream-json in the plain-number spelling: what
 * `paid_claudeEvalDriver.parse` returns, field for field as it always did
 * (`turns` and every count 0 when the run reported none, `costObserved`
 * false when it reported no cost), so an adapter that wraps it keeps reading
 * numbers. testbud's own engine reads the run through {@link parseClaudeRun},
 * which says what was not reported.
 */
export const parseClaudeRunPlain = withReportedRead(
  (out: RunOut): PlainParsedModelRun => {
    const result = parseResultEvent(out.stdout);
    const run = parseClaudeRun(out);
    return {
      output: run.output,
      toolCalls: run.toolCalls,
      ...(run.toolCallsNotCaptured === undefined
        ? {}
        : { toolCallsNotCaptured: run.toolCallsNotCaptured }),
      ...(run.skills === undefined ? {} : { skills: run.skills }),
      hooks: run.hooks,
      subagents: run.subagents,
      replies: run.replies,
      ...(run.experimental_servedModel === undefined
        ? {}
        : { experimental_servedModel: run.experimental_servedModel }),
      turns: typeof result?.num_turns === "number" ? result.num_turns : 0,
      usage:
        result === null ? streamUsage(out.stdout) : legacyUsageFrom(result),
      costObserved: typeof result?.total_cost_usd === "number",
    };
  },
  parseClaudeRun,
);

/**
 * Classify a timed run once (`classifyRun`): finished, with the timed run a
 * scorer may read, or lost, with why. Every real-model path of the older
 * eval shapes asks this before it builds a context, so a lost run never
 * reaches a `measure`, a check or a `fired` predicate.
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

function makeContext(
  cwd: string,
  run: FinishedTimed,
  parse: ModelOutputParser = parseClaudeRun,
): RunContext {
  return contextOf(cwd, run, parse).ctx;
}

/**
 * A run's context, whose `usage` keeps `runEval`'s old shape, and what the
 * run reported it spent, `unreported` where it wrote nothing: what the
 * engine charges, counts and aggregates.
 */
function contextOf(
  cwd: string,
  run: FinishedTimed,
  parse: ModelOutputParser = parseClaudeRun,
): { readonly ctx: RunContext; readonly usage: RunUsage } {
  const { out, wallMs } = run;
  const p = parsedRun(run);
  const usage: RunUsage = { ...p.usage, durationMs: wallMs };
  const ctx: RunContext = {
    cwd,
    exitCode: out.code,
    timedOut: out.timedOut === true,
    stdout: out.stdout,
    // TODO(#1246): `turns` on the trace is still a number; an unreported
    // count reads as 0 here until the trace carries `Reported` too.
    turns: p.turns.state === "reported" ? p.turns.value : 0,
    toolCalls: p.toolCalls,
    hooks: p.hooks,
    output: p.output,
    subagents: p.subagents,
    replies: p.replies,
    ...(p.skills === undefined ? {} : { skills: p.skills }),
    usage: legacyUsage(out, usage, parse),
    // The eval tier drives the real API (no mock between the agent and the model),
    // so the requests can't be captured here — modelRequests is harness-tier only.
    modelRequests: [],
    file: (p) => {
      const f = resolve(cwd, p);
      return existsSync(f) ? readFileSync(f, "utf-8") : null;
    },
    // A trigger-rate or selection check runs after the run, outside its sandbox.
    sh: refusedShell(
      hostShRefusal("this check runs outside the run's sandbox"),
    ),
  };
  return { ctx, usage };
}

/** `ctx.sh` on the host: the caller's env, in `cwd`, no sandbox. */
function hostShell(cwd: string): (command: string) => string {
  return (command) => {
    try {
      return execSync(command, {
        cwd,
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    } catch (e) {
      // Return captured stdout even on a non-zero exit (e.g. `lint` exits 2
      // but still prints its findings), rather than swallowing it.
      const out = (e as { stdout?: string }).stdout;
      return typeof out === "string" ? out.trim() : "";
    }
  };
}

/** A `ctx.sh` that runs nothing and throws `reason`. */
function refusedShell(reason: string): (command: string) => string {
  return () => {
    throw new Error(reason);
  };
}

/** What a trial's `ctx.sh` runs in: the trial's sandbox when it had one. */
interface ShellAt {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>> | undefined;
  readonly mounts: readonly Mount[];
  readonly timeoutMs: number;
  /** The eval's `unconfinedSh`: the host is allowed where there is no sandbox. */
  readonly hostAllowed: boolean;
}

/**
 * A trial's `ctx.sh`. A confined trial's runs in its sandbox, since the
 * command may execute what the agent wrote. Anywhere else it would run on the
 * host, so it throws unless the eval passed `unconfinedSh`; a container
 * trial's throws under `TESTBUD_EXPECT_SANDBOX=1` either way, since that
 * promise is that no model-written code runs unconfined.
 */
function shellFor(
  ex: TrialExecution,
  at: ShellAt,
): (command: string) => string {
  switch (ex.kind) {
    case "confined":
      return confinedShell({ ex, ...at });
    case "host":
      return at.hostAllowed
        ? hostShell(at.cwd)
        : refusedShell(hostShRefusal("this trial ran without a sandbox"));
    case "container":
      return containerShell(ex.checkShell, at);
  }
}

/** A container trial's `ctx.sh`: it would run on the host, outside the container. */
function containerShell(
  checkShell: "host" | "refused",
  at: ShellAt,
): (command: string) => string {
  if (checkShell === "refused") return refusedShell(CONTAINER_SH_REFUSED);
  return at.hostAllowed
    ? hostShell(at.cwd)
    : refusedShell(
        hostShRefusal("a docker trial's check runs outside its container"),
      );
}

const CONTAINER_SH_REFUSED =
  "ctx.sh: a container trial's check runs on the host, outside the container, and " +
  "TESTBUD_EXPECT_SANDBOX=1 promises that nothing the agent wrote runs unconfined. " +
  "Read the files with ctx.file, or unset TESTBUD_EXPECT_SANDBOX for this run";

/**
 * The set of skills that RESOLVED (the `Skill` tool fired without error) in a run,
 * by their namespaced id (e.g. `superpowers:test-driven-development`). The
 * multi-skill generalization of {@link check.skill}: where a trigger-rate run
 * asks "did skill X fire?", a SELECTION-collision run asks "which skills fired?" —
 * so a single pass over the plugin's prompts reveals whether one skill's prompt
 * wrongly activates a SIBLING (the behavioral confirmation of the deterministic
 * `description-overlap` proxy). Errored Skill calls are excluded, like
 * `check.skill`.
 */
export function whichSkillsFired(trace: Trace): string[] {
  const ids = new Set<string>();
  for (const c of trace.toolCalls) {
    if (c.name !== "Skill" || c.isError) continue;
    const id = (c.input as { skill?: string } | undefined)?.skill;
    if (typeof id === "string" && id.length > 0) ids.add(id);
  }
  return [...ids];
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
  readonly tools?: readonly string[];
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
      tools: args.tools ?? ["Read", "Edit", "Write", "Bash", "Skill"],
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
      ),
    );
    if (classified.kind === "lost")
      return stepOf({ fired: [], errored: true }, classified);
    const trace = makeContext(cwd, classified.run, reader.parse);
    return stepOf({
      fired: whichSkillsFired(trace),
      errored: false,
      served: {
        requested: args.model,
        served: servedOf(classified.run.parsed, reader.harness),
      },
    });
  } finally {
    removeTrees([cwd]); // never throws (#626)
  }
}

/** Resolved per-run settings shared across an eval's trials. */
interface RunConfig {
  readonly model: string;
  readonly effort?: string | number;
  readonly tools: readonly string[];
  readonly timeoutMs: number;
  readonly cache: CacheMode;
  readonly cacheDir: string;
}

/**
 * Run one trial through the cache: on a hit, restore the recorded post-run
 * filesystem into `cwd` and return the recorded output (no model call); on a
 * miss, run the agent and (in `readwrite`) record output + cwd snapshot. The
 * cache key excludes `measure`, so editing the metric still replays.
 */
async function runWithCache(
  runArgs: AgentRunArgs,
  keyParts: {
    /** The trial's world by digest: the project copy and each extension. */
    subject: unknown;
    settings: unknown;
    trialIndex: number;
    /** The run's env WITHOUT the stub PATH entry (a fresh temp dir per trial). */
    env: Record<string, string> | undefined;
    /** Encoded stubs — a changed answer is a changed input. */
    stubs: readonly string[];
    /** Where the run executes (kind + seed), never the per-trial HOME path. */
    runEnv: unknown;
    /** The container an attempt runs in; undefined on the host runner. */
    execution: unknown;
  },
  runner: AgentRunner,
  cfg: RunConfig,
  collect: () => TrialObservations,
): Promise<CachedTrial> {
  if (cfg.cache === "off") {
    const run = await timedRun(runner, runArgs);
    return { ...run, ...collect(), source: "live", keep: NOTHING_TO_KEEP };
  }
  const key = cacheKey({
    task: runArgs.task,
    model: runArgs.model,
    effort: runArgs.effort,
    tools: runArgs.tools,
    subject: keyParts.subject,
    settings: keyParts.settings,
    env: keyParts.env,
    stubs: keyParts.stubs.length > 0 ? keyParts.stubs : undefined,
    runEnv: keyParts.runEnv,
    execution: keyParts.execution,
    // The harness binary evolves fast; a CLI upgrade must invalidate (stale
    // replay otherwise serves a result from a different system prompt).
    harnessVersion: harnessVersion(),
    trialIndex: keyParts.trialIndex,
    // The per-run budget cap ends a turn early: a trial recorded under one cap
    // is not the trial another cap asks for.
    maxBudgetUsd: runArgs.maxBudgetUsd,
  });
  const hit = readCache(cfg.cacheDir, key);
  // A run that never reached the model is not replayed: the real runner now
  // throws on one, and an entry cached before that guard existed would
  // otherwise be scored as a trial on every later run.
  if (hit && startFailure(hit.out) === null) {
    restoreDir(runArgs.cwd, hit.files);
    // The stub log lives beside the work dir, so the record carries it: a
    // replayed trial reports the same calls, unanswered ones included. The
    // context evidence likewise; a record without it was never checked.
    return {
      out: hit.out,
      // The recorded run's own wall clock, not the replay's.
      wallMs: hit.wallMs,
      stubCalls: hit.stubCalls,
      context: hit.context ?? {
        kind: "unobservable",
        why: "replayed-without-evidence",
        files: [],
      },
      source: "cached",
      keep: NOTHING_TO_KEEP,
    };
  }
  const { out, wallMs } = await timedRun(runner, runArgs);
  refuseCancelled(runArgs.signal);
  const seen = collect();
  // Recorded once the trial is classified (`keep`), so a run the loss rule
  // reads as answered by another model never replays into a later eval.
  const keep = (_kept: KeptRun): void => {
    if (cfg.cache !== "readwrite") return;
    writeCache(cfg.cacheDir, key, {
      out,
      wallMs,
      files: snapshotDir(runArgs.cwd),
      ...(seen.stubCalls === undefined ? {} : { stubCalls: seen.stubCalls }),
      context: seen.context,
    });
  };
  return { out, wallMs, ...seen, source: "live", keep };
}

/**
 * A trial's run through the cache: where its output came from, and how to
 * record a live one, which the caller does once the loss rule has read it.
 */
type CachedTrial = TrialObservations &
  TimedOut & {
    readonly source: ServedSource;
    /** Record a live run, once the loss rule kept it (`keptRun`). */
    readonly keep: (kept: KeptRun) => void;
  };

/** A run with nothing to record: a cache hit, or a cache that is off. */
const NOTHING_TO_KEEP = (): void => undefined;

/**
 * Throw for a run whose signal fired. A cancelled run's output is partial:
 * replayed later it would count as a real trial, so it is neither recorded nor
 * returned to be scored (#527). The retry's interruption already stops most
 * cancelled runs; this covers one that finished as the cancel arrived.
 */
export function refuseCancelled(
  signal: Readonly<AbortSignal> | undefined,
): void {
  if (signal?.aborted === true) throw new Error("trial cancelled");
}

/** What a trial observed besides its output: stub calls and context evidence. */
interface TrialObservations {
  readonly stubCalls: readonly StubCall[] | undefined;
  readonly context: ContextEvidence;
}

/**
 * The `testbud hook-runtime intercept-tool` command, as an absolute `node <cli> …`
 * invocation — the eval runs in a throwaway cwd where `npx testbud` wouldn't
 * resolve, so the auto-wired PreToolUse hook must point at this CLI's own `cli.js`
 * (resolved from `__dirname`, the same way `run-hook.ts`/`sandbox.ts` locate their
 * entries).
 */
const INTERCEPT_TOOL_HOOK_CLI =
  [
    join(import.meta.dirname, "cli.js"),
    join(import.meta.dirname, "..", "dist", "cli.js"),
  ].find((p) => existsSync(p)) ?? join(import.meta.dirname, "cli.js");
/**
 * How the intercept hook and a stub shim reach testbud on the host: this node
 * (`node`, the root's `execPath`) and `cli.js`, since `npx testbud` does not
 * resolve from a throwaway dir. The hook runs `cli.js hook-runtime
 * intercept-tool` (`interceptCommand`), a shim `cli.js hook-runtime stub`. A
 * container attempt uses the image's own pair.
 */
const stubLauncher = (node: string): { node: string; cli: string } => ({
  node,
  cli: INTERCEPT_TOOL_HOOK_CLI,
});

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object";
}

/* v8 ignore start -- probes the real binary; a test registers its own probe */
registerAgentProbe(spawnAgent, () =>
  harnessVersion() === "unknown"
    ? { kind: "missing", binary: EVAL_RUNTIME.agentBinary }
    : { kind: "found" },
);
/* v8 ignore stop */

/**
 * Merge the tool-intercept PreToolUse hook into an arm's resolved settings
 * (appending to any existing `PreToolUse` list). Returns the settings unchanged
 * when there are no intercepts. The intercept list itself rides the
 * `TESTBUD_INTERCEPT_TOOLS` env, not the settings — see {@link executeTrial}.
 */
function withInterceptToolHook(
  settings: unknown,
  intercepts: readonly ToolIntercept[],
  command: string,
): unknown {
  if (intercepts.length === 0) return settings;
  const intercept = buildInterceptSettings(intercepts, { command });
  const base = isRecord(settings) ? settings : {};
  const baseHooks = isRecord(base.hooks) ? base.hooks : {};
  const basePre: unknown[] = Array.isArray(baseHooks.PreToolUse)
    ? (baseHooks.PreToolUse as unknown[])
    : [];
  return {
    ...base,
    hooks: {
      ...baseHooks,
      PreToolUse: [...basePre, ...intercept.hooks.PreToolUse],
    },
  };
}

/**
 * The parts of a run environment that move behaviour — where it runs and the
 * seed — for the cache key and the lock. Never the per-trial HOME path, and
 * never an `inherit: "all"` reason (prose, not an input). The key's kind
 * tokens are fixed (`inherit`, `ephemeral`, `docker`) and independent of how a
 * spec spells its env, so both spellings of one env hash the same and a
 * committed lock stays valid.
 */
function runEnvKeyView(env: NormalizedRunEnv): unknown {
  switch (env.kind) {
    case "docker":
      return { kind: "docker", home: env.home };
    case "local":
      return localKeyView(env);
  }
}

function localKeyView(env: LocalRunEnv): unknown {
  switch (env.inherit) {
    case "none":
      return { kind: "ephemeral", home: env.home };
    case "all":
      return { kind: "inherit" };
  }
}

/**
 * The run environment as a report carries it: where it ran, and an
 * `inherit: "all"` reason, in the spelling the spec wrote (a deprecated
 * `inherit`/`ephemeral` comes back as written).
 */
function runEnvReportView(
  env: NormalizedRunEnv,
  written: RunEnv["kind"],
): EvalReport["env"] {
  switch (env.kind) {
    case "docker":
      return { kind: "docker" };
    case "local":
      return written === "inherit" || written === "ephemeral"
        ? deprecatedReportView(env)
        : localReportView(env);
  }
}

function deprecatedReportView(env: LocalRunEnv): EvalReport["env"] {
  switch (env.inherit) {
    case "none":
      return { kind: "ephemeral" };
    case "all":
      return { kind: "inherit", reason: env.reason };
  }
}

function localReportView(env: LocalRunEnv): EvalReport["env"] {
  switch (env.inherit) {
    case "none":
      return { kind: "local", inherit: "none" };
    case "all":
      return { kind: "local", inherit: "all", reason: env.reason };
  }
}

/**
 * Build a trial's environment from the spec's run environment.
 * `inherit: "none"` and `docker`: a throwaway HOME (`home`, a directory BESIDE
 * the trial cwd — never in it, or a cache snapshot of the cwd would carry the
 * credentials and the seed), seeded (the seed first, then the harness's own
 * auth file), and a scrubbed allowlist env — the eval's injected keys
 * (`TESTBUD_INTERCEPT_TOOLS`) allowlisted through so interception works.
 * `inherit: "all"`: an overlay on the caller's env. The stub bin dir, when
 * there is one, goes first on PATH; in a container the host's PATH is dropped
 * (`containerPath`).
 */
async function trialEnv(
  runEnv: NormalizedRunEnv,
  at: TrialEnvAt,
): Promise<TrialEnv> {
  switch (runEnv.kind) {
    case "docker": {
      const base = await throwawayEnv(runEnv.home, at);
      return {
        env: containerPath(base, at.stubBin),
        replaceEnv: true,
        keyEnv: base,
      };
    }
    case "local":
      return localTrialEnv(runEnv, at);
  }
}

/**
 * A container attempt's env: the host's PATH names host directories the image
 * does not have, so it is dropped. What stays is only the stub bin dir, which
 * the container host puts before the image's own PATH.
 */
function containerPath(
  base: Readonly<Record<string, string>>,
  stubBin: string | undefined,
): Readonly<Record<string, string>> {
  const rest = Object.fromEntries(
    Object.entries(base).filter(([k]) => k !== "PATH"),
  );
  return stubBin === undefined ? rest : { ...rest, PATH: stubBin };
}

/** A finished trial: its score, usage, and the stub calls nobody answered. */
interface TrialOutcome {
  readonly score: TrialScore;
  /** What the run reported it spent; `ctx.usage` is its old-shape reading. */
  readonly usage: RunUsage;
  readonly unanswered: readonly StubCall[];
  /** Did the instruction files reach the model? `missing` → not scored. */
  readonly context: ContextEvidence;
  /**
   * Set when the trial was lost to a cause that reaches past it
   * (`lossScope`): `case`, a fact of its world (a hook that never launched),
   * so no other trial of the arm starts; `eval`, a fact every trial shares (a
   * refused login, a rate limit after the retries), so no new trial starts.
   */
  readonly stops?: "case" | "eval";
  /** The model a finished trial asked for and the model that served it. */
  readonly served?: ServedRun;
}

/** How far a lost trial's cause stops the pool, as {@link TrialOutcome.stops}. */
function stopsOf(cause: LossCause): Pick<TrialOutcome, "stops"> {
  const scope = lossScope(cause);
  return scope === "run" ? {} : { stops: scope };
}

/** Execute one trial in a fresh world; returns its metric row + usage. */
async function executeTrial(
  spec: ParsedEvalSpec,
  arm: EvalArm,
  trial: {
    readonly index: number;
    readonly armName: string;
    readonly plan: TrialPlan;
    readonly maxBudgetUsd?: number;
    readonly signal?: AbortSignal;
  },
  how: {
    readonly retrying: RetryingRunner;
    readonly execution: TrialExecution;
    /** The eval's memory of the model that served its first runs. */
    readonly served: ServedWatch;
  },
  cfg: RunConfig,
): Promise<TrialOutcome> {
  const { index: trialIndex, maxBudgetUsd, signal, plan } = trial;
  const { retrying, execution } = how;
  // What every command written for the agent calls back into: this node and
  // CLI on the host, the image's own in a container.
  const launcher = launcherFor(execution, stubLauncher(spec.proc.execPath));
  // Built before any other temp dir, so a refused world leaves nothing behind.
  // TODO(#745): these trees, including the credential copy, are not removed on SIGINT.
  const world = buildTrialWorld(spec, arm, plan.workspace);
  const cwd = world.projectDir;
  // The throwaway HOME: beside the copy (never in it), so `snapshotDir(cwd)`
  // (the cache record) never sees the credentials file, and the agent's `ls -a`
  // of its project does not show it. An `inherit: "all"` run leaves it empty.
  const home = world.homeDir;
  const intercepts = arm.interceptTools ?? [];
  const settings = withInterceptToolHook(
    arm.settings,
    intercepts,
    interceptCommand(launcher),
  );
  const settingsFile = writeSettingsBeside(world, settings);
  // The trial's world decides what its first request must carry (testbud#416).
  const observed = startContextCapture({
    runtime: EVAL_RUNTIME,
    world: worldHost.textFiles(cwd),
    enabled: spec.experimental_contextCheck !== false,
  });
  // Tool stubs (rung R2): a shim per stub in a temp dir BESIDE the work dir —
  // not in it, so the agent does not find testbud plumbing in its project.
  const stubs = spec.stubs;
  const stubDir = stubs.length > 0 ? writeStubDir(stubs, launcher) : undefined;
  // The trial's base record: a git dir beside the work dir (never in it, so
  // the agent's own git cannot reach it), removed with it.
  const baseDir = plan.workspace === undefined ? undefined : makeTmpDir("base");
  try {
    // The eval-injected overlay (TESTBUD_INTERCEPT_TOOLS), if any.
    const overlay =
      intercepts.length > 0
        ? { [INTERCEPT_TOOLS_ENV]: serializeIntercepts(intercepts) }
        : undefined;
    const run = await trialEnv(spec.env, {
      home,
      overlay,
      stubBin: stubDir?.binDir,
      parentEnv: spec.proc.env,
    });
    // Every host directory the attempt touches, mounted at its own path when
    // the attempt runs in a container: the run dir holds the copy, HOME, the
    // extension snapshots and the settings file.
    const mounts = attemptMounts({
      runDir: world.runDir,
      extensionDirs: world.extensions.map((e) => e.dir),
      baseDir,
      stubRoot: stubDir?.root,
      captureDirs: observed.dirs,
    });
    // The workspace trial's base, recorded after every per-arm write and
    // before the spawn. A workspace trial is laid again before each retried
    // attempt, so a scored tree is one attempt's work (#416).
    const at = { cwd, gitDir: baseDir };
    const armView = { name: trial.armName, paths: armPathsOf(arm) };
    const laid = layPerAttempt(
      viewOf(plan.workspace, at, armView),
      relayOf(plan.workspace, at, { arm, view: armView }),
    );
    // A model comparison is a harness A/B: an arm may override the model.
    const model = arm.model ?? cfg.model;
    const { out, wallMs, stubCalls, context, source, keep } =
      await runWithCache(
        {
          task: plan.task,
          cwd,
          model,
          effort: arm.effort ?? cfg.effort,
          tools: cfg.tools,
          settingsFile,
          pluginDirs: world.extensions.map((e) => e.dir),
          timeoutMs: cfg.timeoutMs,
          ...(maxBudgetUsd === undefined ? {} : { maxBudgetUsd }),
          ...(signal === undefined ? {} : { signal }),
          // The request-body channel is added here, not in `run`: it is an
          // observation, not an input, so it stays out of the cache key.
          env:
            Object.keys(observed.env).length === 0
              ? run.env
              : { ...run.env, ...observed.env },
          replaceEnv: run.replaceEnv,
        },
        {
          subject: subjectOf(world, spec),
          settings,
          trialIndex,
          env: run.keyEnv,
          stubs: stubs.map(encodeStub),
          runEnv: runEnvKeyView(spec.env),
          execution: executionCacheView(execution),
        },
        // A rate-limited attempt is discarded and retried; its stub calls must
        // go with it, or the retry inherits a used-up `inOrder` answer and the
        // report counts calls from a run nobody scores.
        retrying(() => {
          observed.reset();
          if (stubDir !== undefined) resetStubCalls(stubDir);
          laid.beforeAttempt();
        }, mounts),
        cfg,
        () => ({
          stubCalls: stubDir === undefined ? undefined : readStubCalls(stubDir),
          context: observed.finish(),
        }),
      );
    // Classified before a context exists: a lost trial (the timeout killed
    // it, a signal ended it, it exited non-zero, its result is an error) is
    // never handed to `measure`, a check or a case's scorer. It is billed
    // and reported lost, so the eval ends incomplete, never passed.
    const classified = classifyTimed({ out, wallMs }, CLAUDE_READER, {
      ...world,
      served: { kind: "watched", watch: how.served, requested: model, source },
    });
    const kept = keptRun(classified);
    if (kept !== null) keep(kept);
    if (classified.kind === "lost")
      return {
        score: { kind: "lost", why: classified.why },
        usage: billedUsage({ out, wallMs }, CLAUDE_READER.parse),
        unanswered: (stubCalls ?? []).filter((c) => isUnanswered(c.outcome)),
        context,
        ...stopsOf(classified.cause),
      };
    const { ctx: base, usage } = contextOf(
      cwd,
      classified.run,
      CLAUDE_READER.parse,
    );
    const view = laid.view();
    const ctx: RunContext = {
      ...base,
      // What the check runs may be the agent's: it runs where the agent ran.
      sh: shellFor(execution, {
        cwd,
        env: run.env,
        mounts,
        timeoutMs: cfg.timeoutMs,
        hostAllowed: spec.unconfinedSh !== undefined,
      }),
      ...(stubCalls === undefined ? {} : { stubCalls }),
      ...(view === undefined ? {} : { experimental_workspace: view }),
    };
    return {
      // Scored before `finally` removes the trial dir: a case scores the tree.
      score: await scoreOrLost(plan, ctx),
      usage,
      unanswered: unansweredCalls(ctx, stubCalls, stubs),
      context,
      served: {
        requested: model,
        served: servedOf(classified.run.parsed, CLAUDE_READER.harness),
      },
    };
  } finally {
    observed.dispose();
    // Never throws: an agent's leftover process must not cost the score
    // computed above (#626). The credential copy goes first, so it is gone
    // even when the rest of the run dir stays behind.
    removeTrees([
      ...credentialCopies(home),
      world.runDir,
      stubDir?.root,
      baseDir,
    ]);
  }
}

/**
 * A trial's score, or the trial LOST when its scorer could not tell (a judge
 * with no verdict, a check the run carries no evidence for): it is left out
 * of every rate and the report says so, never scored 0 and never a reason to
 * drop the trials already paid for. Any other throw keeps rejecting the eval.
 */
async function scoreOrLost(
  plan: TrialPlan,
  ctx: RunContext,
): Promise<TrialScore> {
  try {
    return await plan.score(ctx);
  } catch (e) {
    if (e instanceof CannotTellError)
      return { kind: "lost", why: cannotTellWhy(e) };
    throw e;
  }
}

/** The project an arm runs in: its own, or an empty fixture. */
const projectOf = (arm: EvalArm): Project => arm.project ?? { files: {} };

/** The extensions an arm loads; a refused extension type carries no value. */
function extensionsOf(arm: EvalArm): readonly Extension[] {
  return (arm.extensions ?? []).flatMap((e) => ("kind" in e ? [e] : []));
}

/**
 * The world of one trial, built by the harness-test world builder: the
 * project copy, HOME beside it, a snapshot of each extension. Beside a
 * workspace, the "copy" is the workspace's own seed with the arm's fixture
 * files written over it. With `stubSkillBodies`, each extension snapshot's
 * skills are stubbed in the snapshot.
 */
function buildTrialWorld(
  spec: ParsedEvalSpec,
  arm: EvalArm,
  ws: PreparedWorkspace | undefined,
): EvalWorld {
  const tools =
    ws === undefined
      ? spec.world
      : {
          ...spec.world,
          host: { ...spec.world.host, copyProject: workspaceCopy(ws) },
        };
  const world = buildWorld(
    tools,
    { project: projectOf(arm), extensions: extensionsOf(arm) },
    { files: {} },
  );
  if (spec.stubSkillBodies === true)
    world.extensions.forEach((e) => {
      stubSkillsIn(e.dir);
    });
  return world;
}

/** A built trial world (the eval probes its binary itself, so no version). */
type EvalWorld = Omit<BuiltWorld, "version">;

/**
 * What a trial's world is, by digest: the project copy and each extension.
 * The digests are taken before `stubSkillBodies` rewrites the skills, so the
 * setting is part of the identity: the cache and the lock must never replay a
 * full-body run for a stubbed one, or the reverse.
 */
function subjectOf(world: EvalWorld, spec: ParsedEvalSpec): unknown {
  return {
    digest: world.digest,
    // Only when stubbed, so a full-body world keeps the identity, and every
    // committed lock its bytes (eval-lock-wiring.test.ts).
    ...(spec.stubSkillBodies === true ? { skillBodies: "stubbed" } : {}),
    extensions: world.extensions.map((e) => ({
      kind: e.kind,
      digest: e.digest,
    })),
  };
}

/**
 * An arm's world by digest, for the lock: built in a throwaway run dir and
 * removed. Beside a workspace the arm's project is a fixture written over the
 * workspace, whose own tree the lock already holds.
 */
function armSubject(spec: ParsedEvalSpec, arm: EvalArm): unknown {
  const world = buildWorld(
    spec.world,
    { project: projectOf(arm), extensions: extensionsOf(arm) },
    { files: {} },
  );
  try {
    return subjectOf(world, spec);
  } finally {
    removeTrees([world.runDir]);
  }
}

/**
 * The project copy of a workspace trial: the workspace's seed, then the
 * arm's fixture files over it. Its digest is the template's tree. A `{ dir }`
 * arm project is refused: the trial's world is the workspace.
 */
function workspaceCopy(
  ws: PreparedWorkspace,
): (project: PlannedProject, dest: string) => CopyResult {
  return (project, dest) => {
    /* v8 ignore start -- workspaceOf refuses a `{ dir }` arm before trial 1; this keeps the type honest */
    if (project.kind === "repo")
      return Result.fail({ kind: "workspace-with-repo-project" });
    /* v8 ignore stop */
    layWorkspace(ws, project.files, dest);
    return Result.succeed(ws.template.tree);
  };
}

/** Seed `cwd` from the workspace, then write `files` over it. */
function layWorkspace(
  ws: PreparedWorkspace,
  files: readonly (readonly [string, string])[],
  cwd: string,
): void {
  mkdirSync(cwd, { recursive: true, mode: 0o700 });
  seedTrial(ws, cwd);
  writeFiles(cwd, Object.fromEntries(files));
}

/** The files an arm writes over a workspace: its fixture's paths. */
function armPathsOf(arm: EvalArm): readonly string[] {
  const src =
    arm.project === undefined ? undefined : projectSource(arm.project);
  return src?.kind === "fixture" ? Object.keys(src.files) : [];
}

/**
 * Write the arm's settings (with the intercept hook) BESIDE the copy, in the
 * run dir, for `--settings`; `{cwd}` names the copy. Undefined without any.
 */
function writeSettingsBeside(
  world: EvalWorld,
  settings: unknown,
): string | undefined {
  if (settings === undefined) return undefined;
  const file = join(world.runDir, "settings.json");
  writeFileSync(
    file,
    JSON.stringify(settings, null, 2).replaceAll("{cwd}", world.projectDir),
  );
  return file;
}

/** Stub every `SKILL.md` body under `dir` in place (frontmatter kept). */
function stubSkillsIn(dir: string): void {
  const { surfaces, userSurfaceRoot } = defaultAdapter.layout;
  const skill = surfaces.skill;
  /* v8 ignore start -- the eval runtime is Claude Code, whose layout has a skill surface; the type does not say so */
  if (skill === undefined) return; // a harness with no skills has none to stub
  /* v8 ignore stop */
  [
    join(dir, skill),
    ...(userSurfaceRoot === undefined
      ? []
      : [join(dir, userSurfaceRoot, skill)]),
  ]
    .filter((d) => existsSync(d))
    .forEach((skills) => {
      readdirSync(skills, { withFileTypes: true })
        .filter((e) => isSkillDirEntry(skills, e))
        .forEach((e) => {
          const file = join(skills, e.name, "SKILL.md");
          writeFileSync(file, stubSkillBody(readFileSync(file, "utf-8")));
        });
    });
}

/**
 * A trial's world, laid once already: `first` is its view. `beforeAttempt`
 * runs before every attempt; the first one finds the world just laid and does
 * nothing (no double seed). Before a retried attempt, when `relay` is given,
 * the discarded attempt's tree and base are removed and the world is laid
 * again, so the next attempt starts from the seed and its base is fresh.
 * Without `relay` a retry reuses the tree, as a trace-scored trial always has.
 */
function layPerAttempt<V>(
  first: V,
  relay: (() => V) | undefined,
): { readonly view: () => V; readonly beforeAttempt: () => void } {
  // eslint-disable-next-line functional/no-let -- the retry's one state cell (the next attempt and the base it is scored against); replaced whole, never edited
  let laid = { attempt: 0, view: first };
  return {
    view: () => laid.view,
    beforeAttempt: () => {
      const attempt = laid.attempt + 1;
      laid = {
        attempt,
        view: attempt === 1 || relay === undefined ? laid.view : relay(),
      };
    },
  };
}

/** How a workspace trial is laid again; undefined without a workspace. */
function relayOf(
  ws: PreparedWorkspace | undefined,
  at: { readonly cwd: string; readonly gitDir: string | undefined },
  arm: {
    readonly arm: EvalArm;
    readonly view: { readonly name: string; readonly paths: readonly string[] };
  },
): (() => TrialWorkspaceView | undefined) | undefined {
  const { gitDir, cwd } = at;
  if (ws === undefined || gitDir === undefined) return undefined;
  const src =
    arm.arm.project === undefined ? undefined : projectSource(arm.arm.project);
  const files = src?.kind === "fixture" ? Object.entries(src.files) : [];
  return () => {
    emptyDirs([cwd, gitDir]);
    layWorkspace(ws, files, cwd);
    return viewOf(ws, at, arm.view);
  };
}

/** Empty each dir in place (its path stays: the agent's args and `settings.json` name it). */
function emptyDirs(dirs: readonly string[]): void {
  dirs.forEach((dir) => {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { mode: 0o700 });
  });
}

/** Record a workspace trial's base; undefined without a workspace. */
function viewOf(
  ws: PreparedWorkspace | undefined,
  at: { readonly gitDir: string | undefined; readonly cwd: string },
  arm: { readonly name: string; readonly paths: readonly string[] },
): TrialWorkspaceView | undefined {
  const { gitDir, cwd } = at;
  return ws === undefined || gitDir === undefined
    ? undefined
    : recordView(ws, { gitDir, cwd }, arm);
}

/** The stub calls nobody answered in one trial. */
function unansweredCalls(
  ctx: RunContext,
  stubCalls: readonly StubCall[] | undefined,
  stubs: readonly ToolStub[],
): readonly StubCall[] {
  return [
    ...(stubCalls ?? []),
    // A stub that could not write its log still printed its neutral line
    // into the agent's tool results: count those too, or a confined shell
    // would leave the report clean.
    ...unloggedMisses(
      ctx.toolCalls.map((c) => c.resultText),
      stubCalls ?? [],
      stubs.map((s) => s.name),
    ),
  ].filter((c) => isUnanswered(c.outcome));
}

/** A runner that retries rate-limited attempts, running `beforeAttempt` before each one. */
type RetryingRunner = (
  beforeAttempt?: () => void,
  mounts?: readonly Mount[],
) => AgentRunner;

/**
 * Call `runner`, retrying with exponential backoff while it looks rate-limited.
 * `beforeAttempt` runs before every attempt, the first included: it resets the
 * state a discarded attempt would otherwise leave to the next. The run's
 * `signal` interrupts the backoff too, so a cancelled trial does not start the
 * agent again once its wait ends (#527).
 */
function runWithRetry(
  runArgs: AgentRunArgs,
  runner: AgentRunner,
  retries: number,
  baseMs: number,
  beforeAttempt?: () => void,
): Promise<RunOut> {
  const attempt = (): Promise<RunOut> => {
    beforeAttempt?.();
    return runner(runArgs);
  };
  return runEffect(
    ({ Effect, Schedule }) =>
      Effect.repeat(
        Effect.tryPromise({ try: attempt, catch: (error) => error }),
        {
          schedule: Schedule.exponential(baseMs),
          times: retries,
          while: isRateLimited,
        },
      ),
    runArgs.signal,
  );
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

/** One unit of work: a single trial of a single arm on one plan. */
interface Unit {
  readonly armName: string;
  readonly arm: EvalArm;
  readonly trialIndex: number;
  readonly plan: TrialPlan;
}

/**
 * Flatten plans × arms × trials into a single work list (so concurrency
 * spans all three). One plan for a `checks`/`measure` spec, one per case.
 */
function buildUnits(
  plans: readonly TrialPlan[],
  arms: Readonly<Record<string, EvalArm>>,
  trials: number,
): readonly Unit[] {
  return plans.flatMap((plan) =>
    Object.entries(arms).flatMap(([armName, arm]) =>
      Array.from({ length: trials }, (_, trialIndex) => ({
        armName,
        arm,
        trialIndex,
        plan,
      })),
    ),
  );
}

type DoneResult = {
  readonly armName: string;
  readonly skipped: false;
  /** The trial's index within its arm (and case). */
  readonly trialIndex: number;
  readonly score: TrialScore;
  /** The case the trial measured; absent for a `checks`/`measure` spec. */
  readonly caseId?: string;
  readonly usage: RunUsage;
  readonly unanswered: readonly StubCall[];
  /** The trial's context evidence; absent on results built elsewhere. */
  readonly context?: ContextEvidence;
  /** The model the trial asked for and the model that served it; absent when lost. */
  readonly served?: ServedRun;
};
/** A trial a stop left unrun: its arm, and its case when it has one. */
type SkippedResult = {
  readonly armName: string;
  readonly skipped: true;
  readonly caseId?: string;
};
type UnitResult = DoneResult | SkippedResult;

/** Group completed (non-skipped) unit results by arm and aggregate each. */
function aggregateArms(
  armNames: readonly string[],
  results: readonly UnitResult[],
): { arms: Record<string, ArmReport>; totalCostUsd: number } {
  const arms: Record<string, ArmReport> = {};
  let totalCostUsd = 0;
  for (const armName of armNames) {
    const done = results.filter(
      (r): r is DoneResult => !r.skipped && r.armName === armName,
    );
    // A trial whose instruction files never reached the model is not a sample
    // of this arm: it ran and it cost, but it is not scored (testbud#416); nor
    // is a case trial whose tree could not be scored as the agent left it.
    const rows = scoredOf(done).flatMap((d) =>
      d.score.kind === "row" ? [d.score.row] : [],
    );
    const context = done.flatMap((d) =>
      d.context === undefined ? [] : [d.context],
    );
    const usage = aggregateUsage(done.map((d) => d.usage));
    totalCostUsd += usage.totalCostUsd;
    arms[armName] = {
      runs: rows.length,
      metrics: aggregate(rows),
      stats: aggregateStats(rows),
      usage,
      unansweredStubCalls: done.flatMap((d) => d.unanswered),
      ...(context.length === 0 ? {} : { context }),
      ...lostField(scoredOf(done)),
      ...notRunField(results, armName),
    };
  }
  return { arms, totalCostUsd };
}

/** The trials a stop left unrun. */
const skippedOf = (results: readonly UnitResult[]): readonly SkippedResult[] =>
  results.filter((r): r is SkippedResult => r.skipped);

/** An arm's `notRun` field: its trials a stop left unrun, absent when none. */
function notRunField(
  results: readonly UnitResult[],
  armName: string,
): Pick<ArmReport, "notRun"> {
  const notRun = skippedOf(results).filter((r) => r.armName === armName).length;
  return notRun === 0 ? {} : { notRun };
}

/** An arm's `lost` field: every trial whose scoring could not tell, absent when none. */
function lostField(done: readonly DoneResult[]): Pick<ArmReport, "lost"> {
  const lost = done.flatMap((d) =>
    d.score.kind === "lost" ? [{ trial: d.trialIndex, why: d.score.why }] : [],
  );
  return lost.length === 0 ? {} : { lost };
}

/** The trials that are samples: their instruction files reached the model. */
const scoredOf = (done: readonly DoneResult[]): readonly DoneResult[] =>
  done.filter((d) => d.context?.kind !== "missing");

/**
 * The eval orchestration — every arm × trial via `runner`, run through the cache
 * and a rate-limit retry, with at most `concurrency` in flight and an optional
 * `maxCostUsd` budget cap; metric + usage computed per run and aggregated per
 * arm. Exported with an injectable `runner` so the loop, `measure` context,
 * caching, pooling, and aggregation are unit-testable without spawning a model
 * (pass a fake returning canned stream-json). `runEval` is this with the real
 * agent runner.
 */
/**
 * Resolve each arm's model-affecting inputs into a canonical object for the lock
 * hash — WITHOUT running the model. Each arm's world is named by its digests
 * (the project copy and each extension, by tree id, so the hash is the same
 * on any machine). The trial count is excluded (a sample-size knob, not a behavior input); `measure` is
 * excluded by design (the script re-asserts against the replayed report);
 * `checks` are folded in (see the comment at the end).
 */
function evalArmsInputs(
  spec: ParsedEvalSpec,
  {
    cfg,
    subjects,
  }: {
    readonly cfg: RunConfig;
    readonly subjects: Readonly<Record<string, unknown>>;
  },
  scoring: ScoringLock,
): unknown {
  const arms: Record<string, unknown> = {};
  for (const [name, arm] of Object.entries(spec.arms)) {
    arms[name] = {
      model: arm.model ?? cfg.model,
      // The per-ARM half of the overlap documented at `inputsHash` — the
      // chokepoint sees only the eval-level effort, so an arm that overrides it
      // would otherwise hash identically to its sibling.
      effort: arm.effort ?? cfg.effort,
      tools: [...cfg.tools].sort(),
      subject: subjects[name],
      settings: arm.settings,
      interceptTools: arm.interceptTools
        ? serializeIntercepts(arm.interceptTools)
        : undefined,
    };
  }
  // Tool stubs are a model-facing input: a changed answer changes what the agent
  // sees. Folded in ENCODED (`encodeStub`), never as the raw rules —
  // `JSON.stringify(/^repos/)` is `{}`, so two specs differing only in a RegExp
  // token would hash the same and `--check` would pass a stale lock. Sorted by
  // name for a key that ignores declaration order.
  const stubs = [...spec.stubs]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(encodeStub);
  // Where the trials run (ephemeral + its seed, or inherit) moves behaviour, so
  // it is an input. The seed's CONTENTS are hashed — the author's input — never
  // the per-trial HOME path, which differs every run.
  // A container run is a different setup: its kind, options and image are
  // inputs. Absent for a host run, so a host lock's hash is unchanged.
  const execution = executionLockView(spec.execution);
  return {
    ...scoring.inputs,
    arms,
    stubs,
    env: runEnvKeyView(spec.env),
    ...(execution === undefined ? {} : { execution }),
    // Each run's `--max-budget-usd` is derived from it, and a cap can end a turn
    // early, so a lock recorded under another ceiling measured another setup.
    maxCostUsd: spec.maxCostUsd,
    // A `measure(ctx)` function cannot be hashed, so editing it replays the
    // lock by design. Checks serialize, and the replayed report IS their
    // scores — a changed check must make the lock stale, not replay old ones.
    // Absent for `measure`, so the hash of a `measure` eval is unchanged.
    ...(spec.checks === undefined ? {} : { checks: spec.checks }),
    // The world by tree id (source commit + patch) and how its deps are made.
    // Absent without a workspace, so the hash of a fixture eval is unchanged.
    ...(spec.workspace === undefined
      ? {}
      : { workspace: spec.workspace.lockView }),
  };
}

/** What a spec's scoring adds to its lock: the task, or the cases. */
interface ScoringLock {
  readonly inputs: object;
  readonly why: string | undefined;
}

/**
 * A `checks`/`measure` spec is keyed by its task. A case spec is keyed by
 * each case's entry and lockfiles, the engine and the Node major, read from
 * git, never by qualifying a case (`./eval-cases-lock.ts`).
 */
function scoringLockOf(spec: ParsedEvalSpec, lock: ResolvedLock): ScoringLock {
  if (spec.kind === "trial")
    return { inputs: { task: spec.task }, why: undefined };
  const cases: CasesLock = casesLock(
    hostFor(spec.host, "experimental_regressionCases"),
    spec.cases,
    lock.mode,
  );
  return { inputs: { regressionCases: cases.inputs }, why: cases.why };
}

// ---------------------------------------------------------------------------
// The spec boundary — refuse a field the spec does not declare.
//
// A spec usually arrives from a plain-JS `*.eval.mjs` file, where nothing
// type-checks the object literal, so a key that is misspelled (`skillDir`) or
// belongs to a sibling runner (`prompts` on measure) used to be dropped without a
// word — and the run then reported a confident number about a setup the author
// never asked for (issue #307). The precedent is `driverMisplaced` in
// eval-entry.ts: a field that would silently do nothing is REFUSED, not ignored.
//
// Each key table is `satisfies Record<keyof Spec, true>`, so the compiler fails
// when a spec gains or loses a field the table does not: the list cannot drift.
// ---------------------------------------------------------------------------

const EVAL_ARM_KEYS = {
  project: true,
  extensions: true,
  settings: true,
  interceptTools: true,
  model: true,
  effort: true,
} satisfies Record<keyof EvalArm, true>;

const EVAL_SPEC_KEYS = {
  name: true,
  arms: true,
  baseline: true,
  stubSkillBodies: true,
  task: true,
  measure: true,
  checks: true,
  experimental_regressionCases: true,
  project: true,
  extensions: true,
  settings: true,
  interceptTools: true,
  trials: true,
  model: true,
  effort: true,
  allowedTools: true,
  timeoutMs: true,
  spacingSec: true,
  cache: true,
  cacheDir: true,
  concurrency: true,
  maxCostUsd: true,
  rateLimitRetries: true,
  retryBackoffMs: true,
  env: true,
  sandbox: true,
  unconfinedSh: true,
  stubs: true,
  lock: true,
  experimental_contextCheck: true,
  experimental_workspace: true,
} satisfies Record<keyof EvalSpec, true>;

/** Where the job of a field an author may reach for is done instead. */
const EVAL_SPEC_POINTERS = {
  execution:
    'where an attempt runs is `env`; env: { kind: "docker" } runs each attempt in its own container.',
};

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

/**
 * An {@link EvalSpec} after the boundary: one shape whatever the caller wrote —
 * the arms concrete (the one {@link DEFAULT_ARM} built when `arms` was omitted),
 * the scoring one `measure` (`checks` turned into one), stubs and env parsed.
 */
type ParsedEvalSpec = Omit<
  EvalSpec,
  | "arms"
  | "checks"
  | "measure"
  | "task"
  | "experimental_regressionCases"
  | "stubs"
  | "env"
  | (typeof SINGLE_ARM_KEYS)[number]
> &
  EvalShape & {
    /** Each arm's install namespace: its one plugin extension's name. */
    readonly namespaces: Readonly<Record<string, string | undefined>>;
    /** The adapter, driver and host each trial's world is built with. */
    readonly world: WorldTools;
    readonly stubs: readonly ToolStub[];
    /** The spec's `env` in its current spelling (`parseRunEnv`). */
    readonly env: NormalizedRunEnv;
    /** The `env` kind the spec wrote; a report echoes a deprecated one. */
    readonly envWritten: RunEnv["kind"];
    /** Where each attempt runs, its harness support and adapter already checked. */
    readonly execution: ExecutionPlan;
    /** The checked workspace, when the spec sets one. */
    readonly workspace?: PreparedWorkspace;
    /** The machine ports, when a root wired them; a case spec needs them. */
    readonly host?: EvalHost;
    /** Is the agent binary there? Asked only by a case spec, before it qualifies. */
    readonly probeAgent: () => AgentProbe;
    /** The spec's own fields as the caller wrote them: what the lock's `specHash` reads. */
    readonly given: unknown;
    /** The process the run is in, as the root read it. */
    readonly proc: EvalProcess;
    /** Where the run's notices go, as each arises. */
    readonly notify: Notify;
  };

/** What a root wires into one `runEval`: the machine ports, when it has them, and its {@link EvalContext}. */
export interface EvalWiring extends EvalContext {
  /** The machine side of `experimental_workspace` and the cases; the `testbud/eval` entry wires it. */
  readonly host?: EvalHost;
}

/**
 * `runEval` with its author-facing output, over any runner — so the real one and
 * a test's fake share one path. Besides the run it prints, to stderr, what the
 * caller must not miss: a skill arm that never activates, a stub call no rule
 * answered (the same text `testbud eval` fails with — a script that calls
 * `runEval` itself, as the `experimental_startServices` examples do, gets the report back and
 * nothing else, so the library is not silent about it either), and what the
 * run spent.
 */
export async function runEvalReporting<M extends Metrics>(
  spec: EvalSpec<M>,
  runner: AgentRunner,
  wiring: EvalWiring,
): Promise<EvalReport> {
  const report = await runEvalSpec(spec, runner, wiring);
  reportNotices(report, parseToolStubs(spec.stubs, "runEval")).forEach(
    wiring.notify,
  );
  // Surface what the run spent — tokens + API-equivalent $, and a LOUD warning if
  // it was billed to a metered API key instead of the subscription. See eval-cost.ts.
  emitCostSummary(costFromEvalReport(report), {
    billing: wiring.proc.billing,
    out: (text) => {
      wiring.notify(logLine(text));
    },
  });
  return report;
}

/** `runEval` over any runner, its notices handed to `wiring.notify` as they arise. */
export async function runEvalSpec<M extends Metrics>(
  given: EvalSpec<M>,
  runner: AgentRunner,
  wiring: EvalWiring,
): Promise<EvalReport> {
  const { host, notify, proc } = wiring;
  // First: the spec's own fields only, so an `env`, `sandbox` or
  // `unconfinedSh` a prototype carries is never read as the spec's choice.
  const input = ownFields(given);
  // A REMOVED field gets its rewrite, not "unknown field … did you mean".
  if (Object.hasOwn(input, "ephemeralEnv"))
    throw new Error(
      "runEval: `ephemeralEnv` was replaced by `env`, which is required:\n" +
        '    ephemeralEnv: true            → env: { kind: "local", inherit: "none" }\n' +
        '    ephemeralEnv: false / absent  → env: { kind: "local", inherit: "all", reason: "…" }  (your real HOME; the reason is printed with the report)',
    );
  // A retired key names its replacement, before "unknown field".
  refuseRetiredKeys(input, "EvalSpec");
  // Refuse a stray field BEFORE spending a token: an eval file is plain JS, so a
  // typo'd or misplaced key would otherwise vanish and the run would report a
  // confident number about the wrong setup (issue #307).
  assertKnownKeys(input, EVAL_SPEC_KEYS, {
    caller: "runEval",
    type: "EvalSpec",
    pointers: EVAL_SPEC_POINTERS,
  });
  // The two exactly-one choices — `arms` or none, `checks` or `measure` — are
  // read HERE, before a token is spent: the type forbids "both" and "neither",
  // and a plain-JS eval file is refused the same way (eval-spec-shape.ts).
  const shape = shapeEvalSpec(input);
  for (const [name, arm] of Object.entries(shape.arms)) {
    refuseRetiredKeys(arm, `arm "${name}"`);
    assertKnownKeys(arm, EVAL_ARM_KEYS, {
      caller: "runEval",
      type: "EvalArm",
      arm: name,
    });
    refuseArmWorld(name, arm);
  }
  // Tell the CLI runner this script exercised the harness, so a file that runs
  // NOTHING can be told apart from one that ran and passed. See check-count.ts.
  recordCheck();
  // `stubs` and `env` are parsed HERE, once: the old argv-blind stub shape, a
  // stateful RegExp, a missing `env`, a seed path outside HOME — each refused
  // with its rewrite before a token is spent. The runner trusts the result.
  const stubs = parseToolStubs(input.stubs, "runEval");
  const { env, written, deprecation } = parseRunEnv(
    input.env,
    "runEval",
    keptHomePaths(EVAL_RUNTIME.runEnv?.keepHomeFiles ?? []),
  );
  const sandbox = parseEvalSandbox(input.sandbox, "runEval");
  const unconfinedSh = parseHostSh(input.unconfinedSh);
  if (deprecation !== undefined) notify(lockWarning(deprecation));
  // Where each attempt runs (`env: { kind: "docker" }` in a container),
  // refused here when the harness declares no image or no container adapter
  // was wired. Docker itself is asked before trial 1.
  const execution = planExecution(env, EVAL_RUNTIME, { host, sandbox });
  const world = await worldTools();
  // Checked and copied ONCE, before a token is spent; refused with a
  // WorkspaceRefusalError naming what to change.
  const workspace = workspaceOf(input, shape.arms, host);
  const spec: ParsedEvalSpec = {
    ...input,
    // Cleared first: the caller's `checks` LIST must not survive the spread.
    checks: undefined,
    ...shape,
    namespaces: mapValues(shape.arms, armNamespace),
    world,
    stubs,
    env,
    // Always an own field, so a read of it never falls through to a prototype.
    unconfinedSh,
    envWritten: written,
    execution,
    probeAgent: probeOf(runner),
    given: input,
    host,
    proc,
    notify,
    ...(workspace === undefined ? {} : { workspace }),
  };
  try {
    return await runResolvedEval(spec, runner);
  } finally {
    if (workspace !== undefined) disposeWorkspace(workspace);
  }
}

const HOST_SH_SCHEMA = z.preprocess(
  ownFields,
  z.strictObject({ reason: z.string().trim().min(1) }),
);

/**
 * `unconfinedSh`, parsed from its own fields: `{ reason }` with a reason that
 * is not blank, or undefined when the spec sets none.
 */
function parseHostSh(raw: unknown): { readonly reason: string } | undefined {
  if (raw === undefined) return undefined;
  const parsed = HOST_SH_SCHEMA.safeParse(raw);
  if (parsed.success) return parsed.data;
  throw new TypeError(
    `runEval: unconfinedSh must be { reason: "<why>" } with a reason that is not blank. Got ${JSON.stringify(raw)}.`,
  );
}

/** The keys an older eval spec or arm used, each with its replacement. */
const RETIRED_EVAL_KEYS: ReadonlyMap<string, string> = new Map([
  ...[...RETIRED_SPEC_KEYS].filter(([k]) =>
    ["plugin", "pluginDir", "skillsDir", "files"].includes(k),
  ),
  [
    "fixture",
    "use `project: { files }` on each arm (or beside the one arm's fields)",
  ],
]);

/** Refuse a retired key on `raw`, naming the line that replaces it. */
function refuseRetiredKeys(raw: object, where: string): void {
  const lines = Object.keys(raw).flatMap((key) => {
    const line = RETIRED_EVAL_KEYS.get(key);
    return line === undefined ? [] : [`  ${key} is gone: ${line}`];
  });
  if (lines.length > 0)
    throw new Error(
      `runEval: ${where} uses a retired key:\n${lines.join("\n")}`,
    );
}

/**
 * Refuse an arm whose `project` is not `{ dir }` or `{ files }`, or
 * whose extension is a kind the adapter cannot load — the same refusals
 * `runHarnessTest` gives at its boundary.
 */
function refuseArmWorld(name: string, arm: EvalArm): void {
  const project = projectSchema.optional().safeParse(arm.project);
  if (!project.success)
    throw new Error(
      `runEval: arm "${name}": project ${projectRefusal(project.error.issues)}`,
    );
  const kinds = harnessTestCaps().extensionKinds;
  const wrong = (arm.extensions ?? []).filter(
    (e) => !("kind" in e) || !kinds.includes(e.kind),
  );
  if (wrong.length > 0)
    throw new Error(
      `runEval: arm "${name}": ${EVAL_RUNTIME.name} loads only ${kinds.join(", ")} extensions in an eval run`,
    );
  refuseUndeliverableSettings(name, arm, EVAL_RUNTIME);
}

/** The capability record an arm's extensions are checked against. */
function harnessTestCaps(): { readonly extensionKinds: readonly string[] } {
  return defaultAdapter.harnessTest ?? { extensionKinds: [] };
}

/**
 * The tools each trial's world is built with: the adapter the runtime belongs
 * to, its harness-test driver (for the world preflight and `prepareWorld`)
 * and the machine host.
 */
async function worldTools(): Promise<WorldTools> {
  return {
    adapter: defaultHarnessTestAdapter,
    driver: await defaultHarnessTestAdapter.harnessTestDriver(),
    host: worldHost,
    runner: "runEval",
  };
}

/**
 * The namespace an arm's skills install under: the declared name of its one
 * plugin extension. None with no extension, or with several (a report names
 * one namespace per arm).
 */
function armNamespace(arm: EvalArm): string | undefined {
  const exts = extensionsOf(arm);
  const only = exts.length === 1 ? exts[0] : undefined;
  return only === undefined
    ? undefined
    : (pluginName(only.dir) ?? LOOSE_SKILLS_NAMESPACE);
}

function readyMachine(spec: ParsedEvalSpec, runner: AgentRunner): ReadyMachine {
  return machineFor(runner, {
    host: spec.host,
    proc: spec.proc,
    budgetMs: runBudgetMs(spec),
    probeMounts: () => probeMounts(spec),
  });
}

/**
 * How long the whole run may take, at most: each wave of `concurrency` trials
 * runs to its timeout, plus the spacing between them. A login file must
 * outlive it.
 */
export function runBudgetMs(
  spec: Pick<
    ParsedEvalSpec,
    "arms" | "trials" | "concurrency" | "timeoutMs" | "spacingSec"
  >,
): number {
  const trials = Object.keys(spec.arms).length * (spec.trials ?? 5);
  const waves = Math.ceil(trials / Math.max(1, spec.concurrency ?? 1));
  const perTrial = (spec.timeoutMs ?? 240000) + (spec.spacingSec ?? 4) * 1000;
  return waves * perTrial;
}

/** Throwaway directories of the kinds trial 1 mounts, and their removal. */
function probeMounts(spec: ParsedEvalSpec): {
  readonly mounts: readonly Mount[];
  readonly dispose: () => void;
} {
  // The trial dirs (run dir, stubs, base) all come from one temp root, so
  // one stands for them, and one under it for an extension snapshot; the
  // request channel lives under the OS temp dir.
  const runDir = makeTmpDir("eval");
  const channel =
    spec.experimental_contextCheck === false
      ? undefined
      : EVAL_RUNTIME.requestCapture?.open();
  const captureDirs = channel?.dir === undefined ? [] : [channel.dir];
  const extensionDirs = probeExtensionDirs(spec, runDir);
  const mounts = uniqueBy(
    attemptMounts({ runDir, extensionDirs, captureDirs }),
    (m) => m.path,
  );
  return {
    mounts,
    dispose: () => {
      channel?.close();
      removeTrees([runDir]);
    },
  };
}

/**
 * The read-only extension mount trial 1 makes, made under `runDir`: one dir
 * when some arm loads an extension, none otherwise (the attempt then mounts
 * only its run dir, so the probe must not ask for more).
 */
function probeExtensionDirs(
  spec: ParsedEvalSpec,
  runDir: string,
): readonly string[] {
  if (!Object.values(spec.arms).some((arm) => extensionsOf(arm).length > 0))
    return [];
  const dir = join(runDir, "ext");
  mkdirSync(dir);
  return [dir];
}

/** How a run learns whether its agent binary exists; an injected runner is not probed. */
const probeOf = (runner: AgentRunner): (() => AgentProbe) =>
  AGENT_PROBES.get(runner) ?? (() => ({ kind: "not-probed" }));

/** The spec's workspace, parsed and prepared, or undefined when it sets none. */
function workspaceOf(
  input: EvalSpec,
  arms: Readonly<Record<string, EvalArm>>,
  host: EvalHost | undefined,
): PreparedWorkspace | undefined {
  const ws = parseRepoWorkspace(input.experimental_workspace, "runEval");
  if (ws === undefined) return undefined;
  return prepareWorkspace(ws, {
    host: hostFor(host, "experimental_workspace"),
    hasRepoProject: Object.values(arms).some(isRepoArm),
    cache: input.cache ?? "off",
    concurrency: input.concurrency ?? 1,
    driven: EVAL_RUNTIME.name,
  });
}

/** Whether an arm's project is a `{ dir }` copy (not `{ files }`). */
const isRepoArm = (arm: EvalArm): boolean =>
  arm.project !== undefined && projectSource(arm.project).kind === "repo";

/** Each arm's report with the namespace its skills installed under, when any. */
function withNamespaces(
  arms: Readonly<Record<string, ArmReport>>,
  namespaces: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, ArmReport>> {
  return Object.fromEntries(
    Object.entries(arms).map(([name, arm]) => {
      const namespace = namespaces[name];
      return [name, namespace === undefined ? arm : { ...arm, namespace }];
    }),
  );
}

/** `f` over each value of a record, keys kept. */
function mapValues<V, R>(
  rec: Readonly<Record<string, V>>,
  f: (v: V) => R,
): Readonly<Record<string, R>> {
  return Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, f(v)]));
}

/** {@link runEvalSpec} after its arms' install sources are concrete plugin dirs. */
async function runResolvedEval(
  spec: ParsedEvalSpec,
  runner: AgentRunner,
): Promise<EvalReport> {
  const trials = spec.trials ?? 5;
  const spacing = (spec.spacingSec ?? 4) * 1000;
  const concurrency = spec.concurrency ?? 1;
  const retries = spec.rateLimitRetries ?? 3;
  const backoffMs = spec.retryBackoffMs ?? 1000;
  const cfg: RunConfig = {
    model: spec.model ?? "haiku",
    effort: spec.effort,
    tools: spec.allowedTools ?? ["Read", "Edit", "Write", "Bash"],
    timeoutMs: spec.timeoutMs ?? 240000,
    cache: spec.cache ?? "off",
    cacheDir:
      spec.cacheDir ?? resolve(spec.proc.cwd, TESTBUD_DIR, EVAL_CACHE_DIR),
  };
  if (cfg.cache !== "off" && !isDatedModel(cfg.model)) {
    spec.notify(floatingModelNotice(cfg.model));
  }
  // One attempt's runner: the injected one on the host, a fresh container per
  // attempt otherwise — either way called after `beforeAttempt`.
  const retryingOn =
    (ex: TrialExecution): RetryingRunner =>
    (beforeAttempt, mounts) =>
    (a) =>
      runWithRetry(
        a,
        attemptRunner(ex, runner, mounts),
        retries,
        backoffMs,
        beforeAttempt,
      );

  // What counts against `maxCostUsd`: a reported cost, or — for a run that
  // reported none, killed by the timeout — the cap it was given (testbud#416).
  let charged = 0;
  // Why no NEW trial starts: the budget cap, or a stub call nobody scripted —
  // the report will be refused, so later trials would only spend. In-flight
  // trials finish either way.
  // TODO(#478): with `concurrency` > 1 every in-flight trial gets the same remaining
  // budget as its cap, so together they can pass the ceiling by up to
  // `concurrency` caps. Reserving each cap at start would hold the line but
  // serialize the pool behind the first trial; needs its own design.
  // ...and the arms a trial lost to a fact of their world (a hook that never
  // launched): their later trials would be lost the same way, so they do not
  // start. The lost trial already refuses the report: the eval is incomplete.
  // ...and every trial, once one was lost to a cause every trial shares (a
  // refused login, a rate limit past its retries): `lost`.
  let stopped: {
    readonly pool?: "budget" | "unanswered" | "lost";
    readonly arms: ReadonlySet<string>;
  } = { arms: new Set() };
  // The model that served this eval's first run under each requested model:
  // a later run answered by another is lost and stops the eval.
  const served = servedWatch();
  const worker = async (
    unit: Unit,
    signal: Readonly<AbortSignal>,
    ex: TrialExecution,
  ): Promise<UnitResult> => {
    if (stopped.pool !== undefined || stopped.arms.has(unit.armName))
      return {
        armName: unit.armName,
        skipped: true,
        ...(unit.plan.caseId === undefined ? {} : { caseId: unit.plan.caseId }),
      };
    // The run's own cap: the budget not yet charged. Past it the CLI ends the
    // turn and reports its cost; a run killed first is charged the cap.
    const cap =
      spec.maxCostUsd === undefined ? undefined : spec.maxCostUsd - charged;
    const {
      score,
      usage,
      unanswered,
      context,
      stops,
      served: by,
    } = await executeTrial(
      spec,
      unit.arm,
      {
        index: unit.trialIndex,
        armName: unit.armName,
        plan: unit.plan,
        signal,
        ...(cap === undefined ? {} : { maxBudgetUsd: cap }),
      },
      { retrying: retryingOn(ex), execution: ex, served },
      cfg,
    );
    charged +=
      usage.costUsd.state === "reported" ? usage.costUsd.value : (cap ?? 0);
    if (stops === "case")
      stopped = { ...stopped, arms: new Set([...stopped.arms, unit.armName]) };
    if (stops === "eval")
      stopped = { ...stopped, pool: stopped.pool ?? "lost" };
    if (spec.maxCostUsd !== undefined && charged >= spec.maxCostUsd)
      stopped = { ...stopped, pool: "budget" };
    else if (unanswered.length > 0)
      stopped = { ...stopped, pool: stopped.pool ?? "unanswered" };
    if (spacing > 0) await sleep(spacing);
    return {
      armName: unit.armName,
      skipped: false,
      trialIndex: unit.trialIndex,
      score,
      caseId: unit.plan.caseId,
      usage,
      unanswered,
      context,
      ...(by === undefined ? {} : { served: by }),
    };
  };

  const lock = resolveLock(spec.lock, spec.proc);
  // A case spec's lock holds the engine's fingerprint; without one, `check`
  // throws here (never replays) and `update` runs but writes no lock.
  const scoring = scoringLockOf(spec, lock);
  // Every arm's world is built once, in a throwaway run dir, before any
  // trial: a refused world (an extension that is not a work tree, a hook
  // file the copy lacks) stops the eval before a token is spent, and its
  // digests are what the lock holds.
  const subjects = mapValues(spec.arms, (arm) => armSubject(spec, arm));
  // The lock inputs only when the lock is active. `check` replays the
  // committed report below without ever entering the run pool — so no model
  // is driven in CI, and no case is qualified: its key is read from git.
  const inputs =
    lock.mode === "off"
      ? undefined
      : evalArmsInputs(spec, { cfg, subjects }, scoring);
  const report = await withEvalLock(
    {
      name: spec.name,
      inputs,
      spec: { field: EVAL_SPEC_LOCK, value: spec.given, io: DISK_SPEC_IO },
      model: cfg.model,
      effort: cfg.effort,
      lock,
      refuse: (report: EvalReport) =>
        unansweredInReport(report, spec.stubs) ??
        contextInReport(report) ??
        unscoredInReport(report) ??
        lostInReport(report) ??
        notRunInReport(report) ??
        scoring.why,
      served: servedIn,
      notify: spec.notify,
    },
    async (): Promise<EvalReport> => {
      // Before anything is qualified or spent: a container run's machine
      // (version, auth, Docker, mounts, image), refused with its cure.
      const ex = await readyOrDeferred(spec.execution, runner, () =>
        readyMachine(spec, runner),
      );
      const cases = await casesOf(spec, concurrency);
      try {
        const units = buildUnits(plansOf(spec, cases), spec.arms, trials);
        const results = await runPool(units, concurrency, (unit, signal) =>
          worker(unit, signal, ex),
        );
        return evalReport(spec, {
          trials,
          charged,
          // A trial lost to a cause every trial shares stopped the rest:
          // the arms are short, and say so beside the lost trial's line.
          aborted: stopped.pool === "budget" || stopped.pool === "lost",
          cases,
          results,
          execution: ex,
        });
      } finally {
        disposeCases(cases);
      }
    },
  );
  // A replayed report carries `env` as the lock recorded it. The inputs hash
  // matched, so the spec's env is the same run; report it as the spec spells it now.
  return { ...report, env: runEnvReportView(spec.env, spec.envWritten) };
}

/** The qualified cases of a case spec; none for any other spec. */
async function casesOf(
  spec: ParsedEvalSpec,
  concurrency: number,
): Promise<readonly RunCase[]> {
  if (spec.kind !== "cases") return [];
  return prepareCases(spec.cases, {
    host: hostFor(spec.host, "experimental_regressionCases"),
    concurrency,
    driven: EVAL_RUNTIME.name,
    agent: spec.probeAgent(),
  });
}

/** One plan shared by every trial of a `checks`/`measure` spec, or one per case. */
function plansOf(
  spec: ParsedEvalSpec,
  cases: readonly RunCase[],
): readonly TrialPlan[] {
  if (spec.kind === "cases") return cases.map((c) => c.plan);
  const { measure } = spec;
  return [
    {
      task: spec.task,
      workspace: spec.workspace,
      score: (ctx) => Promise.resolve({ kind: "row", row: measure(ctx) }),
    },
  ];
}

/** The host a key needs, or the error that says how to run it with one. */
function hostFor(host: EvalHost | undefined, key: string): EvalHost {
  if (host !== undefined) return host;
  throw new Error(
    `runEval: ${key} needs the host that copies a repository — ` +
      "run the eval with `testbud eval <file>` or pass its description to `paid_runEval` " +
      "from testbud/eval (testbud#586)",
  );
}

/** What the pool left behind: the counts, the cases, every unit's result. */
interface FinishedRun {
  readonly trials: number;
  readonly charged: number;
  readonly aborted: boolean;
  readonly cases: readonly RunCase[];
  readonly results: readonly UnitResult[];
  /** Where the attempts ran: the report's `containment`. */
  readonly execution: TrialExecution;
}

/** The report's `sandbox`, absent for a container run. */
function sandboxField(ex: TrialExecution): Pick<EvalReport, "sandbox"> {
  const sandbox = sandboxReportOf(ex);
  return sandbox === undefined ? {} : { sandbox };
}

/** The finished run's report. */
function evalReport(spec: ParsedEvalSpec, run: FinishedRun): EvalReport {
  const armNames = Object.keys(spec.arms);
  const { arms, totalCostUsd } = aggregateArms(armNames, run.results);
  const done = run.results.filter((r): r is DoneResult => !r.skipped);
  return {
    name: spec.name ?? "eval",
    trials: run.trials,
    arms: withNamespaces(arms, spec.namespaces),
    totalCostUsd,
    chargedUsd: Math.max(run.charged, totalCostUsd),
    unknownCostRuns: done.filter((r) => r.usage.costUsd.state === "unreported")
      .length,
    aborted: run.aborted,
    env: runEnvReportView(spec.env, spec.envWritten),
    containment: containmentOf(run.execution),
    ...sandboxField(run.execution),
    ...(spec.checks === undefined ? {} : { checks: spec.checks }),
    ...casesReport(run.cases, armNames, {
      scored: scoredOf(done),
      notRun: skippedOf(run.results),
    }),
    experimental_served: tallyServed(servedRuns(scoredOf(done))),
  };
}

// --- trigger-rate: does a skill/behaviour actually FIRE across varied prompts ---

/**
 * Measure how reliably a skill/behaviour *triggers*. A skill's value is its
 * description firing on the right task — the #1 documented skill-authoring pain —
 * and that's a property of the real model, not the wiring (which the
 * deterministic tier already proves). Install the plugin natively (`pluginDir`),
 * give a set of varied `prompts`, and a `fired` predicate over the run's `Trace`
 * (reuse the bare predicates, e.g. `(t) => check.skill(t, "x:y")`).
 *
 * @deprecated Part of the older eval shape; use `triggerRate` from "testbud/eval" (`TriggerRateOptions`, `TriggerReport`).
 * Removed in the major that removes the older eval shape.
 * @public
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
  readonly fired: Check<Trace> | ((trace: Trace) => boolean);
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
   * state here so recall is honest instead of an artifact of the cold start. Mirrors
   * `EvalSpec.fixture`. See `research/plugin-behavioral-findings.md`.
   */
  readonly fixture?: Record<string, string>;
  /**
   * How many runs to execute in parallel across the whole prompts × trials grid.
   * Default 1 (serial, the politest to rate limits). Raise it to cut wall-clock on
   * a large prompt set or roster sweep — the `spacingSec` pause still applies per
   * run, so it stays best-effort polite. Mirrors `EvalSpec.concurrency`.
   */
  readonly concurrency?: number;
  /**
   * Where each run's agent runs. Default `{ kind: "local", inherit: "none" }`:
   * a throwaway HOME beside a throwaway working folder and a scrubbed
   * environment, in the sandbox, as a local `runEval`. `inherit: "all"` (with
   * its reason) runs on your real HOME without the sandbox. A lock input,
   * all but the `reason`.
   */
  readonly env?: Extract<RunEnv, { readonly kind: "local" }>;
  /**
   * The sandbox of those runs, as `EvalSpec.sandbox`: `"auto"` (the default)
   * runs in it and refuses where there is none, `"strict"` the same, and
   * `{ dangerouslyUnsandboxed: "<why>" }` or `{ external: "<what isolates
   * it>" }` runs them on this machine. Not a lock input.
   */
  readonly sandbox?: SandboxOption;
}

/**
 * The default (Claude Code) eval driver: real `claude` + stream-json parsing.
 *
 * This lives at the COMPOSITION ROOT (`src/eval.ts`) on purpose, not in
 * `src/adapters/claude-code/` — it is NOT a boundary leak. Claude Code is the
 * wired DEFAULT (`measureTriggerRate`/`runEval` fall back to it), so `eval.ts`
 * must reference it directly; wiring the default is precisely a composition
 * root's job. `paid_codexEvalDriver` lives in its adapter dir instead because Codex
 * is caller-INJECTED (never a default), so `eval.ts` never imports it. Relocating
 * this into the adapter would make `eval.ts → adapters/claude-code → eval.ts` a
 * circular import (the shared `EvalDriver`/`ModelOutputParser` types live here).
 * The asymmetry reflects default-vs-injected, not a hexagonal violation.
 *
 * @deprecated Only the older eval shape takes a driver. Run a cases/task/score/report
 * eval with `paid_runEval(def)` or `testbud eval`, which drive Claude Code.
 * Removed in the major that removes the older eval shape.
 * @public
 */
export const claudeEvalDriver: BuiltInEvalDriver = {
  runner: spawnAgent,
  parse: parseClaudeRunPlain,
  runError: claudeRunError,
  experimental_runLoss: claudeRunLoss,
  harness: "claude-code",
};

/** Claude Code namespaces a plugin's skill as `<plugin>:<skill>`; a loose skill keeps its bare name. */
function namespacedSkillId(
  skill: string,
  plugin: { readonly name: string | null },
): string {
  return plugin.name ? `${plugin.name}:${skill}` : skill;
}

/**
 * The Claude Code {@link HarnessLiveDriver} — the EXECUTING tiers' side of the
 * adapter, reached through `claudeCodeAdapter.liveDriver()`.
 *
 * It lives HERE, at the composition root, for exactly the reason
 * `claudeEvalDriver` above does: it is assembled from the wired default runner
 * and `whichSkillsFired`, and moving it into `src/adapters/claude-code/` would
 * make `eval.ts → adapters/claude-code → eval.ts` a cycle. The adapter reaches
 * it through a dynamic `import()`, so nothing pays for this graph until an
 * executing tier actually runs.
 */
export const claudeCodeLiveDriver: HarnessLiveDriver = {
  evalDriver: claudeEvalDriver,
  // Env-only, and never a spent token: deciding whether to OFFER a measurement
  // must not cost one. The three arms are what the consent prompt words
  // differently — a key bills per token, a session is $0 metered, and neither
  // present means the tier is skipped with `fix` printed.
  access: (env) =>
    isMeteredAccess(env)
      ? { kind: "metered" }
      : hasModelAccess(env)
        ? { kind: "subscription" }
        : { kind: "none", fix: CLAUDE_CODE_ACCESS_FIX },
  // A discrete `Skill` tool_use in the trace says WHICH skill was selected, so
  // the selection-collision matrix and the adversarial gate can run here.
  firing: { kind: "event" },
  // Claude Code namespaces a plugin's skill as `<plugin>:<skill>`; the manifest
  // name is handed in by the domain, which read it off the layout.
  skillId: namespacedSkillId,
  firedFor:
    (skill, plugin) =>
    (t): boolean =>
      whichSkillsFired(t).includes(namespacedSkillId(skill, plugin)),
  // The probe may rebuild the plugin to skills-only stubs: this is the harness
  // whose plugin shape testbud packages, so a stubbed rebuild is validated.
  installsStubs: true,
  evalDriverExport: { name: "paid_claudeEvalDriver", from: "testbud/eval" },
  // `claude` takes `--model`; haiku is the cheapest model that runs a task,
  // and a battery that measures selection sets its own (`defaultModel`).
  runDefaults: {
    model: { kind: "passed", model: "haiku" },
    tools: {
      kind: "passed",
      tools: ["Read", "Edit", "Write", "Bash", "Skill"],
    },
    settings: { kind: "passed" },
    timeoutMs: 240_000,
  },
  // `claude -p --output-format stream-json` ends with `total_cost_usd`.
  costUsd: { kind: "reported" },
};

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
 * A check that cannot tell answers `"unknown"`, and that trial is left out of
 * the rate like an errored one: never a miss, never a hit.
 */
function firedPredicate(
  fired: TriggerRateSpec["fired"],
): (trace: Trace) => boolean | "unknown" {
  if (typeof fired === "function") return fired;
  return (trace) => {
    const r = fired.eval(trace);
    return r.verdict === "unknown" ? "unknown" : r.verdict === "pass";
  };
}

/** The per-run knobs a trigger set shares (everything but the prompt list). */
interface TriggerRunConfig {
  readonly trials: number;
  readonly model: string;
  readonly effort?: string | number;
  readonly tools: readonly string[];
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
      tools: cfg.tools,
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
    emptyWorld(liveCheck(cfg.served, cfg.model)),
  );
  if (classified.kind === "lost")
    return stepOf(
      { fired: 0, errored: true, usage: billedUsage(run, cfg.reader.parse) },
      classified,
    );
  const { ctx, usage } = contextOf(cwd, classified.run, cfg.reader.parse);
  const fired = cfg.fired(ctx);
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

/**
 * Trigger-rate orchestration — every prompt × trial via `runner`, the `fired`
 * predicate evaluated per run and aggregated into an overall + per-prompt rate.
 * With `irrelevantPrompts`, also runs the precision side (firing there is a false
 * positive) and adds `falsePositiveRate` + `precision`. Exported with an
 * injectable `runner` so the loop is unit-testable without a model;
 * `measureTriggerRate` is this with the real agent runner.
 */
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

/** What a trigger-rate measurement runs with besides its runner. */
export interface TriggerWiring extends EvalContext {
  /** The driver's parser and its own reasons a run is lost. */
  readonly reader: LossReader;
  /** The harness the driver runs: a model-facing input of the lock. */
  readonly harness: string;
  /** The machine's sandbox port; the `testbud/eval` entry and the audit wire it. */
  readonly host: EvalHost | undefined;
}

/** `measureTriggerRate` over any runner, its notices handed to `wiring.notify` as they arise. */
export async function measureTriggerRateSpec(
  spec: TriggerRateSpec,
  runner: AgentRunner,
  wiring: TriggerWiring,
): Promise<TriggerRateReport> {
  const { reader, harness, host, notify, proc } = wiring;
  assertKnownKeys(spec, TRIGGER_RATE_SPEC_KEYS, {
    caller: "measureTriggerRate",
    type: "TriggerRateSpec",
  });
  // Where each run goes, parsed before a token is spent; readied below.
  const placing = probePlan(spec, "measureTriggerRate");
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

  const { pluginDir, packaged, competitors, namespace } =
    resolveTriggerPluginDir(spec);
  const cfg: TriggerRunConfig = {
    trials: spec.trials ?? 1,
    // Sonnet, not haiku: trigger-rate is a selection measurement and haiku
    // under-selects, producing false-negative recall (see TriggerRateSpec.model).
    model,
    effort: spec.effort,
    tools: spec.allowedTools ?? ["Read", "Edit", "Write", "Bash", "Skill"],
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
            tools: [...cfg.tools].sort(),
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
 * to the real `claude` CLI (`claudeEvalDriver`); pass `{ evalDriver }` to drive a
 * second harness — e.g. `measureTriggerRate(spec, { evalDriver: paid_codexEvalDriver })`
 * from `testbud/harness/codex` (the eval-tier analog of `runHarnessTest`'s `{ adapter }`).
 * Requires that harness's binary + auth.
 *
 * @public
 */
export async function measureTriggerRate(
  spec: TriggerRateSpec,
  opts: EvalContext & {
    readonly evalDriver?: EvalDriver;
    readonly host?: EvalHost;
  },
): Promise<TriggerRateReport> {
  const { notify, proc } = opts;
  const d = opts.evalDriver ?? claudeEvalDriver;
  const measured = await measureTriggerRateSpec(spec, d.runner, {
    reader: d,
    harness: d.harness ?? "claude-code",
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
