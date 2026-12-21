/**
 * What a run reports of the subagents it started (`run.experimental_subagents`),
 * apart from `./run.ts` so the run's file holds its own fields: the sealed
 * element a scorer reads, and the one mapping from the nested trace a
 * harness's parser recovers.
 *
 * Pure.
 */
import type { SubagentTrace } from "../eval-driver.js";
import { seal } from "../future.js";
import type { ToolCall } from "../harness-driver.js";
import { agentText, type AgentText } from "./run.js";

/**
 * One subagent a run started (`run.experimental_subagents`): read it to score
 * what the subagent did, not only that the agent started one.
 *
 * @experimental Read through `run.experimental_subagents`; the shape may change.
 * @beta
 */
export interface RunSubagent {
  /**
   * The agent type the run started, as the harness names it: a harness that
   * namespaces a plugin's agents gives `<plugin>:<agent>`
   * (`reviewer-spec:code-reviewer`).
   */
  readonly name: string;
  /** The tools the subagent itself called, each with its result. */
  readonly toolCalls: readonly ToolCall[];
  /**
   * The text the subagent returned to the agent that started it (where a
   * `result()` contract's `testbud:ok` or `testbud:err` block lands), or ""
   * when the run captured no return.
   */
  readonly output: AgentText;
  /** testbud builds every subagent, so a later release may add a field. */
  readonly "~unconstructible": never;
}

/** A subagent the harness's parser recovered, as a scorer reads it. */
export const runSubagentOf = (trace: SubagentTrace): RunSubagent =>
  seal<RunSubagent>({
    name: trace.name,
    toolCalls: trace.toolCalls,
    output: agentText(trace.output),
  });
