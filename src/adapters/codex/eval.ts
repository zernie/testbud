/**
 * Codex EVAL-tier transport — the runner + trace parser that
 * `measureTriggerRate`/`runEval` dispatch to via the `ModelOutputParser` seam.
 *
 * SCHEMA: CONFIRMED against real `codex exec --json` (codex-cli 0.139.0, ChatGPT
 * auth). The stream is the thread/item model:
 *
 *   {"type":"thread.started","thread_id":"…"}
 *   {"type":"turn.started"}
 *   {"type":"item.started","item":{"id":"item_0","type":"command_execution",…}}   // mid-flight
 *   {"type":"item.completed","item":{"id":"item_0","type":"command_execution","command":"…","aggregated_output":"…","exit_code":0}}
 *   {"type":"item.completed","item":{"id":"item_1","type":"agent_message","text":"…"}}
 *   {"type":"turn.completed","usage":{"input_tokens":…,"cached_input_tokens":…,"output_tokens":…}}
 *
 * So: assistant text = `item.completed` with `item.type:"agent_message"` →
 * `item.text`; a tool call = `item.type:"command_execution"` → `item.command`;
 * usage rides `turn.completed`. We count `item.completed` ONLY (an `item.started`
 * carries the same `id` mid-flight — counting both double-counts).
 *
 * THE SKILL FINDING: Codex has NO discrete "skill selected" event (its CLI has no
 * Skill-tool concept). When a skill triggers, the model READS the skill's
 * `SKILL.md` via a `command_execution` (`sed/cat … skills/<name>/SKILL.md`) and
 * usually says so in an `agent_message`. So "did skill X fire" on Codex is not a
 * clean trace event like Claude's `Skill` tool_use — it's detected by the
 * SKILL.md read (`codexSkillFired`). Best-effort by nature (a cached skill might
 * not be re-read); pair with a behavioral/judged check for certainty.
 */

import { spawnSync } from "node:child_process";
import { refuseUnderForeignRunner } from "../../core/foreign-runner.js";
import { refuseOutsideRunner } from "../../core/eval-load-phase.js";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { HarnessLiveDriver } from "../../core/live-driver.js";

import type { ReportedModelRun, AgentRunArgs, RunOut } from "../../eval.js";
import {
  experimental_setupFailure as setupFailure,
  experimental_withReportedRead as withReportedRead,
  type BuiltInEvalDriver,
} from "../../entries/harness/kit.js";
import { codexRunLoss, codexRunOut } from "./eval-loss.js";
import type { ToolCall } from "../../core/harness-driver.js";
import {
  codexCaptureFacts,
  codexShell,
  codexSkillFires,
} from "./command-facts.js";
import { refuseUnconfinedCodexEval } from "./eval-gate.io.js";
import { plainCodexRun } from "./eval-plain.js";
import { refuseCodexPluginParts } from "./plugin-parts.io.js";
import { codexRunDefaults } from "./run-defaults.js";

/** A line of `codex exec --json` output. */
interface CodexEvent {
  readonly type?: string;
  readonly item?: Record<string, unknown>;
  readonly usage?: Record<string, unknown>;
  readonly message?: string;
  readonly error?: { message?: string };
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" ? v : 0);

/** Parse the JSONL stream, skipping blank / non-JSON / malformed lines. */
function parseLines(stdout: string): CodexEvent[] {
  const out: CodexEvent[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const s = line.trim();
    if (!s.startsWith("{")) continue;
    try {
      out.push(JSON.parse(s) as CodexEvent);
    } catch {
      /* tolerate a partial / non-event line */
    }
  }
  return out;
}

/** Is this completed item a tool/command call (vs an agent_message / error)? */
function isToolItem(itemType: string): boolean {
  return (
    itemType === "command_execution" || /function_call|tool/.test(itemType)
  );
}

function buildCall(item: Record<string, unknown>, itemType: string): ToolCall {
  const command = str(item.command);
  return {
    // command_execution → the shell command; function-style → its name.
    name: command || str(item.name) || itemType,
    input: item,
    resultText: str(item.aggregated_output),
    isError: num(item.exit_code) !== 0 && item.exit_code != null,
    // The harness-neutral fact `runs()` reads: a command_execution IS a shell
    // command, whatever the call's display name.
    ...(itemType === "command_execution" && command !== ""
      ? { shell: codexShell(command) }
      : {}),
  };
}

type HarnessUsage = ReportedModelRun["usage"];

const NO_USD =
  "`codex exec --json` reports tokens, never a USD cost for the run";
const NO_CACHE_WRITES =
  "`codex exec --json` reports cached input reads, never cache writes";
const NO_TURN = "the run printed no `turn.completed` event";
const NO_SUBAGENTS =
  "testbud does not read subagents from `codex exec --json` output yet";
const NO_MODEL_ID =
  "`codex exec --json` prints no model id, so which model served the run cannot be read";

const unreportedHere = (why: string) =>
  ({ state: "unreported", harness: "codex", why }) as const;

/** Map a `turn.completed` usage block to what Codex reports of a run. */
function usageFrom(u: Readonly<Record<string, unknown>>): HarnessUsage {
  const [input, output] = [u.input_tokens, u.output_tokens];
  return {
    costUsd: unreportedHere(NO_USD),
    tokens:
      typeof input === "number" && typeof output === "number"
        ? { state: "reported", value: { input, output } }
        : unreportedHere("the `turn.completed` event carries no token counts"),
    cacheTokens: unreportedHere(NO_CACHE_WRITES),
  };
}

/** A run with no `turn.completed` event reported nothing it spent. */
const SILENT_USAGE: HarnessUsage = {
  costUsd: unreportedHere(NO_USD),
  tokens: unreportedHere(NO_TURN),
  cacheTokens: unreportedHere(NO_CACHE_WRITES),
};

/** Parse `codex exec --json` stdout into the common trace fields (confirmed schema). */
export function parseCodexEvalRun(out: { stdout: string }): ReportedModelRun {
  const texts: string[] = [];
  const toolCalls: ToolCall[] = [];
  const events = parseLines(out.stdout);
  const turns = events.filter((e) => e.type === "turn.completed");
  const metered = turns.flatMap((e) => (e.usage ? [e.usage] : [])).at(-1);
  for (const e of events) {
    // Count COMPLETED items only — item.started carries the same id mid-flight.
    if (e.type !== "item.completed" || !e.item) continue;
    const itemType = str(e.item.type);
    if (itemType === "agent_message") {
      const t = str(e.item.text);
      if (t) texts.push(t);
    } else if (isToolItem(itemType)) {
      toolCalls.push(buildCall(e.item, itemType));
    }
  }
  return {
    // Fallback to trimmed stdout if no agent_message was seen (keeps output non-empty).
    output: texts.join("\n") || out.stdout.trim(),
    turns:
      turns.length === 0
        ? unreportedHere(NO_TURN)
        : { state: "reported", value: turns.length },
    toolCalls,
    // Each `agent_message` item is one message the agent wrote; `--json` does
    // not say which of them ended a turn rather than narrating before a tool
    // call, so a reply check cannot tell (never "no reply matched").
    replies: {
      observable: false,
      harness: "codex",
      why: "`codex exec --json` does not mark which agent message ended a turn",
    },
    ...codexCaptureFacts(events, toolCalls),
    // `--json` prints no hook status lines (measured on 0.153.0), so hooks
    // are a harness-tier fact here, never "none fired".
    hooks: {
      observable: false,
      declared: [],
      harness: "codex",
      why: "the eval tier runs `codex exec --json`, which prints no hook status lines; observe hooks on the harness tier",
    },
    subagents: [],
    // testbud reads no subagent from `codex exec --json` yet, so the list is
    // "cannot tell", never "none ran".
    subagentsNotCaptured: { why: NO_SUBAGENTS },
    experimental_servedModel: unreportedHere(NO_MODEL_ID),
    usage: metered === undefined ? SILENT_USAGE : usageFrom(metered),
  };
}

/** What `paid_codexEvalDriver.parse` returns (`./eval-plain.ts`); the engine reads {@link parseCodexEvalRun}. */
export const parseCodexEvalRunPlain = withReportedRead(
  (out: Readonly<RunOut>) =>
    plainCodexRun(parseCodexEvalRun(out), parseLines(out.stdout)),
  parseCodexEvalRun,
);

/**
 * The error message if the run errored or was rate-limited (an `error` /
 * `turn.failed` event), else null. CRITICAL for the eval tier: an errored turn
 * must NOT be scored as a clean "skill didn't fire" miss — dogfooding hit a Codex
 * usage limit ("You've hit your usage limit…") whose `error` event left an empty
 * trace that `codexSkillFired` read as recall 0. A caller should skip/retry an
 * errored run, not count it. An `error` the turn then completed after is no
 * loss. (The Claude path has `isRateLimited` + backoff; this is the Codex
 * equivalent detector.)
 */
export function codexRunError(out: { stdout: string }): string | null {
  // The verdict's own reading of an exit-0 run: an `error` the turn then
  // completed after is no loss, so the two hooks never disagree.
  return codexRunLoss({ code: 0, stdout: out.stdout })?.why ?? null;
}

/**
 * Did Codex activate skill `name` on this run? The trigger-rate `fired`
 * predicate over Codex — {@link codexSkillFires}, asked about one name. Prefer
 * `skill(name)`, which reads the same fact off the trace.
 */
export function codexSkillFired(
  run: { toolCalls: readonly ToolCall[] },
  name: string,
): boolean {
  return codexSkillFires(run.toolCalls).some((f) => f.id === name);
}

/**
 * Materialize a (Claude-shaped) plugin dir's skills into `<cwd>/.agents/skills/` —
 * where Codex discovers a project's skills (`.agents/skills/<name>/SKILL.md`,
 * the layout's skill root). This is the Codex analog of Claude's
 * `--plugin-dir`: `measureTriggerRate` hands the runner its `pluginDirs` (the
 * stubbed/packaged skills), and the Codex runner installs them here before the
 * turn. Pure fs — unit-testable without a binary.
 */
export function installCodexSkills(pluginDir: string, cwd: string): number {
  const skillsRoot = join(pluginDir, "skills");
  if (!existsSync(skillsRoot)) return 0;
  let n = 0;
  for (const name of readdirSync(skillsRoot)) {
    const src = join(skillsRoot, name, "SKILL.md");
    if (!existsSync(src)) continue;
    const dest = join(cwd, ".agents", "skills", name, "SKILL.md");
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, readFileSync(src, "utf-8"));
    n += 1;
  }
  return n;
}

/**
 * Refuse an `effort` this adapter cannot honour, LOUDLY.
 *
 * The Claude runner pins the reasoning budget through `--effort` plus the env var
 * it sits under. Codex exposes no mapping we have measured — its config carries a
 * `model_reasoning_effort` key, but nothing here has driven the real binary
 * through it, so claiming support would assert something unverified.
 *
 * The alternative — forwarding `task`/`cwd`/`timeoutMs` and dropping `effort` on
 * the floor, as this runner does today — is the silent CC-only path the
 * harness-parity rule forbids: a spec would declare `effort: "low"`, the lock
 * would RECORD `low`, and the run would happen at whatever Codex defaults to.
 * A stale number is recoverable; a confidently mislabelled one is not.
 *
 * Pure so the deferral itself is tested rather than living inside the ignored
 * subprocess region.
 */
export function refuseCodexEffort(effort: string | number | undefined): void {
  if (effort === undefined) return;
  // A setup failure: every trial would be refused the same way, so the eval
  // stops and names it instead of failing each trial.
  throw setupFailure(
    `effort (${JSON.stringify(effort)}) is not supported on the Codex adapter: ` +
      `testbud has not measured a mapping for it, so honouring the spec here ` +
      `would record an effort the run did not use. Drop \`effort\` for this ` +
      `harness, or run the eval on Claude Code.`,
  );
}

/* v8 ignore start -- real codex subprocess; validated against the binary, not the unit gate */
/**
 * The Codex eval-tier `AgentRunner`: install the run's skills into `.agents/skills`
 * (Codex's discovery path, vs Claude's `--plugin-dir`), then drive a real
 * `codex exec --json` turn. The seam `measureTriggerRate(spec, { evalDriver:
 * paid_codexEvalDriver })` dispatches through.
 */
export function codexEvalAgentRunner(args: AgentRunArgs): Promise<RunOut> {
  refuseCodexEffort(args.effort);
  refuseCodexPluginParts(args.pluginDirs ?? []);
  (args.pluginDirs ?? []).forEach((dir) => installCodexSkills(dir, args.cwd));
  return Promise.resolve(
    codexEvalRunner({
      task: args.task,
      cwd: args.cwd,
      timeoutMs: args.timeoutMs,
    }),
  );
}

/**
 * Why Codex trigger-rate is EXPERIMENTAL (not a supported measurement). Codex
 * has NO skill-selection event, so `codexSkillFired` infers firing from whether
 * the model READ `skills/<name>/SKILL.md` — which is wrong in BOTH directions: a
 * cached/already-in-context skill isn't re-read (false NEGATIVE), and an
 * exploratory read while listing isn't a real fire (false POSITIVE). So the
 * number can be off either way. Deterministic `testbud audit` is fully supported
 * on Codex; only this behavioral tier is experimental until a live run measures
 * the oracle's accuracy vs ground truth. See docs/harness-testing-codex.md.
 */
export const CODEX_TRIGGER_RATE_EXPERIMENTAL =
  "Codex trigger-rate is experimental — Codex has no skill-selection event, so " +
  "firing is inferred from a SKILL.md read (cache → false negative, exploratory " +
  "read → false positive). Treat as directional, not a measurement. Deterministic " +
  "`testbud audit` is fully supported on Codex.";

/**
 * The Codex eval driver — pass to `measureTriggerRate(spec, { evalDriver:
 * paid_codexEvalDriver })` to run a trigger-rate eval natively on `codex exec`. Pair
 * the spec's `fired` with `codexSkillFired` (Codex has no Skill-tool event).
 *
 * @deprecated Only the older eval shape takes a driver. Run a cases/task/score/report
 * eval on Codex with `paid_runEval(def, { adapter: codexAdapter })` or
 * `testbud eval --harness=codex`.
 * Removed in the major that removes the older eval shape.
 * @public
 */
export const paid_codexEvalDriver: BuiltInEvalDriver = {
  runner: codexEvalAgentRunner,
  parse: parseCodexEvalRunPlain,
  runError: codexRunError,
  experimental_runLoss: codexRunLoss,
  // The harness identity → folded into the trigger-rate lock hash, so a report
  // recorded on Claude Code is STALE if the eval is switched to Codex (and v.v.).
  harness: "codex",
  // Codex-only: the trigger-rate number is not validated (see the constant above).
  experimental: CODEX_TRIGGER_RATE_EXPERIMENTAL,
};

/**
 * The Codex {@link HarnessLiveDriver} — the EXECUTING tiers' side of the
 * adapter, reached through `codexAdapter.liveDriver()`.
 *
 * It is the object `scan-behavioral.ts:buildProbe` used to build from
 * `harness === "codex"`: the same four answers, now carried by the adapter that
 * knows them instead of switched on by a name in the application layer.
 *
 * @public
 */
export const codexLiveDriver: HarnessLiveDriver = {
  evalDriver: paid_codexEvalDriver,
  // 🔴 ANSWERED WITHOUT TOUCHING THE MACHINE, and that is a CONSTRAINT of the
  // caller rather than a property of this harness. `access` is read on the
  // AUDIT path, before `decideExecute` and `resolveExecution` have established
  // consent — including `--json`, `--no-interactive` and a remembered "no" —
  // and that path promises to execute nothing. A first draft probed the binary
  // with `codexDriver.available()`, which spawns `codex --version`; harmless in
  // itself, and still a process this run had no permission to start.
  //
  // Claude Code's `access` reads env only, so with this one the guarantee stops
  // being a property of whichever adapter happens to be driving and becomes
  // structural: NO adapter executes anything to answer it.
  //
  // What that costs, stated rather than hidden: a machine with no codex binary
  // is told the tier is reachable and finds out at RUN time instead, where the
  // probe self-reports unavailable and the tier reports a miss. That is exactly
  // what shipped before the port existed (`adapter.name === "codex"` was true
  // with no probe at all), so this is not a regression — it is the old answer
  // with the reason written down. The remedy string that used to ride on
  // `{ kind: "none", fix }` is deleted rather than parked: it had no reader
  // left, and an exported constant nothing prints is a claim, not a feature.
  //
  // "Subscription" rather than "metered": the codex CLI carries its own auth
  // (a ChatGPT plan or an API key) and nothing outside a run can tell which,
  // so the CLI words this harness $0 metered, as it always has.
  access: () => ({ kind: "subscription" }),
  // NO skill-selection event exists here, so firing is INFERRED from the
  // SKILL.md read — wrong in both directions (see the constant above). The
  // caveat travels with the signal so a report can never print the number bare,
  // and the selection-collision matrix refuses this driver at the type level.
  firing: { kind: "inferred", caveat: CODEX_TRIGGER_RATE_EXPERIMENTAL },
  // No namespace: firing is the SKILL.md read, which carries the bare name.
  skillId: (skill) => skill,
  firedFor:
    (skill) =>
    (t): boolean =>
      codexSkillFired(t, skill),
  // Stub bodies measure the same thing here as the real ones: Codex lists a
  // skill from its frontmatter alone, and a fire is a read of
  // `<name>/SKILL.md` matched by its path, never by what the body says. So a
  // stubbed skill is listed exactly as the real one and fires the same way.
  installsStubs: true,
  // The driver an eval file of the older shape passes to drive this harness.
  evalDriverExport: {
    name: "paid_codexEvalDriver",
    from: "testbud/harness/codex",
  },
  runDefaults: codexRunDefaults,
  // Tokens only: a `maxCostUsd` cap could count nothing here.
  costUsd: { kind: "unreported", why: NO_USD },
};

/** Why a run with no tool cannot go through `codex exec`. */
export const CODEX_NO_TOOLS =
  "codex exec picks its own tools and has no way to run a turn with none, so a run that sets experimental_noTools is refused";

/**
 * Spawn real `codex exec --json` for the eval tier (real model, the user's codex
 * auth — NOT the mock). CONFIRMED flags (codex 0.139.0): `--json` for the event
 * stream, `--skip-git-repo-check` for a bare cwd, the approvals/sandbox bypass so
 * the turn runs unattended, `-C <cwd>` for the working dir, prompt as the trailing
 * positional, and stdin = /dev/null (`stdio: ["ignore",…]`) — codex otherwise
 * blocks on "Reading additional input from stdin…". Needs ChatGPT/API auth +
 * network egress to the model backend.
 */
export function codexEvalRunner(args: {
  task: string;
  cwd: string;
  timeoutMs: number;
  experimental_noTools?: true;
}): RunOut {
  // `codex exec` cannot run a turn with no tool, so a run that needs none is
  // refused here rather than run with every tool and the sandbox bypassed.
  if (args.experimental_noTools === true) throw new Error(CODEX_NO_TOOLS);
  // The DOCUMENTED alternative to the default Claude runner, and the one the
  // untested-skill nudge now recommends — so it is exactly as able to be
  // collected by a stray `npx vitest run`, and exactly as expensive.
  refuseUnderForeignRunner("driving `codex exec`");
  refuseOutsideRunner("driving `codex exec`");
  // Codex's own sandbox is bypassed below and srt does not wrap it.
  refuseUnconfinedCodexEval();
  const r = spawnSync(
    "codex",
    [
      "exec",
      "--json",
      "--skip-git-repo-check",
      "--dangerously-bypass-approvals-and-sandbox",
      "-C",
      args.cwd,
      args.task,
    ],
    {
      cwd: args.cwd,
      encoding: "utf-8",
      timeout: args.timeoutMs,
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  return codexRunOut(r);
}
/* v8 ignore stop */
