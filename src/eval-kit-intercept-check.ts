/**
 * Whether a finished run kept the promise of its `interceptTools`: no call
 * they name ran. The deny hook answers in JSON, and a harness that could not
 * start it, or stopped reading that answer, would run the call instead; such
 * a run is lost, never scored as if the tool had been denied.
 *
 * A call whose outcome the harness did not report is left alone: testbud
 * cannot say that it ran.
 */
import { callOutcome } from "./core/call-outcome.js";
import type { ToolCall } from "./core/harness-driver.js";
import { LostRun } from "./core/eval-kit/execute.js";
import type { RunRequest } from "./core/eval-kit/run.js";
import type { RunUsage } from "./core/eval-driver.js";
import { decideIntercept } from "./tool-intercept.js";

/** The first call `intercepts` name that ran, or undefined. Pure. */
export const ranAnyway = (
  intercepts: NonNullable<RunRequest["interceptTools"]>,
  calls: readonly ToolCall[],
): ToolCall | undefined =>
  calls.find(
    (c) =>
      callOutcome(c).state === "succeeded" &&
      decideIntercept(c.name, c.input, intercepts).intercept,
  );

/** The finished run this reads: its harness, its calls, and its bill if lost. */
export interface InterceptedRun {
  readonly harness: string;
  readonly toolCalls: readonly ToolCall[];
  readonly billed: () => RunUsage;
}

/** Throw `run` as lost when a call its request intercepts ran. */
export function refuseRanIntercept(
  request: Pick<RunRequest, "interceptTools">,
  run: InterceptedRun,
): void {
  const call = ranAnyway(request.interceptTools ?? [], run.toolCalls);
  if (call === undefined) return;
  throw new LostRun(
    `the ${run.harness} run ran a ${call.name} call that interceptTools denies: the deny hook did not stop it`,
    run.billed(),
    { kind: "intercept-not-enforced", tool: call.name },
  );
}
