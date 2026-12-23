/**
 * Claude Code's live eval driver and the stream-json reads it is built from:
 * the run parser, the run-error rule, which skills fired, and the
 * {@link HarnessLiveDriver} the adapter's `liveDriver()` loads. Kept out of
 * `src/eval.ts` so the eval kit's executing tier never loads the audit's
 * trigger-rate measurement.
 */
import * as R from "remeda";

import type { HarnessLiveDriver } from "./core/live-driver.js";
import {
  hasModelAccess,
  isMeteredAccess,
  CLAUDE_CODE_ACCESS_FIX,
} from "./adapters/claude-code/model-access.js";
import type {
  BuiltInEvalDriver,
  EvalUsage,
  PlainParsedModelRun,
  ReportedModelRun,
  RunOut,
  RunUsage,
} from "./core/eval-driver.js";
import {
  didFire,
  firedAnswer,
  firedSet,
  type FiredSet,
} from "./core/skill-fired.js";
import { experimental_withReportedRead as withReportedRead } from "./core/parsed-model-run.js";
import {
  reported,
  reportedNumber,
  unreported,
  type Reported,
} from "./core/reported.js";
import {
  parseToolCalls,
  parseResultEvent,
  streamHookFacts,
  replyFacts,
  parseSubagents,
  servedModelOf,
  startedWithOf,
  skillCalls,
  streamSkillFacts,
  toolCallGap,
  CLAUDE_PERMISSION_MODES,
  CLAUDE_TOOL_NAMES,
  type Trace,
} from "./harness-test.js";
import { EVAL_RUNTIME, spawnAgent } from "./eval-agent-spawn.js";
import {
  claudeResultOf,
  claudeRunLoss,
  resultErrorWhy,
} from "./eval-run-loss.js";

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object";
}

/**
 * Why a Claude Code run errored, or null for one that is evidence. The
 * driver's `runError`, as Codex's `codexRunError` is for Codex: a run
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

/** The plain-number usage from a Claude Code `result` event (0 when absent). */
export function legacyUsageFrom(
  result: Readonly<Record<string, unknown>>,
): EvalUsage {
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
export function streamUsage(stdout: string): EvalUsage {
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
    experimental_startedWith: startedWithOf(out.stdout),
    usage: usageFrom(result),
  };
}

/**
 * Claude Code's stream-json in the plain-number spelling: what
 * `claudeEvalDriver.parse` returns, field for field as it always did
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
      ...R.pickBy(
        R.pick(run, ["experimental_servedModel", "experimental_startedWith"]),
        R.isDefined,
      ),
      turns: typeof result?.num_turns === "number" ? result.num_turns : 0,
      usage:
        result === null ? streamUsage(out.stdout) : legacyUsageFrom(result),
      costObserved: typeof result?.total_cost_usd === "number",
    };
  },
  parseClaudeRun,
);

/**
 * The skills that RESOLVED (a `Skill` call that succeeded) in a run, by their
 * namespaced id (e.g. `superpowers:test-driven-development`), or why the set
 * cannot be told. The multi-skill form of `check.skill`, by the same definition
 * of "fired": a SELECTION-collision run asks "which skills fired?", so one pass
 * over the plugin's prompts shows whether one skill's prompt wrongly activates
 * a SIBLING.
 */
export const whichSkillsFired = (trace: Trace): FiredSet =>
  firedSet(skillCalls(trace.toolCalls));

/**
 * The default (Claude Code) eval driver: real `claude` + stream-json parsing.
 *
 * `src/eval.ts` wires it as the default (`measureTriggerRate` falls
 * back to it); it lives here so the eval kit's executing
 * tier reaches it without loading `eval.ts`. It stays out of
 * `src/adapters/claude-code/` because it is assembled from app-layer modules
 * (the agent spawn, the harness-test stream readers), which an adapter may not
 * import.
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
 * It is assembled from the wired default driver and `whichSkillsFired`, both in
 * this module. The adapter reaches it through a dynamic `import()`, so nothing
 * pays for this graph until an executing tier actually runs.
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
    (t): boolean | "unknown" =>
      firedAnswer(
        didFire(skillCalls(t.toolCalls), namespacedSkillId(skill, plugin)),
      ),
  // The probe may rebuild the plugin to skills-only stubs: this is the harness
  // whose plugin shape testbud packages, so a stubbed rebuild is validated.
  installsStubs: true,
  // `claude` takes `--model`; haiku is the cheapest model that runs a task,
  // and a battery that measures selection sets its own (`defaultModel`).
  runDefaults: {
    model: { kind: "passed", model: "haiku" },
    tools: { kind: "passed", builtIn: CLAUDE_TOOL_NAMES },
    // With nobody to ask, a call that is not approved is refused, so the
    // default holds every tool that edits or runs: an agent that cannot edit
    // would score 0 on every eval that needs one.
    allowedTools: {
      kind: "passed",
      tools: ["Read", "Edit", "Write", "NotebookEdit", "Bash", "Skill"],
    },
    permissionMode: CLAUDE_PERMISSION_MODES,
    settings: { kind: "passed" },
    effort: { kind: "passed" },
    plugin: { kind: "passed" },
    timeoutMs: 240_000,
    // A PreToolUse hook that exits 2 blocks the call; `disableAllHooks: true`
    // in the run's settings would stop every hook, the deny hook included.
    experimental_interceptTools: {
      kind: "settings-hook",
      event: "PreToolUse",
      hooksOff: ["disableAllHooks"],
    },
    // `claude` runs its Bash tool with the PATH of the process testbud
    // starts, so a stub dir first on the run's PATH answers each command.
    experimental_stubs: { kind: "path-stubs" },
    // `claude` starts in the cwd testbud spawns it in and writes nothing
    // there before the agent: the run's settings go beside it, by flag.
    experimental_workspace: { kind: "in-cwd", laidPaths: [] },
  },
  // `claude -p --output-format stream-json` ends with `total_cost_usd`.
  costUsd: { kind: "reported" },
};
