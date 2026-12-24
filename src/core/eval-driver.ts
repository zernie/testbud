/**
 * The EXECUTING tiers' shared shapes — the eval-tier transport (`EvalDriver`
 * and the runner/parser types it is built from) and the unified run record
 * (`Trace`) both tiers produce.
 *
 * WHY THEY LIVE IN CORE, exactly as `harness-driver.ts` says of the mock tier's
 * trace shapes: a core PORT has to be able to reference them, and the core may
 * not import `src/eval.ts` or `src/harness-test.ts` (those are composition-root
 * runners that wire the Claude Code defaults, and `boundaries/dependencies`
 * classifies everything they reach). `HarnessLiveDriver` (`./live-driver.js`)
 * is the port that needed them; before it existed the types could sit beside
 * their runners, and nothing forced the split.
 *
 * NOTHING MOVED BUT THE TYPES. `claudeEvalDriver`, `spawnAgent`,
 * `parseClaudeRun`, `parseToolCalls`, `parseHooks` and `parseSubagents` stay in
 * their runners — they are the wired Claude Code DEFAULT, and wiring the default
 * is a composition root's job.
 */
import type {
  Facts,
  ToolCall,
  HookFacts,
  ModelRequest,
  SkillFacts,
} from "./harness-driver.js";
import type { StubCall } from "./stub-rules.js";
import type { Reported } from "./reported.js";

/**
 * Per-run resource use, parsed from the terminal `result` event (0 when absent).
 * The plain-number shape a parser may still return; an eval's
 * `Run` carries {@link RunUsage}, which says when a value was not reported.
 *
 * @public
 */
export interface EvalUsage {
  /** `total_cost_usd` reported by the harness binary. */
  readonly costUsd: number;
  /** Wall-clock `duration_ms` of the run. */
  readonly durationMs: number;
  /** Fresh (uncached) input tokens, billed at full input price. */
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Tokens written to the prompt cache this run (~1.25× input price). */
  readonly cacheCreationTokens: number;
  /** Tokens served from the prompt cache this run (~0.1× input price). */
  readonly cacheReadTokens: number;
}

/**
 * What one run spent, every agent it started included, as the six-concept
 * eval's `Run` reads it. The cost and
 * the token counts are what the HARNESS reported (each `unreported`, with the
 * reason, when it wrote none, never 0); the duration is the engine's own wall
 * clock around the run, so it exists for every harness and for a run the
 * timeout killed.
 *
 * @public
 */
export interface RunUsage {
  /** `total_cost_usd` the harness reported for the run, or why it reported none. */
  readonly costUsd: Reported<number>;
  /** Wall-clock ms the engine measured around the run. */
  readonly durationMs: number;
  /**
   * Fresh (uncached) input tokens, billed at full input price, and output
   * tokens. A harness that counts only some of the run's agents leaves the
   * pair unreported.
   */
  readonly tokens: Reported<{
    readonly input: number;
    readonly output: number;
  }>;
  /**
   * Prompt-cache tokens: written this run (~1.25× input price) and served from
   * the cache (~0.1× input price).
   */
  readonly cacheTokens: Reported<{
    readonly creation: number;
    readonly read: number;
  }>;
}

/**
 * A sub-agent (`Task`) run as a nested trace: its name + the tools it used.
 *
 * @public
 */
export interface SubagentTrace {
  /** The `subagent_type` from the `Task` tool input. */
  readonly name: string;
  /** The tools the subagent invoked (events tagged with the Task's id). */
  readonly toolCalls: readonly ToolCall[];
  /**
   * The subagent's RETURNED text, in its own words: what the orchestrator
   * receives back, without the frame a harness writes around it. This is where a `result()` contract's `testbud:ok`/`testbud:err`
   * block lands, so `subagent(name, [output(/testbud:ok/)])` can assert the typed
   * outcome. A subagent started in the background returns later than its
   * dispatch's result, and this is that later text, never the launch receipt.
   */
  readonly output: string;
  /**
   * Set when the run's output does not hold what the subagent returned (it was
   * stopped, it failed, it wrote no text): `output` is then "" for that
   * reason. Absent: `output` is what it returned.
   */
  readonly outputNotCaptured?: NotCaptured;
}

/**
 * The observable record of ONE run — the unified shape produced by BOTH testing
 * tiers: `runHarnessTest`'s result and a real-model run (`parsedRun`)
 * both satisfy it. That's what lets one check (`check.tool`, `check.skill`,
 * `check.hook`, …) evaluate over either: `assertChecks` asserting on one run,
 * a rate scoring the same check over many.
 *
 * @public
 */
export interface Trace {
  readonly "~unconstructible": never;
  /**
   * The tools the agent invoked, each paired with its result — parsed from the
   * transcript, which both tiers always capture. Lets a test assert on the
   * agent's *actions* (skills, MCP tools, subagents) instead of grepping stdout.
   */
  readonly toolCalls: readonly ToolCall[];
  /**
   * Which hooks fired, each with its decision, as the ADAPTER can tell from
   * capability facts of the run — narrow on `observable` before reading
   * `fired`. A run whose hooks the adapter cannot observe says so, and never
   * reads as "none fired".
   */
  readonly hooks: HookFacts;
  /** The agent's final answer text (the terminal `result` event), or "". */
  readonly output: string;
  /**
   * Set when `output` was not captured: it is "" for that reason, and a check
   * that reads it cannot tell. A subagent's trace carries it
   * (`SubagentTrace.outputNotCaptured`).
   */
  readonly outputNotCaptured?: NotCaptured;
  /**
   * Every reply the agent ended a turn with, in order — the `output` is only
   * the last. A run a Stop hook continued has two, and anything the first one
   * printed (a status footer) shows only here. Text the agent writes before a
   * tool call is narration, not a reply. Not observable when the harness's run
   * output does not tell replies apart, so a reply check says "cannot tell"
   * rather than "no reply matched".
   */
  readonly replies: Facts<string>;
  /**
   * The requests the model received, captured by the scripted mock — each with
   * its `system` prompt and `messages`, flattened to text. Lets a test assert
   * what actually reached the model (a SessionStart hook's injected context, a
   * slash command's expansion), not just that a hook fired. **Harness tier
   * only**: the mock sees the requests, so this is populated by `runHarnessTest`;
   * the eval tier drives the real API and records none, so reading it there
   * throws `CannotTellError`.
   */
  readonly modelRequests: readonly ModelRequest[];
  /**
   * Number of model turns. Reading it throws `CannotTellError` on a run whose
   * harness reported no count, and on a subagent's trace.
   */
  readonly turns: number;
  /**
   * Sub-agent (`Task`) runs as nested traces, keyed by `subagent_type`. A
   * subagent runs its own session; CC tags its events with `parent_tool_use_id`
   * (= the `Task` tool call) so its tool calls are recovered into a sub-trace
   * here, lettng a test assert what the subagent DID (not just that `Task` fired).
   * Empty unless the stream was captured / the harness emits subagent events.
   */
  readonly subagents?: readonly SubagentTrace[];
  /**
   * Every invocation of a tool stub during the run, in order — including calls a
   * script the agent ran made itself (`execFile(gh, …)`), which never appear as
   * a tool call. Each says which rule answered it, or that none did. Absent when
   * the run had no stubs (eval tier: `stubs` on the spec).
   */
  readonly stubCalls?: readonly StubCall[];
  /**
   * Which skills fired, as the ADAPTER that parsed the run can tell — the fact
   * `skill(id)` reads, so the check asks the harness instead of knowing which
   * tool one harness activates skills through. Absent on a trace built by hand
   * or by a runner older than the field; `skill()` then reads `toolCalls` the
   * way it always did.
   */
  readonly skills?: SkillFacts;
  /**
   * Final contents of a file under the working dir, or null if absent. A path
   * that is there and cannot be read (a directory, no permission) throws the
   * disk's error; `check.writes` then cannot tell.
   */
  file(path: string): string | null;
}

/**
 * The raw output of one start of the agent: its exit code + captured streams.
 *
 * @public
 */
export interface RunOut {
  /** The exit code; -1 when a signal ended the process (there was no code). */
  code: number;
  stdout: string;
  /** Captured stderr, when the runner provides it (used for rate-limit detection). */
  stderr?: string;
  /** The signal that ended the process (`SIGKILL`), when one did. */
  signal?: string;
  /** True when the runner killed the process because `timeoutMs` ran out. */
  timedOut?: boolean;
  /**
   * Set when the process never started: its binary was not found or could
   * not be run, the sandbox did not launch it, or the runner refused before
   * starting it. The run is lost as `not-started` whatever `code` says.
   * `code` is the spawn error's code (`ENOENT`, `E2BIG`) when a spawn failed:
   * `ENOENT` and `EACCES` (and no code) stop the eval, `E2BIG` stops only the
   * case, any other code loses this one run.
   */
  readonly experimental_notStarted?: {
    readonly why: string;
    readonly code?: string;
  };
}

/**
 * The arguments of one start of the agent, handed to an {@link AgentRunner}.
 *
 * A minor release may add optional fields. testbud sends a new one only to an
 * adapter that declares it can honour it, so a runner may ignore a field it
 * does not know. A runner that wraps another one must pass on the whole
 * object: a field it drops is one the inner runner's adapter still claims.
 *
 * @public
 */
export interface AgentRunArgs {
  readonly task: string;
  readonly cwd: string;
  /**
   * The model the run starts on; absent where the harness picks its own, and
   * a runner then names none.
   */
  readonly model?: string;
  /**
   * Reasoning-budget level for the run (`claude --effort`). Part of the
   * MEASUREMENT, not a run knob: it changes the model's output distribution, not
   * the sample size — so it lives on the spec next to `model` (never an env),
   * and it is hashed into both the cache key and the eval lock. Deliberately
   * `string | number` rather than a literal union: the binary accepts an alias
   * map, is case-insensitive, and takes an integer budget, and its own valid set
   * MOVED between builds (2.1.42 had no `xhigh`, 2.1.257 does) — a hard-coded
   * union would reject a valid level after any upstream addition. A wrong value
   * is caught at RUNTIME instead, by `effortRejection`, which is what the
   * binary actually tells us. Omit for the harness default.
   */
  readonly effort?: string | number;
  /**
   * The built-in tools that exist in the run (`claude --tools`); an empty list
   * leaves none. Absent: every tool the harness has. A runner that cannot limit
   * them must refuse a run that sets it.
   */
  readonly availableTools?: readonly string[];
  /**
   * The tools the run approves in advance (`claude --allowedTools`); an empty
   * list approves none. It never limits which tools exist. Absent where the
   * harness picks its own.
   */
  readonly allowedTools?: readonly string[];
  /**
   * The permission mode the run must start in (`claude --permission-mode`).
   * Absent when nobody named one: the runner then names none, and the harness
   * starts in the mode its settings say, else its own default. A runner that
   * cannot set a mode must refuse a run that sets it.
   */
  readonly permissionMode?: string;
  /**
   * When true, the run has no tool at all and accepts no edit: on Claude Code,
   * `--tools ""`, `--strict-mcp-config` and `--permission-mode dontAsk`, and
   * `availableTools`, `allowedTools` and `permissionMode` are ignored. An empty `availableTools`
   * leaves the tools of the MCP servers the run configures. Set by the judge
   * turn, which reads untrusted agent output. A runner that cannot remove every tool must
   * refuse a run that sets it rather than run with tools.
   *
   * @experimental The shape may change.
   */
  readonly experimental_noTools?: true;
  /**
   * A settings file the run reads as its flag layer (`claude --settings`), or
   * absent for none. Written beside the trial's copies, never into a HOME.
   */
  readonly settingsFile?: string;
  /**
   * The extension directories the run loads (`claude --plugin-dir`, once per
   * dir), each a copy the eval laid out for this trial. Absent or empty: none.
   */
  readonly pluginDirs?: readonly string[];
  readonly timeoutMs: number;
  /**
   * Fires when the eval no longer needs this run: another trial failed, or the
   * run was cancelled. A runner should stop its agent when it fires — the built-in
   * one kills the process — because a run nobody will read still spends. Optional,
   * so a runner that ignores it stays valid; it then runs to its own `timeoutMs`.
   */
  readonly signal?: AbortSignal;
  /**
   * The most this one start of the agent may spend, in USD, handed to the
   * harness as its own cap (`claude --max-budget-usd`). Set by an eval's `maxCostUsd`
   * to the budget still unspent and unreserved, so a run that would cross the
   * ceiling ends itself with a cost report instead of being killed without one.
   */
  readonly maxBudgetUsd?: number;
  /** Extra env layered over `process.env` for this run. */
  readonly env?: Record<string, string>;
  /**
   * When true, `env` is the COMPLETE spawn environment (an ephemeral run env from
   * `ephemeralRunEnv`) — the runner does NOT prepend `process.env`, so the
   * real `$HOME` / secrets are scrubbed. Default false: `env` is an overlay over
   * `process.env` (the byte-identical-to-today path). Set only by an ephemeral `env`.
   */
  readonly replaceEnv?: boolean;
}

/**
 * Starts the agent once and returns its raw output. One run may start it more
 * than once. The default (`spawnAgent`)
 * drives the real `claude` CLI; the runners take one explicitly, so the eval
 * orchestration is testable without a model (pass a fake returning canned
 * stream-json) and a custom runtime can be plugged in.
 *
 * @public
 */
export interface AgentRunner {
  (args: AgentRunArgs): Promise<RunOut>;
  /**
   * Why this runner would start nothing on this machine, read from `env`, or
   * undefined. Asked before an eval's first run, so an eval on several
   * `targets` is refused before one of them spends. Absent: such a refusal is
   * met at the first run.
   */
  readonly refusal?: (
    env: Readonly<Record<string, string | undefined>>,
  ) => string | undefined;
}

/**
 * The model ids a harness's own output says answered a run's main-agent
 * turns: what served the run, as distinct from what the run asked for.
 *
 * `answered` is every distinct id, in the order the run first printed it;
 * two ids mean the run was answered by two models. `asked` is the id the
 * harness printed for what it set out to use, kept for display only: it is
 * the request's spelling (an alias resolved, an undated id, a cloud
 * provider's id) and the answer's spelling may differ from it with no
 * substitution (a dated snapshot, a bare id), so testbud never compares the
 * two.
 *
 * @experimental A parser reports it as `experimental_servedModel`; the shape may change.
 * @beta
 */
export interface ServedModel {
  /** The id the harness printed for what it set out to use, when it printed one. */
  readonly asked?: ServedId;
  /** Every distinct id that answered a main-agent turn, first-seen order. */
  readonly answered: readonly [ServedId, ...ServedId[]];
}

/**
 * One model id a harness printed for a run. An object, not a bare string,
 * so a later field (the turn or subagent it came from, the provider) is an
 * optional addition rather than a new shape.
 *
 * @beta
 */
export interface ServedId {
  /** The id as the harness printed it. */
  readonly model: string;
}

/**
 * What a harness's own output says the run started with, as distinct from what
 * the run asked for: testbud compares the two, and a run that started with
 * something else is a setup failure, never a score. A field is present only
 * when the harness printed it.
 *
 * @experimental A parser reports it as `experimental_startedWith`; the shape may change.
 * @beta
 */
export interface StartedWith {
  /** Every tool the harness offered the agent, MCP tools included, as it prints each name. */
  readonly tools?: readonly string[];
  /** The permission mode the run started in, as the harness prints it. */
  readonly permissionMode?: string;
}

/**
 * Why a run's output holds no record of one thing
 * (`ParsedModelRun.toolCallsNotCaptured`, `subagentsNotCaptured`,
 * `SubagentTrace.outputNotCaptured`).
 *
 * @public
 */
export interface NotCaptured {
  readonly why: string;
}

/**
 * The harness-specific half of a run trace: how a real model's raw stdout maps
 * to the common fields. Claude Code's `parseClaudeRun` reads its stream-json; a
 * second harness (Codex) supplies its own parser of `codex exec --json` JSONL, so
 * the eval tier isn't bound to Claude's format.
 * The non-harness fields (cwd/exitCode/stdout/file/sh) stay in `makeContext`.
 *
 * It covers ONE START of the agent, the output it was given, and not a whole
 * run: one run may start the agent more than once.
 *
 * TWO SHAPES ARE ACCEPTED for the run's turn count and spend, so a parser
 * written before they could say "not reported" keeps compiling and keeps its
 * meaning: `turns` as a plain number (reported) and `usage` as
 * {@link EvalUsage} plus `costObserved`, or each as a {@link Reported} fact.
 * testbud normalises the result once, where it reads a parser's output.
 *
 * @public
 */
export interface ParsedModelRun {
  /**
   * The model turns the harness reported for this start of the agent, or why
   * it reported none. A plain number is read as reported.
   */
  readonly turns: number | Reported<number>;
  readonly output: string;
  readonly toolCalls: ToolCall[];
  /**
   * Set when the output captured no tool call at all (a run that was not
   * streamed): `toolCalls` is then empty for that reason, never because the
   * agent used none. Absent: `toolCalls` is what the run did.
   */
  readonly toolCallsNotCaptured?: NotCaptured;
  readonly hooks: HookFacts;
  /** Each subagent the run's own agent started, as a nested trace. */
  readonly subagents: SubagentTrace[];
  /**
   * Set when this parser cannot read subagents from the harness's output:
   * `subagents` is then empty for that reason, never because none ran, and
   * must be empty. Absent: `subagents` is what the run started.
   */
  readonly subagentsNotCaptured?: NotCaptured;
  /** Every reply, in order, as this harness can tell them apart. */
  readonly replies: Facts<string>;
  /** Which skills fired, as this harness can tell (see `SkillFacts`). */
  readonly skills?: SkillFacts;
  /**
   * What the harness reported for this start of the agent. When the start
   * resumed a session, the cost may be the whole session's so far: give the
   * number the harness printed. The duration is not read: the
   * engine times the run itself (see {@link RunUsage}). The {@link EvalUsage}
   * form reads every count as reported, its cost too unless `costObserved` is
   * false.
   */
  readonly usage: EvalUsage | Omit<RunUsage, "durationMs">;
  /**
   * For the {@link EvalUsage} form: whether the start reported what it cost.
   * False when the harness wrote no cost (a run killed before its final
   * `result`, or a harness that reports no USD): `usage.costUsd` is then read
   * as unreported, not as 0 spent. Absent means true.
   */
  readonly costObserved?: boolean;
  /**
   * The model ids that answered the run's main-agent turns, or why the
   * harness's output names none (see {@link ServedModel}). Absent reads as
   * unreported.
   *
   * @experimental The shape may change.
   */
  readonly experimental_servedModel?: Reported<ServedModel>;
  /**
   * What the harness's output says the run started with, or why it does not
   * say (see {@link StartedWith}). Absent reads as unreported, and nothing is
   * then compared with what the run asked for.
   *
   * @experimental The shape may change.
   */
  readonly experimental_startedWith?: Reported<StartedWith>;
}

/**
 * A parser's result after the one normalisation testbud applies where it
 * reads it: the turn count and the spend each a {@link Reported} fact. What
 * every internal reader takes; a built-in driver's public `parse` returns the
 * plain {@link PlainParsedModelRun} and carries this richer read beside it.
 *
 * @beta
 */
export type ReportedModelRun = Omit<
  ParsedModelRun,
  "turns" | "usage" | "costObserved"
> & {
  readonly turns: Reported<number>;
  readonly usage: Omit<RunUsage, "durationMs">;
};

/**
 * A parser's result in the plain-number spelling: `turns` a number and
 * `usage` an {@link EvalUsage}, 0 where nothing was reported and
 * `costObserved` false when the cost was not. What a built-in driver's public
 * `parse` returns, so an adapter that wraps one reads the fields it was
 * written against.
 *
 * @public
 */
export interface PlainParsedModelRun extends ParsedModelRun {
  /** The model turns the harness reported; 0 when it reported none. */
  readonly turns: number;
  /** The spend as reported, 0 per field the harness did not report. */
  readonly usage: EvalUsage;
}

/**
 * A harness's parser from a real model run's raw output to the common run
 * fields. Supply one when adding a harness to the eval tier; the built-in
 * adapters already provide theirs.
 *
 * @public
 */
export type ModelOutputParser = (out: RunOut) => ParsedModelRun;

/**
 * An eval-tier transport: how to RUN a real harness turn and PARSE its output.
 * Each harness supplies its own through its adapter's `liveDriver()`. `runError` lets the loop drop an
 * errored/rate-limited turn instead of scoring it as a miss; a run the timeout
 * killed or that exited non-zero is dropped without asking it.
 *
 * @public
 */
export interface EvalDriver {
  readonly runner: AgentRunner;
  readonly parse: ModelOutputParser;
  /**
   * Name why a run that exited 0 still errored (a rate limit, an error event),
   * so the trial is dropped instead of scored as a miss; `null` for a clean run.
   * It can only ADD a reason: a run the timeout killed or that exited non-zero
   * is lost before this is asked, so returning `null` never makes it evidence.
   */
  readonly runError?: (out: RunOut) => string | null;
  /**
   * Why this run is lost, as a cause testbud acts on, or null for no
   * opinion. Asked on every run that started, lost or not: it can name the
   * cause of a run that exited non-zero (a rate limit, a setup failure) and
   * add a loss to one that exited 0, and it can never make a lost run
   * evidence. `rate-limited` and `setup-failed` stop the eval: return them
   * only for a cause every later run would meet. `subagents-cut` says the
   * harness stopped a background subagent before it finished. A throw loses the run as a
   * `harness-error`. When it has no opinion on a run that exited 0, `runError`
   * is still asked, so a driver that overrides only `runError` keeps it.
   */
  readonly experimental_runLoss?: (out: Readonly<RunOut>) => {
    readonly kind:
      | "rate-limited"
      | "setup-failed"
      | "harness-error"
      | "subagents-cut";
    readonly why: string;
  } | null;
  /**
   * The harness this driver runs (e.g. the adapter's `name`). Folded into a
   * trigger-rate eval's LOCK hash so a report recorded on one harness is marked
   * STALE if the eval is later switched to another (a different harness can fire a
   * skill differently). Optional for back-compat — absent defaults to the
   * default harness, so an existing single-harness lock is unaffected.
   */
  readonly harness?: string;
  /**
   * When set, this driver's trigger-rate number is EXPERIMENTAL and not
   * validated — the string is the human caveat explaining why (e.g. Codex has no
   * skill-selection event, so firing is inferred from a SKILL.md read, which can
   * be wrong in both directions). Absent = supported/trustworthy (the default).
   * `measureTriggerRate` copies it onto the report and warns; the formatter
   * prints it. Precision-first: never let a possibly-wrong number read as a
   * measurement.
   *
   * The same fact as `HarnessLiveDriver.firing` (`./live-driver.js`), which is
   * the typed form the measurement tiers branch on; `adapter-contract.test.ts`
   * asserts the two agree on every adapter.
   */
  readonly experimental?: string;
}

/**
 * A built-in eval driver: its `parse` returns the plain-number spelling
 * ({@link PlainParsedModelRun}); testbud's own engine reads the run through a
 * richer parse that says what the harness did not report.
 *
 * @public
 */
export interface BuiltInEvalDriver extends EvalDriver {
  /** The run's fields in the plain spelling an adapter that wraps it reads. */
  readonly parse: (out: Readonly<RunOut>) => PlainParsedModelRun;
}
