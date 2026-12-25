/**
 * HarnessTestDriver — the seam that makes the pillar-2 deterministic runner
 * (`runHarnessTest`) adapter-driven instead of hard-wired to Claude Code.
 *
 * Each harness (Claude Code, Codex, …) brings a driver that knows how to: build
 * the non-interactive argv for its binary, start its scripted mock model, and
 * parse its stdout into the unified `Trace` fields. The runner stays
 * harness-agnostic — it spawns `driver.runtime.agentBinary`, points it at the
 * mock via `driver.runtime.wireMock(url)`, and assembles the result through
 * `driver.parseRun`. A `HarnessAdapter` carries its driver as
 * `harnessTestDriver`, so the runner never imports a sibling adapter.
 *
 * The shared trace shapes (`ModelTurn`/`ModelRequest`/`ToolCall`/`HookFire`)
 * live here in core so BOTH the adapters and the runner can reference them
 * without a cross-adapter import. `testbud/harness/claude-code` re-exports
 * `ModelTurn`/`ModelRequest` for back-compat.
 */
import type { CallOutcome } from "./call-outcome.js";
import type { StartedWith } from "./eval-driver.js";
import type { SharedHarnessOptions } from "./harness-value.js";
import type { Reported } from "./reported.js";
import type { HarnessRuntime } from "./runtime.js";

/**
 * One scripted assistant turn: a final text answer, or a tool call. The common
 * shape both harness mocks consume — the Anthropic Messages mock
 * (`src/mock-model.ts`) and the OpenAI Responses mock
 * (`src/adapters/codex/mock-model.ts`). A tool is named in the harness
 * dialect's vocabulary (`Bash` on Claude Code, `shell` on Codex).
 *
 * @public
 */
export interface ModelTurn {
  /** Final text answer (stops the turn). */
  readonly text?: string;
  /** A tool to invoke, e.g. "Bash" | "Write" | "Edit". */
  readonly tool?: string;
  /** The tool input, e.g. `{ file_path, content }` or `{ command }`. */
  readonly input?: Record<string, unknown>;
}

/**
 * One model request the scripted mock received, flattened to text for
 * assertions — the seam that lets a harness test prove what reached the model
 * (a SessionStart hook's injected context, a slash command's expansion), not
 * just that a hook fired.
 *
 * @public
 */
export interface ModelRequest {
  /** The system prompt, flattened to text (string or text-block array). */
  readonly system: string;
  /** The conversation messages, each flattened to `{ role, text }`. */
  readonly messages: readonly {
    readonly role: string;
    readonly text: string;
  }[];
  /**
   * `true` when the agent CLI made this call for its OWN bookkeeping rather than
   * to advance the agent loop — a SIDE-CHANNEL call.
   *
   * MEASURED on Claude Code 2.1.228: a `post_turn_summary` classifier (it decides
   * whether to push the user a phone notification) runs on every turn, on the
   * user's own credential, and it declares NO tools. The mock does not let such a
   * request consume a script entry — see `isMainLoopRequest` in `mock-model.ts`.
   */
  readonly sideChannel?: boolean;
  /**
   * The names of the tools this request OFFERED the model, in the order it
   * listed them. Absent when the mock could not read a tool list off the
   * request, which is not the same as an empty offer.
   */
  readonly tools?: readonly string[];
}

/**
 * A tool the agent invoked, paired with its result (transcript mode only).
 *
 * @public
 */
export interface ToolCall {
  readonly name: string;
  readonly input: unknown;
  /** The tool_result text ("" if none / not captured). */
  readonly resultText: string;
  /** What became of the call: it ran, failed, was refused, or the harness did not say. */
  readonly outcome: CallOutcome;
  /**
   * The shell command text, when this call ran a shell command — a fact the
   * ADAPTER fills while parsing the run, so a harness-neutral check (`runs()`)
   * never has to know which tool a harness shells out through. Claude Code: the
   * `Bash` tool's `input.command`. Codex: a `command_execution` item's
   * `command`. Absent for every other call, and for a call recorded by a parser
   * that does not know this field.
   *
   * @public
   */
  readonly shell?: string;
  /**
   * The server and the tool, when this call ran an MCP tool: a fact the ADAPTER
   * fills, like `shell`, so `check.mcp()` never has to know how a harness joins
   * the two into one name. Each is spelled as it stands in that name. Absent for
   * every other call, and for a call recorded by a parser that does not know
   * this field.
   *
   * @public
   */
  readonly mcp?: { readonly server: string; readonly tool: string };
}

/**
 * One skill activation the adapter observed in a run.
 *
 * @public
 */
export interface SkillFire {
  /**
   * The skill. In an eval's run: the name its author gave it, whatever the
   * harness, and `<plugin>:<skill>` only where two of the run's skills share
   * the name. Elsewhere, as the harness names it: Claude Code's
   * `<plugin>:<skill>` (or the bare name for a loose skill), Codex's directory
   * name. An adapter's parser writes the harness's own spelling.
   */
  readonly id: string;
  /** The plugin that carries the skill, where testbud installed it for the run. */
  readonly plugin?: string;
  /** What became of the activation. Only a `succeeded` one is a fire. */
  readonly outcome: CallOutcome;
  /** The activation's result text ("" when none was captured). */
  readonly resultText: string;
}

/**
 * Which skills fired in a run — as the ADAPTER that parsed it can tell.
 *
 * Two different answers, kept apart by the type (make-the-distinction-a-type):
 * "this harness saw no skill fire" and "this harness cannot see skills fire in
 * this run" must never print the same, or a run that recorded nothing reads as
 * a skill that did not trigger.
 *
 * - `observable: true` — `fired` lists every activation seen, possibly none.
 *   `inferred`, when present, says the list was deduced rather than read off
 *   a skill-selection event (Codex: a read of the skill's `SKILL.md`), which
 *   can be wrong in both directions; `caveat` is the sentence to print.
 * - `observable: false` — the adapter cannot tell; `harness` names it and `why`
 *   says what is missing (a run that was not streamed, a harness tier that
 *   captures no commands).
 *
 * The two arms are fixed.
 *
 * @public
 */
export type SkillFacts =
  | {
      readonly observable: true;
      readonly fired: readonly SkillFire[];
      readonly inferred?: { readonly caveat: string };
    }
  | {
      readonly observable: false;
      readonly harness: string;
      readonly why: string;
    };

/**
 * A hook's exit code, as the harness reported it. Claude Code reports one per
 * hook; Codex prints only the event and its outcome, so its code is
 * `{ reported: false }` — never a made-up 0.
 *
 * @public
 */
export type HookExit =
  | { readonly reported: true; readonly code: number }
  | { readonly reported: false };

/**
 * A hook invocation observed during the run, recorded (not inferred) from the
 * harness's own report — so a test can assert which hook fired and whether it
 * blocked.
 *
 * @public
 */
export interface HookFire {
  /** The hook label, e.g. `"PreToolUse:Edit"` (`Event:Matcher`); the event when the harness reports no label. */
  readonly name: string;
  /** The hook event, e.g. `"PreToolUse"`, `"PostToolUse"`, `"Stop"`. */
  readonly event: string;
  /** The hook process exit code, when the harness reports one. */
  readonly exit: HookExit;
  /**
   * Whether the hook STOPPED the action: it exited with the protocol's block
   * code (2), printed a deny decision or halted the turn, on an event that
   * honours that mechanism (on `PostToolUse` the tool already ran, so exit 2 is
   * feedback, not a block). A hook that crashed (exit 1, a missing script's 127)
   * let the action run, so it is not blocked.
   */
  readonly blocked: boolean;
  /** What the hook printed (its block reason / diagnostic), or "". */
  readonly output: string;
}

/**
 * A hook the project copy registers, from the one parse of its hook blocks:
 * the candidates for a fire, since neither harness reports a hook's source.
 *
 * @public
 */
export interface DeclaredHook {
  readonly event: string;
  /** The command line the block registers. */
  readonly source: string;
}

/**
 * Which hooks fired in a run — as the ADAPTER can tell from capability facts
 * of THAT run (the flag it passed, the init it saw, the binary's version),
 * never from whether any hook event appeared. A run whose hooks never loaded
 * must not read as "none fired".
 *
 * - `observable: true` — `fired` is every hook the harness reported, possibly
 *   none: an empty list means none fired.
 * - `observable: false` — the adapter cannot tell; `harness` names it and `why`
 *   says what is missing.
 *
 * `declared` is on both arms: what the copy registers, whatever was seen.
 * The two arms are fixed.
 *
 * @public
 */
export type HookFacts =
  | {
      readonly observable: true;
      readonly declared: readonly DeclaredHook[];
      readonly fired: readonly HookFire[];
    }
  | {
      readonly observable: false;
      readonly declared: readonly DeclaredHook[];
      readonly harness: string;
      readonly why: string;
    };

/**
 * One observable-or-not fact. An older binary that lacks one field makes THAT
 * field unobservable, never an empty list. The two arms are fixed.
 *
 * @public
 */
export type Facts<T> =
  | { readonly observable: true; readonly items: readonly T[] }
  | {
      readonly observable: false;
      readonly harness: string;
      readonly why: string;
    };

/**
 * What the harness reports it LOADED for the run, one fact per field.
 *
 * @public
 */
export interface LoadFacts {
  readonly plugins: Facts<{ readonly name: string; readonly path: string }>;
  readonly skills: Facts<string>;
  readonly agents: Facts<string>;
}

/**
 * The run facts an adapter reads hook observability from: its own output, the
 * version its `versionCheck` accepted, and the hooks the copy declares.
 *
 * @public
 */
export interface HookSignals {
  readonly stdout: string;
  readonly stderr: string;
  /** The version `runtime.versionCheck` returned `ok` for. */
  readonly version: string;
  readonly declared: readonly DeclaredHook[];
}

/**
 * A file reader rooted at one directory: the text at a relative path, or undefined.
 *
 * @public
 */
export type FileRead = (relPath: string) => string | undefined;

/**
 * The options of the harness value a run was given, as its driver reads them:
 * the shared ones by their names, and the adapter's own beside them, each
 * already checked by the reader the adapter declared for it. An option that
 * was not given is absent, and the driver then applies its own default.
 *
 * A driver delivers every option its adapter offers, or refuses the run: an
 * option it leaves unread would let a test pass over a run that was not the
 * one asked for. `outputStyle` is the one the runner delivers itself, as a
 * file in the project and a selection merged into `userSettings`, so it is
 * never here.
 *
 * @public
 */
export interface HarnessRunOptions extends Omit<
  SharedHarnessOptions,
  "outputStyle"
> {
  /** An option of the adapter's own, as its reader returned it. */
  readonly [option: string]: unknown;
}

/**
 * The world one harness-test run gets, laid out by the runner before the
 * adapter is asked to prepare it. Every path is absolute; HOME sits BESIDE the
 * project copy, never inside it.
 *
 * @public
 */
export interface HarnessWorld {
  /** The run's own directory: the project copy, HOME and extension snapshots are under it. */
  readonly runDir: string;
  /** The project copy: the agent's working directory. */
  readonly projectDir: string;
  /** The throwaway HOME, beside the copy. */
  readonly homeDir: string;
  /** Each extension's snapshot, in the order the spec listed it. */
  readonly extensions: readonly {
    readonly kind: string;
    readonly dir: string;
  }[];
  /** The harness's options for this run: `userSettings` goes into the throwaway HOME. */
  readonly options: HarnessRunOptions;
  /** The name to give the generated plugin that holds a run's loose skills. */
  readonly skillsNamespace: string;
}

/**
 * One file an adapter writes to prepare a world (`PreparedWorld.writes`).
 *
 * @public
 */
export interface WorldWrite {
  /** Under the run dir. */
  readonly path: string;
  readonly text: string;
}

/**
 * How an adapter prepares a world: the files it writes (under the run dir
 * only), and the env the agent runs with — or a refusal, as data, so a
 * harness-specific refusal never needs a word in core.
 *
 * @public
 */
export type PreparedWorld =
  | {
      readonly kind: "ready";
      readonly writes: readonly WorldWrite[];
      readonly env: Readonly<Record<string, string>>;
    }
  | {
      readonly kind: "adapter-refused";
      readonly harness: string;
      readonly why: string;
      readonly cure: string;
    };

/**
 * What came of {@link HarnessTestDriver.installExtensions}: the extensions are
 * where the harness reads them, or the refusal, as data.
 *
 * @public
 */
export type ExtensionInstall =
  | { readonly kind: "ready" }
  | Extract<PreparedWorld, { readonly kind: "adapter-refused" }>;

/**
 * A running scripted mock model: the URL to point the binary at + the record.
 *
 * @public
 */
export interface HarnessMockHandle {
  /** Base URL the spawned binary is pointed at. */
  readonly url: string;
  /** Every request the mock received, flattened for assertions, in order. */
  readonly requests: readonly ModelRequest[];
  /**
   * Number of SCRIPT turns served so far — i.e. main-loop requests. A
   * side-channel request ({@link ModelRequest.sideChannel}) is answered without
   * touching the script and is NOT counted here, so this stays the agent's turn
   * count rather than the CLI's HTTP-call count.
   */
  readonly count: number;
  /** Side-channel requests answered so far (never script-consuming). */
  readonly sideChannelCount?: number;
  /**
   * The tool calls the agent made, read off what it sent the mock rather than
   * off its output: each scripted call joined with the result the agent
   * reported for it. For a harness whose output does not carry its tool calls
   * (one that prints a call only as prose, or leaves out a call a hook
   * blocked). When present the run reports these, and the driver's
   * `parseRun` returns none; absent, `parseRun` reads them off the output.
   */
  readonly toolCalls?: readonly ToolCall[];
  /**
   * What the agent loaded, read off what it sent the mock: for a harness whose
   * output carries no load list. When present the run reports these instead of
   * `parseRun`'s.
   */
  readonly loaded?: LoadFacts;
  /** Stop the mock server. */
  close(): void | Promise<void>;
}

/**
 * The facts a driver needs to build the non-interactive argv for one run.
 *
 * @public
 */
export interface HarnessDriverContext {
  /** The user prompt. */
  readonly prompt: string;
  /** The temp working dir the binary runs in. */
  readonly cwd: string;
  /** The run's own directory, where `prepareWorld` put the files the argv names. */
  readonly runDir: string;
  /** The harness's options for this run (see {@link HarnessRunOptions}). */
  readonly options: HarnessRunOptions;
  /** The extension snapshots to load for this run. */
  readonly extensions: readonly {
    readonly kind: string;
    readonly dir: string;
  }[];
  /**
   * The mock-wiring args from `runtime.wireMock(url).args` — the flags that
   * point the binary at the mock model. The DRIVER inserts them at the correct
   * argv position (for Codex they MUST follow `exec`; for env-only harnesses
   * like Claude Code this is empty). Passed in (not prepended by the runner)
   * because only the driver knows its argv structure.
   */
  readonly mockArgs: readonly string[];
}

/**
 * A harness's stdout parsed into the unified `Trace` fields.
 *
 * @public
 */
export interface ParsedRun {
  /** Number of model turns, if the stdout reports it (else taken from the mock). */
  readonly turns?: number;
  readonly toolCalls: readonly ToolCall[];
  /** The agent's final answer text, or "". */
  readonly output: string;
  /** Every reply the agent ended a turn with, as this harness can tell them apart. */
  readonly replies: Facts<string>;
  /** Which skills fired, as this harness can tell (see {@link SkillFacts}). */
  readonly skills?: SkillFacts;
  /** What the harness reports it loaded (see {@link LoadFacts}). */
  readonly loaded: LoadFacts;
  /**
   * What the harness's output says the run started with, or why it does not
   * say. Compared with the `tools` and `permissionMode` the run asked for: a
   * difference fails the test. Absent reads as unreported.
   *
   * @experimental The shape may change.
   */
  readonly experimental_startedWith?: Reported<StartedWith>;
}

/**
 * What a harness brings so `runHarnessTest` can drive it. Implemented in each
 * adapter (`claudeCodeDriver`, `codexDriver`) and carried on the
 * `HarnessAdapter` as `harnessTestDriver`.
 *
 * @public
 */
export interface HarnessTestDriver {
  /** The transport (binary to spawn + how to reach the mock via `wireMock`). */
  readonly runtime: HarnessRuntime;
  /** The non-interactive argv for one run. Pure, so it's unit-tested. */
  buildArgs(ctx: HarnessDriverContext): readonly string[];
  /** Start this harness's scripted mock for the given turn script. */
  startMock(script: readonly ModelTurn[]): Promise<HarnessMockHandle>;
  /** Parse the harness's stdout into the unified trace fields. */
  parseRun(stdout: string): ParsedRun;
  /**
   * Which hooks fired, from capability facts of the run (see {@link HookFacts}).
   * Pure.
   */
  observeHooks(signals: HookSignals): HookFacts;
  /**
   * The files and env this harness needs so the run loads the project copy and
   * only it: trust for the copy, the throwaway HOME's user layer. Pure: the
   * runner writes `writes`.
   */
  prepareWorld(world: HarnessWorld): PreparedWorld;
  /**
   * Put the run's extensions into the project copy, for a harness that has no
   * flag to load one from its own dir ({@link HarnessDriverContext.extensions}).
   * It never overwrites a file of the copy: a clash is refused.
   */
  installExtensions?(world: HarnessWorld): ExtensionInstall;
  /**
   * The extensions the project copy DECLARES (enables) that none of the
   * delivered snapshots provides — each would silently not load in a clean
   * HOME. Pure over the two readers.
   */
  declaredExtensions(
    project: FileRead,
    delivered: readonly FileRead[],
  ): readonly string[];
  /** Whether the agent binary is available on PATH. */
  available(): boolean;
}
