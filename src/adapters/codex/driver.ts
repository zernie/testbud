/**
 * codexDriver — the Codex `HarnessTestDriver`. Lets the adapter-driven
 * `runHarnessTest` drive real `codex exec` against the proven OpenAI-Responses
 * mock (`startCodexMock`), keylessly, via the `wireMock` flag recipe in
 * `runtime.ts`. The Codex-side analogue of `claudeCodeDriver`.
 *
 * Scope: pillar-2 deterministic harness testing — codex's non-interactive
 * `exec` runs the scripted mock to completion in plain mode, so the final
 * assistant text lands in `parseRun().output` and the hook status lines land on
 * stderr, where `observeHooks` reads them (`./harness-world.ts`). Plain mode
 * prints a tool call only as prose, so the calls come from the mock: each
 * scripted call joined with the result codex sent back for it
 * (`HarnessMockHandle.toolCalls`, built in `./tool-turns.ts`). `--json` is
 * not the way to them: measured on 0.153.0, it prints no hook status lines and
 * no item for a call a PreToolUse hook blocked.
 */
import { spawnSync } from "node:child_process";

import type {
  ExtensionInstall,
  HarnessDriverContext,
  HarnessWorld,
  ModelRequest,
  ModelTurn,
  ParsedRun,
} from "../../core/harness-driver.js";
import type {
  HarnessMockHandle,
  HarnessTestDriver,
} from "../../entries/harness/kit.js";
import {
  declaredExtensions,
  loadFacts,
  observeHooks,
  prepareWorld,
} from "./harness-world.js";
import { installCodexSkills } from "./install-skills.io.js";
import {
  codexRunArgs,
  codexTestRefusal,
  type CodexRunOptions,
} from "./run-args.js";
import { codexRuntime } from "./runtime.js";
import {
  startCodexMock,
  type CodexRequest,
  type CodexTurn,
} from "./mock-model.js";
import { listedSkills } from "./offered-skills.js";

/** Refuse a tool list `codex exec` would ignore, so no test reads as limited by it. */
function refuseToolLists(
  ctx: Pick<HarnessDriverContext, "tools" | "allowedTools">,
): void {
  if (ctx.tools !== undefined)
    throw new Error(
      "tools is not supported for codex: it has no per-run tool availability, and a list that withheld nothing would let a test pass over a run where nothing was withheld. Drop tools, or assert on what the agent did.",
    );
  if (ctx.allowedTools !== undefined)
    throw new Error(
      "allowedTools is not supported for codex: testbud runs `codex exec` with approvals bypassed, so every call is already approved and the list would change nothing. Drop allowedTools, or assert on what the agent did.",
    );
}

/**
 * The model of a run that names none: one Codex offers its shell tool to on
 * every version, so a scripted shell call has a tool to land on.
 */
const SCRIPTED_MODEL = "gpt-5-codex";

/** The run's model, effort and settings as arguments, a model always among them. */
function scriptedRunArgs(run: CodexRunOptions): readonly string[] {
  const why = codexTestRefusal(run.settings, "settings");
  if (why !== undefined) throw new Error(`codex: ${why}`);
  const named = run.model ?? run.settings?.["model"];
  return codexRunArgs(
    named === undefined ? { ...run, model: SCRIPTED_MODEL } : run,
  );
}

/**
 * The non-interactive `codex exec` argv. The mock-wiring `-c` flags
 * (`ctx.mockArgs`, from `runtime.wireMock`) MUST follow `exec` — placed before
 * `exec` they're parsed as global flags and ignored (codex falls back to the
 * real OpenAI provider), and after the run's own settings. `--ephemeral` +
 * `--dangerously-bypass-approvals-and-sandbox` make it run unattended;
 * `--skip-git-repo-check` lets it run in a bare temp dir. The user config is
 * READ, never ignored: it is the run's throwaway `CODEX_HOME`, whose trust
 * entry is what lets the copy's hooks run (measured on 0.153.0: with
 * `--ignore-user-config` no project hook fires). `--dangerously-bypass-hook-trust`
 * runs the copy's hooks without a per-hash approval. The host's `~/.codex` is
 * out because HOME and `CODEX_HOME` are the run's own. The prompt is the
 * trailing positional.
 * `ctx.tools` and `ctx.allowedTools` are refused (throws): Codex has no per-run
 * tool list, and runs here with approvals bypassed, so neither would change
 * the run a test reports on.
 * Pure, so the arg shape is unit-tested.
 */
export function buildCodexArgs(
  ctx: HarnessDriverContext & CodexRunOptions,
): readonly string[] {
  refuseToolLists(ctx);
  return [
    "exec",
    "--skip-git-repo-check",
    "--dangerously-bypass-hook-trust",
    "--ephemeral",
    "--dangerously-bypass-approvals-and-sandbox",
    ...scriptedRunArgs(ctx),
    ...ctx.mockArgs,
    ctx.prompt,
  ];
}

/**
 * Extract the final assistant text from codex stdout. Codex `exec` prints the
 * assistant message as plain text (no `--json` here); we return the trimmed
 * stdout as the output. Its `toolCalls` are empty: plain stdout carries none,
 * and `runHarnessTest` reads them off the mock instead. Pure, so it's
 * unit-tested without spawning codex.
 *
 * @public
 */
export function parseCodexRun(stdout: string): ParsedRun {
  return {
    toolCalls: [],
    output: stdout.trim(),
    loaded: loadFacts(),
    replies: {
      observable: false,
      harness: "codex",
      why: "plain-text `codex exec` output does not mark which message ended a turn",
    },
    // Plain-text `exec` carries no command, so the fact is honestly unknown —
    // never "no skill fired". The eval tier (`--json`) observes it.
    skills: {
      observable: false,
      harness: "codex",
      why: "the harness tier runs `codex exec` without `--json`, so its output carries no command — measure skill firing on the eval tier",
    },
  };
}

/** A runner turn as a Codex mock turn: a tool call when it names a tool, else text. */
export const codexTurnOf = (t: ModelTurn): CodexTurn =>
  t.tool === undefined
    ? { text: t.text ?? "" }
    : { tool: t.tool, input: t.input ?? {} };

/* v8 ignore start -- spawns the real codex CLI; exercised by the gated
   codex-backed suite, the pure helpers above carry the testable logic. */
function codexAvailable(): boolean {
  try {
    return (
      // testbud:free-tier — availability probe; `--version` prints and exits.
      spawnSync(codexRuntime.agentBinary, ["--version"], {
        stdio: "ignore",
      }).status === 0
    );
  } catch {
    return false;
  }
}

/**
 * Codex requests carry the flattened prompt and the offered tool names; adapt
 * to ModelRequest.
 */
const modelRequestOf = (r: CodexRequest): ModelRequest => ({
  system: "",
  messages: [{ role: "user", text: r.prompt }],
  tools: r.toolNames,
});

async function startCodexMockHandle(
  script: readonly ModelTurn[],
): Promise<HarnessMockHandle> {
  // eslint-disable-next-line functional/no-let -- set once, by the server's own callback
  let first: string | undefined;
  const mock = await startCodexMock(script.map(codexTurnOf), {
    onBody: (body) => (first ??= body),
  });
  return {
    url: mock.url,
    get loaded() {
      return { ...loadFacts(), skills: listedSkills(first) };
    },
    get toolCalls() {
      return mock.toolCalls;
    },
    get requests() {
      return mock.requests.map(modelRequestOf);
    },
    get count() {
      // Turns SERVED: a request past the end of the script gets a 400.
      return Math.min(mock.requests.length, script.length);
    },
    close: () => mock.close(),
  };
}

/** Install the run's extensions into the project copy, where Codex reads skills. */
function installExtensions(world: HarnessWorld): ExtensionInstall {
  const done = installCodexSkills(world.extensions, world.projectDir);
  return done.kind === "installed"
    ? { kind: "ready" }
    : { ...done, kind: "adapter-refused", harness: codexRuntime.name };
}

export const codexDriver: HarnessTestDriver = {
  runtime: codexRuntime,
  buildArgs: buildCodexArgs,
  startMock: startCodexMockHandle,
  parseRun: parseCodexRun,
  observeHooks,
  prepareWorld,
  installExtensions,
  declaredExtensions,
  available: codexAvailable,
};
/* v8 ignore stop */
