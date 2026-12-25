/**
 * testbud — deterministic Claude Code harness testing.
 *
 * Test what your *harness* does — hooks, settings, skills, instruction files —
 * without paying for or depending on a real model. `runHarnessTest` spins up the
 * real `claude` CLI (so your real hooks and settings fire exactly as in
 * production) but points it at a scripted mock model (`src/mock-model.ts`), so
 * the agent's turns are fixed and the outcome is reproducible. No API key, no
 * cost, CI-friendly.
 *
 *   const r = await runHarnessTest(claudeCode(), {
 *     project: { dir: "." },             // the repo as it ships, byte-copied
 *     model: scriptModel([
 *       { tool: "Bash", input: { command: "git push --force" } },
 *       { text: "done" },
 *     ]),
 *   });
 *   expect(r).toPass(check.hook("PreToolUse", { blocked: true }));
 *
 * The "steps" are the scripted model turns — their real home is deterministic
 * harness testing, not production enforcement.
 *
 * Note: the mock drives Bash and Stop hooks, and — verified on claude 2.1.169 —
 * the Edit/Write tools too (allowlisted past the permission prompt), so their
 * PreToolUse/PostToolUse hooks fire in this tier. The events the mock can't
 * trigger (PreCompact / Notification / SessionEnd / SubagentStop) belong to the
 * `runHook` unit tier.
 */
import { seal, type Known } from "./core/future.js";
import * as R from "remeda";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync, rmSync } from "node:fs";
import { textOrAbsent } from "./core/tree-file.js";
import { resolve } from "node:path";

import * as Result from "effect/Result";

import type { HarnessAdapter } from "./core/adapter.js";
import { terminationOfReport } from "./core/child-run.js";
import type { Termination } from "./core/confinement.js";
import type { HarnessDialect } from "./core/dialect.js";
import type {
  HarnessTestDriver,
  HarnessDriverContext,
  HarnessRunOptions,
  HarnessMockHandle,
  ToolCall,
  HookFacts,
  HookFire,
  LoadFacts,
  ParsedRun,
  ModelTurn,
  ModelRequest,
} from "./core/harness-driver.js";
import {
  parseHarnessTestSpec,
  toolsIssues,
  type HarnessTestSpec,
  type TestableAdapter,
} from "./core/harness-test-spec.js";
import {
  harnessParts,
  type Harness,
  type HarnessParts,
  type SharedHarnessOptions,
} from "./core/harness-value.js";
import { filledMode } from "./core/eval-kit/request-mode.js";
import { runDefaultsOf } from "./core/live-driver.js";
import {
  askedStart,
  NOTHING_ASKED,
  startLoss,
  type AskedStart,
} from "./core/started-with.js";
import type { WorldHost } from "./core/world-host.js";
import { WorkspaceRefusalError } from "./core/world-refusal.js";
import {
  buildHarnessWorld,
  type BuiltWorld,
  type LoadedExtension,
} from "./harness-world-run.js";
import { stoppedAction } from "./run-hook.js";
import type { Trace, SubagentTrace } from "./core/eval-driver.js";
// `Trace`/`SubagentTrace` moved to `core/eval-driver.ts` so a core PORT
// (`HarnessLiveDriver.firedFor`) can take a trace — the core may not import
// this module. Re-exported here unchanged.
export type { Trace, SubagentTrace } from "./core/eval-driver.js";
import { assertHarnessTestable } from "./adapter-conformance.js";
import { recordCheck } from "./check-count.js";
import { overrunMessageFor } from "./core/script-overrun.js";
import { probeTrace } from "./coverage-probe.js";

import {
  CLAUDE_APPROVED_TOOLS,
  CLAUDE_PERMISSION_MODES,
  CLAUDE_TOOL_NAMES,
  claudeCodeRuntime,
  claudePluginDirs,
  claudeRunFlags,
  claudeSettingsFile,
} from "./adapters/claude-code/runtime.js";

import { startMock, scriptUnconsumedWarning } from "./mock-model.js";
import {
  parseReplies,
  replyFacts,
  reachedModel,
  streamToolCalls,
  streamSubagents,
  loadFacts,
  observeHooksWith,
  servedModelOf,
  startedWithOf,
  skillCalls,
  streamSkillFacts,
  toolCallGap,
} from "./adapters/claude-code/replies.js";

/** Re-exported for the eval tier's parser, which reads the same stream. */
export {
  parseReplies,
  replyFacts,
  reachedModel,
  servedModelOf,
  startedWithOf,
  skillCalls,
  streamSkillFacts,
  toolCallGap,
  CLAUDE_APPROVED_TOOLS,
  CLAUDE_PERMISSION_MODES,
  CLAUDE_TOOL_NAMES,
};
import { defaultAdapter } from "./adapter-registry.js";
import { planStyleRun, styleReached } from "./core/output-style.js";
import { scrubbedRunEnv } from "./core/run-env.js";
import type { ConfineRequest, ConfineResult } from "./core/confine.js";
import {
  harnessSecretFiles,
  type HarnessSecretFiles,
} from "./core/harness-secrets.js";
import {
  parseSandboxOption,
  type ParsedSandbox,
} from "./core/script-options.js";
import { harnessExecution, type UsableConfiner } from "./harness-route.js";
import { mockReach } from "./harness-mock-reach.js";
import { confinedAgentCommand } from "./sandbox.js";

export { scriptModel } from "./mock-model.js";
export type {
  ModelTurn,
  ModelRequest,
  ToolCall,
  HookFire,
  HarnessTestDriver,
} from "./core/harness-driver.js";
export type {
  HarnessTestSpec,
  TestableAdapter,
  TextTurn,
  ToolTurn,
} from "./core/harness-test-spec.js";
export type { LoadedExtension } from "./harness-world-run.js";

/**
 * What a harness test ran on: the tree digest of the project copy, and each
 * extension's snapshot with its own digest (an in-project extension shares the
 * project's).
 *
 * @public
 */
export interface HarnessTestSubject {
  readonly "~unconstructible": never;
  readonly digest: string;
  readonly extensions: readonly LoadedExtension[];
}

/**
 * What `runHarnessTest` returns: the agent's trace plus the exit code, output,
 * the throwaway project and HOME it ran in, and what the harness reported
 * loading. Assert on it with the `check` helpers, and call `cleanup` (or use
 * `await using`) when done.
 *
 * @public
 */
export interface HarnessTestResult extends Trace {
  readonly "~unconstructible": never;
  /**
   * The agent's exit status; `-1` when it did not exit (the timeout killed it,
   * or a signal did), never `0`. Read {@link HarnessTestResult.termination} to
   * tell why.
   */
  readonly exitCode: number;
  /**
   * How the agent ended: `exited` with its code, `signalled`, or `timed-out`
   * when `timeoutMs` passed and testbud killed it. Assert
   * `r.termination?.kind === "exited"` to know the run finished. Always set by
   * `runHarnessTest`.
   */
  readonly termination?: Termination;
  readonly stdout: string;
  /** Hook block messages and diagnostics land here. */
  readonly stderr: string;
  /** The project copy: the agent's working directory. */
  readonly cwd: string;
  /** The throwaway HOME the run used, beside the copy and never inside it. */
  readonly home: string;
  /** What the run ran on (see {@link HarnessTestSubject}). */
  readonly subject: HarnessTestSubject;
  /** What the harness reports it loaded, one fact per field. */
  readonly loaded: LoadFacts;
  /** Which hooks fired, as the adapter can tell (see `HookFacts`). */
  readonly hooks: HookFacts;
  /** Number of model turns the agent took (mock turns served). */
  readonly turns: number;
  /**
   * Remove the run's directory (the copy, HOME and the extension snapshots).
   * Call it in a `finally`, or let `await using` call it for you (below).
   */
  cleanup(): void;
  /**
   * The same cleanup, for explicit resource management:
   * `await using r = await runHarnessTest(harness, spec)` removes the directory
   * when `r` leaves scope, even when an assertion throws. Needs TypeScript 5.2+
   * (which lowers the syntax) or Node 24+ for plain `.mjs`; on older Node call
   * `cleanup()` in a `finally`.
   */
  [Symbol.asyncDispose](): Promise<void>;
}

/**
 * The cleanup half of a run result: one removal, reachable as `cleanup()` and
 * as `Symbol.asyncDispose`, so `await using` and a `finally` do the same thing.
 */
export function disposableRun(
  cwd: string,
): Pick<HarnessTestResult, "cleanup" | typeof Symbol.asyncDispose> {
  const cleanup = (): void => {
    rmSync(cwd, { recursive: true, force: true });
  };
  return {
    cleanup,
    [Symbol.asyncDispose]: (): Promise<void> => {
      cleanup();
      return Promise.resolve();
    },
  };
}

/**
 * Parse `--output-format stream-json` (the run's captured stream) into the
 * tools the agent invoked, each joined to its result by id. Returns [] for the
 * non-stream `json` output. The seam that lets a test assert on the agent's
 * actions, not a brittle stdout substring.
 *
 * @public
 */
export function parseToolCalls(streamJson: string): ToolCall[] {
  return [...streamToolCalls(streamJson)];
}

/** The subagent runs of the stream, as nested traces (`stream-calls.ts`). */
export function parseSubagents(streamJson: string): SubagentTrace[] {
  return [...streamSubagents(streamJson)];
}

/** One stream line when it is a `result` event, else nothing. */
function resultLine(line: string): readonly Record<string, unknown>[] {
  try {
    const evt: unknown = JSON.parse(line);
    return R.isPlainObject(evt) && evt.type === "result" ? [evt] : [];
  } catch {
    return [];
  }
}

/**
 * Every `result` event of a run, in order — present in BOTH `--output-format`
 * shapes (a `{type:"result", …}` line in stream-json, the single object in
 * `json`). A run whose agent left work in the background prints one per time
 * the agent stopped to wait and one when it was done.
 */
export function parseResultEvents(
  stdout: string,
): readonly Record<string, unknown>[] {
  return stdout.split("\n").flatMap(resultLine);
}

/** The run's LAST `result` event, the one that carries its final answer, or null. */
export function parseResultEvent(
  stdout: string,
): Record<string, unknown> | null {
  return parseResultEvents(stdout).at(-1) ?? null;
}

/** The agent's final answer text from a transcript / result object, or "". */
export function parseOutput(stdout: string): string {
  const result = parseResultEvent(stdout)?.result;
  return typeof result === "string" ? result : "";
}

/**
 * The hooks that fired, recorded from the CLI's `hook_response` stream events
 * (`--output-format stream-json`). Each carries the hook name/event, its exit
 * code, and whether it blocked — the honest record vs. inferring from marker
 * files. Returns [] for the non-stream `json` output (no per-hook events).
 */
function toHookFire(evt: Record<string, unknown>): HookFire {
  const exitCode =
    typeof evt.exit_code === "number" ? evt.exit_code : undefined;
  const event = text(evt.hook_event);
  return {
    name: text(evt.hook_name),
    event,
    exit:
      exitCode === undefined
        ? { reported: false }
        : { reported: true, code: exitCode },
    blocked: stoppedAction(
      { event, exitCode: exitCode ?? 0, stdout: text(evt.stdout) },
      // The stream parsed here is the default adapter's (`hook_response`).
      defaultAdapter.hookProtocol,
    ),
    output: text(evt.output),
  };
}

/** A stream-event field as text, "" when absent or not a string. */
const text = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * The hooks a run fired, for a reader that needs the list. Throws when the run
 * could not show hooks, so "cannot tell" never reads as "none fired".
 */
export function firedHooks(facts: HookFacts): readonly HookFire[] {
  if (facts.observable) return facts.fired;
  throw new Error(
    `hooks are not observable in this ${facts.harness} run: ${facts.why}`,
  );
}

/**
 * The eval tier's hook facts: the same stream and the same init gate as the
 * harness tier, so a run whose hooks never streamed is never "none fired".
 */
export function streamHookFacts(stdout: string): HookFacts {
  return observeHooksWith(parseHooks)({
    stdout,
    stderr: "",
    version: "",
    declared: [],
  });
}

export function parseHooks(stdout: string): HookFire[] {
  const hooks: HookFire[] = [];
  for (const line of stdout.split("\n")) {
    if (!line.trim()) continue;
    let evt: Record<string, unknown>;
    try {
      evt = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (evt.type === "system" && evt.subtype === "hook_response") {
      hooks.push(toHookFire(evt));
    }
  }
  return hooks;
}

/**
 * The first `claude` that has `--tools` (print mode). Found by diffing the
 * published `@anthropic-ai/claude-code` tarballs: 2.0.30 has no such option,
 * 2.0.31 does (the changelog does not list it; its 2.1.0 entry only extends the
 * flag to interactive mode).
 */
const TOOLS_FLAG_MIN_CLAUDE = "2.0.31";
/**
 * The `claude` flag that puts each hook's `hook_response` event in the stream.
 * Without it `r.hooks` is empty unless the caller's own env turns the events on
 * (#770).
 */
// eslint-disable-next-line local/no-rule-ids -- a Claude Code CLI flag that contains the words of a rule id, not the rule
export const HOOK_EVENTS_FLAG = "--include-hook-events";
/** The first Claude Code release with {@link HOOK_EVENTS_FLAG} (bisected over the published tarballs: 2.1.87 lacks it). */
const HOOK_EVENTS_FLAG_MIN_CLAUDE = "2.1.89";

/** A name that is an MCP tool, or could be one for all its spelling says. */
const mayBeMcpTool = (
  tool: string,
  dialect: Pick<HarnessDialect, "mcpTool" | "builtinAgentTools">,
): boolean =>
  !dialect.builtinAgentTools.includes(tool) &&
  dialect.mcpTool.read({ token: tool, servers: [], place: "model" }).kind !==
    "not-mcp";

/**
 * A scripted call to a tool an EXPLICIT `tools` list leaves out. The CLI answers
 * it with "No such tool available" and the run goes on, so a test that scripts
 * the call and then asserts on something else passes over a step that never
 * happened. A tool that exists but is not in `allowedTools` is NOT this: the CLI
 * refuses it for permission, which is a result a test can assert on. Returns the
 * message to throw, or undefined. MCP tools are not built-ins, so `--tools` does
 * not withhold them: a name `dialect` reads as one, or cannot tell from one, is
 * skipped. Pure.
 */
export function unofferedScriptedTool(
  model: readonly ModelTurn[],
  tools: readonly string[] | undefined,
  dialect: Pick<HarnessDialect, "mcpTool" | "builtinAgentTools">,
): string | undefined {
  if (tools === undefined) return undefined;
  const at = model.findIndex(
    (t) =>
      t.tool !== undefined &&
      !tools.includes(t.tool) &&
      !mayBeMcpTool(t.tool, dialect),
  );
  return at < 0
    ? undefined
    : `scripted call to "${model[at]?.tool ?? ""}" on turn ${String(at + 1)}, but this run's tools are only: ${tools.join(", ")} — add it to tools`;
}

/**
 * The agent's own tool results, read off the requests it sent back to the model,
 * that say a scripted tool does not exist. The CLI answers an unknown name
 * (`Bsh` for `Bash`, a tool of an MCP server that is not configured) with an error
 * RESULT and carries on, exit 0, so a test that asserts "the call errored and
 * left no side effect" passes on a typo. `tools` cannot catch it: the pre-flight
 * skips MCP names and only runs when `tools` is given. Side-channel requests
 * are the CLI's own bookkeeping and are not read. Returns the message to throw,
 * or undefined. Pure.
 *
 * Only the BARE name counts (#666, measured on 2.1.335): an unknown name comes
 * back as `No such tool available: Bsh`, while a tool that exists but is not
 * offered here comes back with a sentence after it, and that refusal is a
 * result a test asserts on. Seen so far: `Bash. Bash is disabled for this
 * session, in subagents as well as here.` (a `permissions.deny` rule) and
 * `Bash. Bash is not among the tools available here. Continue with the tools
 * you have.` (a skill's fenced subagent without Bash). Anything after the name
 * therefore reads as "known, not offered", so a new CLI wording misses toward
 * silence instead of turning a correct fence or deny test red.
 */
export function noSuchToolMessage(
  model: readonly ModelTurn[],
  requests: readonly ModelRequest[],
): string | undefined {
  // The CLI's own wording, inside its error wrapper, for a name the script
  // calls: the agent calls tools only from the script, so the same words in the
  // prompt or in a hook's injected text are not a result of this run.
  const said = requests
    .filter((r) => r.sideChannel !== true)
    .flatMap((r) => r.messages)
    .flatMap((m) => [...m.text.matchAll(NO_SUCH_TOOL)].map((x) => x[1] ?? ""));
  const hit = [
    ...new Set(model.flatMap((t) => (t.tool === undefined ? [] : [t.tool]))),
  ].find((name) => said.some((rest) => unknownToolNamed(name, rest)));
  if (hit === undefined) return undefined;
  const at = model.findIndex((t) => t.tool === hit);
  const turn = at < 0 ? "" : ` on turn ${String(at + 1)}`;
  return `scripted call to "${hit}"${turn}: the CLI answered "No such tool available: ${hit}", so the call never ran and the test would carry on over a step that did not happen. Check the name for a typo; an MCP tool also needs its server configured in the fixture.`;
}

/** The text after "No such tool available: " inside the CLI's error wrapper. */
const NO_SUCH_TOOL =
  /<tool_use_error>Error: No such tool available: ([^<]*)<\/tool_use_error>/g;

/**
 * Whether `rest` (the text after "No such tool available: ") says the tool
 * `name` is unknown: exactly the bare name, nothing after it. Pure.
 */
function unknownToolNamed(name: string, rest: string): boolean {
  return rest === name;
}

/**
 * A run on a `claude` older than 2.1.89 exits at argument parsing on
 * {@link HOOK_EVENTS_FLAG}. Same shape as {@link unsupportedToolsFlag}. Pure.
 */
export function unsupportedHookEventsFlag(stderr: string): string | undefined {
  return stderr.includes(`unknown option '${HOOK_EVENTS_FLAG}'`)
    ? `this \`claude\` does not know \`${HOOK_EVENTS_FLAG}\`, which runHarnessTest passes on every run so \`r.hooks\` records each hook. Update Claude Code to ${HOOK_EVENTS_FLAG_MIN_CLAUDE} or newer. Running without it would report no hook firing whatever the hooks did.`
    : undefined;
}

/**
 * A run on a `claude` that predates `--tools` exits at argument parsing, and
 * commander's "unknown option" says nothing about WHY testbud passed it. Returns
 * the message to throw, or undefined when the run did not die that way. Pure.
 */
export function unsupportedToolsFlag(stderr: string): string | undefined {
  return /unknown option '--tools'/.test(stderr)
    ? `this \`claude\` does not know \`--tools\`, which runHarnessTest passes for the \`tools\` field (which tools exist). Update Claude Code to ${TOOLS_FLAG_MIN_CLAUDE} or newer. Running without it would hand the agent every tool while the test reads as if it were restricted.`
    : undefined;
}

/**
 * The `claude` CLI argv for a harness run (shared by the direct and sandboxed
 * paths). The stream is always on, with the hook-event flag, so whether hook
 * events are observable is a fact of the run, never a caller's choice. The
 * harness's options and the extensions go through `claudeRunFlags`, the one
 * function an eval's command line is built with too. `ANTHROPIC_BASE_URL` is set by the
 * caller's environment / wrapper, not here. Pure, so the arg shape is
 * unit-tested.
 */
export function buildClaudeArgs(
  ctx: Pick<
    HarnessDriverContext,
    "prompt" | "runDir" | "options" | "extensions"
  >,
): string[] {
  const { permissionMode, tools, settings } = ctx.options;
  return [
    "-p",
    ctx.prompt,
    "--output-format",
    "stream-json",
    "--verbose",
    HOOK_EVENTS_FLAG,
    "--model",
    "claude-sonnet-4-5",
    ...claudeRunFlags({
      permissionMode,
      tools,
      allowedTools: ctx.options.allowedTools ?? CLAUDE_APPROVED_TOOLS,
      pluginDirs: claudePluginDirs(ctx),
      ...(settings === undefined
        ? {}
        : { settingsFile: claudeSettingsFile(ctx.runDir) }),
    }),
  ];
}

/** Parse the `claude` stdout/stream into the unified trace fields. */
export function parseClaudeRun(stdout: string): ParsedRun {
  const toolCalls = parseToolCalls(stdout);
  return {
    toolCalls,
    output: parseOutput(stdout),
    replies: replyFacts(stdout),
    skills: streamSkillFacts(stdout, toolCalls),
    loaded: loadFacts(stdout),
    experimental_startedWith: startedWithOf(stdout),
  };
}

/**
 * The spawn env of one harness-tier run: a throwaway HOME/TMPDIR at `homeDir`,
 * the OS essentials, and nothing else from the caller — no harness auth (the
 * scripted mock needs none, and a config-dir variable would point the run back
 * at the real config), no identity, no secrets — with the adapter's world env
 * and the runtime's mock wiring on top. The same scrubbed shape as the eval
 * tier's `env: { kind: "local", inherit: "none" }` (`scrubbedRunEnv`), without
 * the auth. Pure — the testable seam of the un-coverable spawn.
 */
export function harnessSpawnEnv(
  overlay: Readonly<Record<string, string>>,
  homeDir: string,
  base: NodeJS.ProcessEnv = process.env,
): Readonly<Record<string, string>> {
  return { ...scrubbedRunEnv(base, { home: homeDir }), ...overlay };
}

/* v8 ignore start -- spawns the real claude CLI + filesystem; exercised by the
   claude-backed suite, excluded from the deterministic coverage gate (the parse
   helpers above carry the testable logic). */
/**
 * Whether the agent CLI is available — harness tests need it.
 *
 * @public
 */
export function claudeAvailable(): boolean {
  try {
    return (
      // testbud:free-tier — `--version` asks the binary to print and exit; it
      // never reaches a model backend, so it spends nothing.
      spawnSync(claudeCodeRuntime.agentBinary, ["--version"], {
        stdio: "ignore",
      }).status === 0
    );
  } catch {
    return false;
  }
}

/**
 * The Claude Code transport half of its `HarnessTestDriver`: argv, mock, parse.
 * The adapter adds the world half (`prepareWorld`, `declaredExtensions`,
 * `observeHooks`) from its own module, so this app file names no adapter file
 * it does not already read.
 */
export type ClaudeCodeTransport = Omit<
  HarnessTestDriver,
  "observeHooks" | "prepareWorld" | "declaredExtensions"
>;

export const claudeCodeTransport: ClaudeCodeTransport = {
  runtime: claudeCodeRuntime,
  buildArgs: buildClaudeArgs,
  startMock: (script): Promise<HarnessMockHandle> => startMock(script),
  parseRun: parseClaudeRun,
  available: claudeAvailable,
};
/* v8 ignore stop */

/** Say so on stderr when side-channel calls arrived and no script turn was served. */
export function warnUnconsumed(count: number, sideChannelCount: number): void {
  const unconsumed = scriptUnconsumedWarning(count, sideChannelCount);
  if (unconsumed !== undefined) console.error(unconsumed);
}

/**
 * `tools` made only of names the CLI does not know leaves the agent with none:
 * every request then declares no tools, the mock files it as side-channel
 * traffic, and the script is never served, so the run decides nothing. Requests
 * that all came in that way, under an explicit `tools`, mean exactly that. No
 * request at all (a hook stopped the prompt) is a different run. Pure.
 */
function toolsResolvedToNothing(
  tools: readonly string[] | undefined,
  requests: readonly ModelRequest[],
): string | undefined {
  if (tools === undefined || requests.length === 0) return undefined;
  if (!requests.every((r) => r.sideChannel === true)) return undefined;
  return `tools ${JSON.stringify(tools)} gave the agent no tools: no name in it is a tool this CLI knows, so no request offered a tool and the script was never served. Check the names for typos.`;
}

/**
 * What makes a finished run unsound, most specific first, or undefined. Pure.
 */
export function runProblem(
  stderr: string,
  model: readonly ModelTurn[],
  modelRequests: readonly ModelRequest[],
  tools?: readonly string[],
): string | undefined {
  return (
    unsupportedToolsFlag(stderr) ??
    unsupportedHookEventsFlag(stderr) ??
    toolsResolvedToNothing(tools, modelRequests) ??
    // A typo'd last turn makes the CLI ask once more, so the overrun follows
    // from it: report the cause, not its effect.
    noSuchToolMessage(model, modelRequests) ??
    overrunMessageFor(model.length, modelRequests)
  );
}

/**
 * A run that proves nothing about the script fails the test instead of coming
 * back as a result: the `claude` on PATH predates `--tools` (needed for `tools`), or the agent
 * asked for a model turn the script did not have and the mock answered with an
 * error rather than an invented turn (#340), or a scripted call named a tool the
 * CLI does not have. Removes the run's directory, since
 * no result is handed back to clean it up.
 */
function assertRunSound(
  runDir: string,
  out: { readonly stderr: string; readonly requests: readonly ModelRequest[] },
  spec: Pick<RunnableSpec, "model" | "options">,
): void {
  const problem = runProblem(
    out.stderr,
    spec.model,
    out.requests,
    spec.options.tools,
  );
  if (problem === undefined) return;
  rmSync(runDir, { recursive: true, force: true });
  throw new Error(problem);
}

/** The spec fields the run itself reads, after the boundary parse. */
interface RunnableSpec {
  readonly model: readonly ModelTurn[];
  readonly prompt: string;
  /** The harness's options, an output style already worked in. */
  readonly options: HarnessRunOptions;
  readonly timeoutMs: number;
  readonly sandbox: ParsedSandbox;
}

/** One finished agent process, before it is read into a result. */
interface FinishedRun {
  readonly out: {
    readonly termination: Known<Termination>;
    readonly stdout: string;
    readonly stderr?: string;
  };
  readonly turns: number;
  readonly modelRequests: readonly ModelRequest[];
  /** The mock's record of the tool calls, for a driver whose output lacks them. */
  readonly toolCalls?: readonly ToolCall[];
  /** The mock's record of what was loaded, for a driver whose output lacks it. */
  readonly loaded?: LoadFacts;
}

/**
 * The exit code a result reports: the agent's own, or `-1` when it did not
 * exit, so a killed run can never read as `0` (testbud#743). `-1` is no exit
 * status a process can return. Pure.
 */
function exitCodeOf(t: Known<Termination>): number {
  switch (t.kind) {
    case "exited":
      return t.code;
    case "signalled":
    case "timed-out":
      return -1;
  }
}

/* v8 ignore start -- spawns the real agent CLI + filesystem; exercised by the
   claude-backed + gated codex suites, excluded from the deterministic coverage
   gate (the parse helpers above carry the testable logic). */
/** What the mock served and saw over one run, beside the process's output. */
const finishedRun = (
  out: Readonly<FinishedRun["out"]>,
  mock: Readonly<HarnessMockHandle>,
  modelRequests: readonly ModelRequest[],
): FinishedRun => ({
  out,
  turns: mock.count,
  modelRequests,
  ...(mock.toolCalls && { toolCalls: mock.toolCalls }),
  ...(mock.loaded && { loaded: mock.loaded }),
});

function makeResult(
  { world, driver, asked }: WorldRun,
  run: FinishedRun,
): HarnessTestResult {
  const { out, turns, modelRequests } = run;
  const stderr = out.stderr ?? "";
  const parsed = driver.parseRun(out.stdout);
  const loss = startLoss(parsed, asked);
  if (loss !== null) return failRun(world.runDir, loss.why);
  const toolCalls = run.toolCalls ?? parsed.toolCalls;
  const hooks = driver.observeHooks({
    stdout: out.stdout,
    stderr,
    version: world.version,
    declared: world.declared,
  });
  // WHAT this run exercised, read off the transcript rather than the fixture:
  // what was INSTALLED is a set, what RAN is one thing. See coverage-probe.ts.
  probeTrace({
    toolCalls,
    hooks: hooks.observable ? hooks.fired : [],
  });
  const cwd = world.projectDir;
  return seal<HarnessTestResult>({
    exitCode: exitCodeOf(out.termination),
    termination: out.termination,
    stdout: out.stdout,
    stderr,
    cwd,
    home: world.homeDir,
    subject: seal<HarnessTestSubject>({
      digest: world.digest,
      extensions: world.extensions,
    }),
    loaded: run.loaded ?? parsed.loaded,
    turns,
    toolCalls,
    hooks,
    output: parsed.output,
    replies: parsed.replies,
    ...(parsed.skills === undefined ? {} : { skills: parsed.skills }),
    modelRequests,
    subagents: parseSubagents(out.stdout),
    file: (p: string): string | null =>
      textOrAbsent(() => readFileSync(resolve(cwd, p), "utf-8")),
    ...disposableRun(world.runDir),
  });
}

/**
 * Run the agent CLI `harness` names, with its options, against a scripted mock
 * model, in a world of its own: a byte copy of the `project` (`{ dir }` or
 * `{ files }`), a throwaway HOME beside it, and a snapshot of each extension.
 * Deterministic: same script, same result. Every refusal (a path that leaves
 * the copy, a hook file the copy lacks, a binary too old to report hooks, a
 * field or an option the harness cannot honour) throws before the agent
 * starts, naming the fix.
 *
 * `host` is the machine the world is built on; the public `runHarnessTest`
 * hands in the real one.
 */
export async function runHarnessTestWith(
  host: WorldHost,
  harness: Harness,
  given: HarnessTestSpec,
): Promise<HarnessTestResult> {
  // Tell the CLI runner this script exercised the harness, so a file that runs
  // NOTHING can be told apart from one that ran and passed. See check-count.ts.
  recordCheck();
  const parts = harnessParts(harness, "runHarnessTest: the first argument");
  const { adapter } = parts;
  const driver = await requireDriver(adapter);
  const { spec, style, runnable } = readRun(parts, given);
  const asked = await askedOf(adapter, style.options);
  const world = buildHarnessWorld({ adapter, driver, host }, spec, style);
  const alsoDeny = loginsOf(adapter, driver);
  return style.check(
    await runIn(host, { driver, alsoDeny, spec: runnable, asked, world }),
  );
}

/** The run `given` describes on `parts`' harness, or a refusal before anything is built. */
function readRun(parts: HarnessParts, given: unknown) {
  const spec = parsedSpec(parts, given);
  const style = styleFor(parts.options, parts.adapter);
  const runnable = runnableOf(spec, style.options);
  refuseUnrunnableSpec(runnable, parts.adapter.dialect);
  return { spec, style, runnable };
}

/**
 * What the options ask the harness to start with, to compare with what it
 * says it did. A mode named only in `settings` counts; the harness's own
 * default does not, since a scripted run passes none and the project may name
 * one.
 */
async function askedOf(
  adapter: TestableAdapter,
  { tools, permissionMode, settings }: HarnessRunOptions,
): Promise<AskedStart> {
  if ([tools, permissionMode, settings].every((o) => o === undefined))
    return NOTHING_ASKED;
  const runDefaults = runDefaultsOf(await adapter.liveDriver());
  const filled = filledMode({ permissionMode, settings }, runDefaults);
  const mode =
    filled.permissionModeBy === "settings" ? filled : { permissionMode };
  return askedStart({ tools, ...mode }, runDefaults);
}

/** The login files the adapter and its driver declare, for a confined run to deny (#908). */
function loginsOf(
  adapter: HarnessAdapter,
  driver: HarnessTestDriver,
): HarnessSecretFiles {
  const declared = adapter.runtime === undefined ? [] : [adapter.runtime];
  return harnessSecretFiles([...declared, driver.runtime]);
}

/**
 * The spec, read against what the adapter's record says a run can do, and the
 * options beside it; or a refusal naming each issue.
 */
function parsedSpec(
  { adapter, options, refusal }: HarnessParts,
  given: unknown,
): HarnessTestSpec {
  const { name, harnessTest } = adapter;
  const unlimited = toolsIssues(harnessTest, name, options);
  const parsed = parseHarnessTestSpec(harnessTest, name, given);
  const issues = [
    ...unlimited,
    ...(Result.isSuccess(parsed) ? [] : parsed.failure),
  ];
  if (issues.length > 0)
    throw new WorkspaceRefusalError(
      { kind: "spec-invalid", issues },
      "runHarnessTest",
    );
  const why = refusal({ level: "test" });
  if (why !== undefined) throw new Error(`runHarnessTest: ${why}`);
  return Result.getOrThrow(parsed);
}

/** The fields the run reads, with their defaults applied. Pure. */
const runnableOf = (
  spec: HarnessTestSpec,
  options: HarnessRunOptions,
): RunnableSpec => ({
  model: spec.model,
  prompt: spec.prompt ?? "go",
  options,
  timeoutMs: spec.timeoutMs ?? 60000,
  sandbox: parseSandboxOption(spec.sandbox, "runHarnessTest"),
});

/**
 * The scripted model tells an agent turn from the CLI's own bookkeeping calls by
 * the tools the request declares (`isMainLoopRequest`). An agent with none is
 * never served a script turn, and the run would decide on nothing.
 */
function refuseUnrunnableSpec(
  { model, options: { tools } }: Pick<RunnableSpec, "model" | "options">,
  dialect: HarnessDialect,
): void {
  if (tools?.length === 0) {
    throw new Error(
      "tools: [] leaves the agent with no tools, and the scripted model only serves a turn to a request that declares tools — no script turn would be consumed. Name the tools the agent has.",
    );
  }
  const unoffered = unofferedScriptedTool(model, tools, dialect);
  if (unoffered !== undefined) throw new Error(unoffered);
}

/** The driver's view of one run. Pure. */
function driverContext(
  spec: RunnableSpec,
  world: BuiltWorld,
  mockArgs: readonly string[],
): HarnessDriverContext {
  return {
    prompt: spec.prompt,
    cwd: world.projectDir,
    runDir: world.runDir,
    options: spec.options,
    extensions: world.extensions.map((e) => ({ kind: e.kind, dir: e.dir })),
    mockArgs,
  };
}

/** The argv, or the driver's refusal with the run dir removed. */
function argsFor(
  driver: HarnessTestDriver,
  ctx: HarnessDriverContext,
  runDir: string,
): readonly string[] {
  try {
    return driver.buildArgs(ctx);
  } catch (error) {
    rmSync(runDir, { recursive: true, force: true });
    throw error;
  }
}

/** One run's driver, its parsed spec and the world it runs in. */
interface WorldRun {
  readonly driver: HarnessTestDriver;
  /** The adapter's and its driver's declared login files: denied to a confined run (#908). */
  readonly alsoDeny: HarnessSecretFiles;
  readonly spec: RunnableSpec;
  /** What the options ask the harness to start with. */
  readonly asked: AskedStart;
  readonly world: BuiltWorld;
}

/** Run the agent in the built world, confined or direct. */
async function runIn(
  host: WorldHost,
  run: WorldRun,
): Promise<HarnessTestResult> {
  const { driver, spec, world } = run;
  const execution = harnessExecution(
    {
      extension: world.extensions.length > 0,
      mode: spec.sandbox,
      runtime: driver.runtime,
      runDir: world.runDir,
    },
    host,
  );
  if (execution.kind === "refuse") {
    return failRun(world.runDir, execution.reason);
  }
  if (execution.kind === "confined")
    return runConfined(execution.confiner, run);
  execution.lines.forEach((line) => {
    console.error(line);
  });
  return runDirect(host, run);
}

/** Remove a run's directory and fail it: no result is handed back to clean it. */
function failRun(runDir: string, message: string): never {
  rmSync(runDir, { recursive: true, force: true });
  throw new Error(message);
}

/**
 * Confined path (a runtime that declares `confinedRun`): the mock runs on the host and is the one
 * host the sandbox lets the agent reach, through testbud's egress proxy. A
 * confined run that never reached the mock is a failure, never a pass with
 * zero turns: inside a sandbox that means the route to the model is broken,
 * and every check on the run would be read off an empty transcript.
 */
async function runConfined(
  confiner: UsableConfiner,
  run: WorldRun,
): Promise<HarnessTestResult> {
  const mock = await run.driver.startMock(run.spec.model);
  try {
    const res = await launchConfined(confiner, confinedRequest(run, mock.url));
    return confinedResult(run, { backend: confiner.name, res, mock });
  } finally {
    await mock.close();
  }
}

/**
 * The backend's result, with a throw before the launch (its proxy could not
 * start, or could not make the run's CA) read as a launch that never
 * happened: the run fails, it never falls through to an unconfined one.
 */
async function launchConfined(
  confiner: UsableConfiner,
  req: ConfineRequest,
): Promise<ConfineResult> {
  try {
    return await confiner.run(req);
  } catch (e) {
    return {
      launched: false,
      stderr: e instanceof Error ? e.message : String(e),
    };
  }
}

/** The finished confined run as a result, or a failure (see `confinedOutcome`). */
function confinedResult(
  run: WorldRun,
  done: {
    readonly backend: string;
    readonly res: ConfineResult;
    readonly mock: HarnessMockHandle;
  },
): HarnessTestResult {
  const { driver, spec, world } = run;
  const { mock } = done;
  const requests = [...mock.requests];
  const where = {
    runDir: world.runDir,
    backend: done.backend,
    timeoutMs: spec.timeoutMs,
  };
  const reached = {
    requests,
    stoppedByHook: (ran: {
      readonly stdout: string;
      readonly stderr: string;
    }) => hookStoppedRun(driver, world, ran),
  };
  const out = confinedOutcome(where, done.res, reached);
  warnUnconsumed(mock.count, mock.sideChannelCount ?? 0);
  assertRunSound(world.runDir, { stderr: out.stderr, requests }, spec);
  return makeResult(run, finishedRun(out, mock, requests));
}

/** The agent's launch inside the sandbox, wired to the host's mock at `mockUrl` by the runtime's route. */
function confinedRequest(run: WorldRun, mockUrl: string): ConfineRequest {
  const { driver, spec, world } = run;
  const reach = mockReach({
    runtime: driver.runtime,
    mockUrl,
    runDir: world.runDir,
    env: world.env,
  });
  const ctx = driverContext(spec, world, reach.args);
  const args = argsFor(driver, ctx, world.runDir);
  return {
    command: confinedAgentCommand(driver.runtime.agentBinary, args),
    stdin: "",
    cwd: world.projectDir,
    home: world.homeDir,
    env: { ...world.env, ...reach.env },
    network: reach.network,
    timeoutMs: spec.timeoutMs,
    alsoDeny: run.alsoDeny,
  };
}

/** What a confined run reached: the model's requests, and whether a hook stopped it first. */
interface ModelReach {
  readonly requests: readonly ModelRequest[];
  readonly stoppedByHook: (ran: {
    readonly stdout: string;
    readonly stderr: string;
  }) => boolean;
}

/** The run's exit, or a failure when the sandbox never launched it or it never reached the model. */
function confinedOutcome(
  run: {
    readonly runDir: string;
    readonly backend: string;
    readonly timeoutMs: number;
  },
  res: ConfineResult,
  reached: ModelReach,
): FinishedRun["out"] & { readonly stderr: string } {
  const { runDir, backend } = run;
  if (!res.launched) {
    return failRun(
      runDir,
      `the sandbox (${backend}) failed before the agent started: ${res.stderr.trim()}`,
    );
  }
  // No model request is a broken route to the model, unless a hook stopped the
  // run before it (a UserPromptSubmit veto): that run is a result to inspect.
  if (reached.requests.length === 0 && !reached.stoppedByHook(res)) {
    return failRun(
      runDir,
      `the agent never reached the model inside the sandbox (${backend}): ` +
        `exit ${String(res.status)}, signal ${String(res.signal)}, stderr: ${res.stderr.trim().slice(-2000)}`,
    );
  }
  return {
    termination: confinedTermination(runDir, res, run.timeoutMs),
    stdout: res.stdout,
    stderr: res.stderr,
  };
}

/**
 * How a launched confined run ended. The backend's timer wins over its exit
 * status, which is the sandbox's own once it was stopped; a launch with no
 * status and no signal fails the run.
 */
function confinedTermination(
  runDir: string,
  res: Extract<ConfineResult, { readonly launched: true }>,
  timeoutMs: number,
): Known<Termination> {
  try {
    return terminationOfReport(res, timeoutMs);
  } catch (e) {
    return failRun(runDir, e instanceof Error ? e.message : String(e));
  }
}

/** Whether a hook the run observed blocked: the run ended by design, not by a broken route. */
function hookStoppedRun(
  driver: HarnessTestDriver,
  world: BuiltWorld,
  ran: { readonly stdout: string; readonly stderr: string },
): boolean {
  const facts = driver.observeHooks({
    ...ran,
    version: world.version,
    declared: world.declared,
  });
  return facts.observable && facts.fired.some((h) => h.blocked);
}

/** Direct path: the mock runs in this process; the agent reaches it over localhost. */
async function runDirect(
  host: WorldHost,
  run: WorldRun,
): Promise<HarnessTestResult> {
  const { driver, spec, world } = run;
  const mock = await driver.startMock(spec.model);
  try {
    const out = await agentRun(host, run, mock.url);
    warnUnconsumed(mock.count, mock.sideChannelCount ?? 0);
    const requests = [...mock.requests];
    assertRunSound(world.runDir, { stderr: out.stderr, requests }, spec);
    return makeResult(run, finishedRun(out, mock, requests));
  } finally {
    await mock.close();
  }
}

/**
 * Run the agent binary against the mock at `mockUrl`: the driver places
 * `wireMock(url).args` in the argv (via `ctx.mockArgs`), and the env is
 * {@link harnessSpawnEnv} of the world's with `wireMock(url).env` on top. A
 * binary that cannot start fails the run with its path and the spawn's error
 * code, its directory removed.
 */
async function agentRun(
  host: WorldHost,
  run: WorldRun,
  mockUrl: string,
): Promise<FinishedRun["out"] & { readonly stderr: string }> {
  const { driver, spec, world } = run;
  const wired = driver.runtime.wireMock(mockUrl);
  const ctx = driverContext(spec, world, wired.args);
  // testbud:free-tier — the deterministic harness tier. `runtime.wireMock`
  // points the binary at the LOCAL scripted mock (base-URL env + dummy key),
  // so no real model is reached and nothing is billed. That is the whole
  // reason this tier is free and runs on every push.
  const ran = await host.runChild({
    binary: driver.runtime.agentBinary,
    args: argsFor(driver, ctx, world.runDir),
    cwd: world.projectDir,
    // Any key works — the mock ignores auth. wireMock supplies the overlay
    // env (base-URL var + dummy key for CC; the dummy key for Codex).
    env: harnessSpawnEnv({ ...world.env, ...wired.env }, world.homeDir),
    timeoutMs: spec.timeoutMs,
  });
  if (ran.kind === "not-started")
    return failRun(
      world.runDir,
      `the agent binary ${ran.binary} could not start (${ran.code}): ${ran.message}`,
    );
  return ran;
}

/** The files a run adds, the options its driver reads, and the check its result must pass. */
interface StyleRun {
  readonly files: Readonly<Record<string, string>>;
  readonly options: HarnessRunOptions;
  readonly check: (result: HarnessTestResult) => HarnessTestResult;
}

/** The style at `path`, planned over `userSettings` against the adapter's layout. */
function plannedStyle(
  { layout }: HarnessAdapter,
  path: string,
  userSettings?: Readonly<Record<string, unknown>>,
) {
  const rules = layout.outputStyles;
  if (rules === undefined)
    throw new Error("outputStyle: this harness has no output styles");
  const source = { path, text: readStyleFile(path) };
  const plan = planStyleRun(layout, source, {
    files: {},
    settings: userSettings,
  });
  if (plan.kind === "refused") throw new Error(`outputStyle: ${plan.reason}`);
  return { ...plan, rules };
}

/**
 * The output style the options name: its file written into the copy, its
 * selection put in the user layer. Without one the options pass through and
 * the check returns the result.
 */
function styleFor(
  given: HarnessParts["options"],
  adapter: HarnessAdapter,
): StyleRun {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- each value came out of the reader the harness declared for its option
  const { outputStyle, ...options } = given as SharedHarnessOptions;
  if (outputStyle === undefined) return { files: {}, options, check: (r) => r };
  const plan = plannedStyle(adapter, outputStyle, options.userSettings);
  return {
    files: plan.files,
    options: { ...options, userSettings: plan.settings },
    check: (result) => {
      if (styleReached(plan.rules, plan.style, result.modelRequests))
        return result;
      throw new Error(
        `outputStyle: "${plan.style.name ?? ""}" never reached the model — ` +
          `no request carried it, so the harness did not load it. ` +
          `Run dir kept for inspection: ${result.cwd}`,
      );
    },
  };
}

/**
 * The files and settings a run with an output style adds: the style at its
 * place, selected by the name the harness reads from it. The same plan a run
 * whose harness has `outputStyle` follows, so an eval arm built from it gets
 * exactly what that run proved reaches the model.
 */
export function outputStyleFixture(
  outputStyle: string,
  adapter: HarnessAdapter,
): {
  readonly files: Readonly<Record<string, string>>;
  readonly settings: unknown;
} {
  const { files, settings } = plannedStyle(adapter, outputStyle);
  return { files, settings };
}

/** The style file's text, or a clear error naming the path. */
function readStyleFile(path: string): string {
  const abs = resolve(path);
  if (!existsSync(abs)) throw new Error(`outputStyle: no such file: ${path}`);
  return readFileSync(abs, "utf-8");
}

/** Pull the pillar-2 driver off an adapter, asserting it supports testing. */
async function requireDriver(
  adapter: HarnessAdapter,
): Promise<HarnessTestDriver> {
  assertHarnessTestable(adapter);
  if (!adapter.harnessTestDriver) {
    throw new Error(
      `Adapter "${adapter.name}" declares harnessTesting but carries no harnessTestDriver — it cannot drive runHarnessTest.`,
    );
  }
  return await adapter.harnessTestDriver();
}
/* v8 ignore stop */
