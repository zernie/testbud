/**
 * One real-model run, timed and read: the engine's wall clock around a
 * runner call (`timedRun`), and the parse every scorer reads once the loss
 * rule found the run finished (`parsedRun`). Shared by the audit's trigger rate
 * (`./eval.ts`) and the eval kit's live runs (`./eval-kit-live.ts`).
 */
import type { Facts, ToolCall } from "./core/harness-driver.js";
import type {
  AgentRunArgs,
  AgentRunner,
  ReportedModelRun,
  RunOut,
} from "./core/eval-driver.js";
import type { FinishedOut } from "./core/run-loss.js";
import {
  runSubagentOf,
  type RunSubagent,
} from "./core/eval-kit/run-subagent.js";
import { probeTrace } from "./coverage-probe.js";

/** A run's output and the engine's own wall clock around it. */
export interface TimedOut {
  readonly out: RunOut;
  readonly wallMs: number;
}

/**
 * A timed run the loss rule read as finished (`classifyRun`): what a scorer
 * reads, with the parse the loss rule made, so the parser runs once.
 */
export interface FinishedTimed {
  readonly out: FinishedOut;
  readonly wallMs: number;
  readonly parsed: ReportedModelRun;
}

/** Call the runner and time it: the duration every harness has. */
export async function timedRun(
  runner: AgentRunner,
  args: AgentRunArgs,
): Promise<TimedOut> {
  const start = performance.now();
  const out = await runner(args);
  return { out, wallMs: Math.round(performance.now() - start) };
}

/**
 * A real-model run's parse, read once by the loss rule (`classifyRun`, which
 * decodes and normalises it): every reader past here takes `ReportedModelRun`.
 * The one place every real-model trial's trace is read —
 * `measureTriggerRate`, the selection runs and the six-concept eval's run port
 * all pass through here — so the attribution is derived once, from what FIRED.
 * A trigger-rate run installs competing skills on purpose (`installSet`);
 * crediting the install set would credit a skill for LOSING selection. See
 * coverage-probe.ts.
 */
export function parsedRun(run: FinishedTimed): ReportedModelRun {
  const p = run.parsed;
  probeTrace({
    toolCalls: p.toolCalls,
    hooks: p.hooks.observable ? p.hooks.fired : [],
  });
  return p;
}

/**
 * A parsed run's subagents as facts: the ones it started, or why the parser
 * could read none. A run whose tool calls were not captured has no subagent
 * either, so its gap is the subagents' gap too.
 */
export function subagentFacts(
  harness: string,
  p: ReportedModelRun,
): Facts<RunSubagent> {
  const gap = p.toolCallsNotCaptured ?? p.subagentsNotCaptured;
  return gap === undefined
    ? {
        observable: true,
        items: p.subagents.map((s) => runSubagentOf(harness, s)),
      }
    : { observable: false, harness, ...gap };
}

/** A parsed run's tool calls as facts: the ones it reported, or why none were captured. */
const toolCallFacts = (
  harness: string,
  p: ReportedModelRun,
): Facts<ToolCall> =>
  p.toolCallsNotCaptured === undefined
    ? { observable: true, items: p.toolCalls }
    : { observable: false, harness, ...p.toolCallsNotCaptured };

/**
 * The facts of a parsed run that hang on what its output captured: its tool
 * calls, and the subagents it started.
 */
export const capturedFacts = (
  harness: string,
  p: ReportedModelRun,
): {
  readonly toolCalls: Facts<ToolCall>;
  readonly experimental_subagents: Facts<RunSubagent>;
} => ({
  toolCalls: toolCallFacts(harness, p),
  experimental_subagents: subagentFacts(harness, p),
});
