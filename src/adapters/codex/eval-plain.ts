/**
 * `codex exec --json` in the plain-number spelling `codexEvalDriver.parse`
 * returns: `turns` the agent messages that said something, `usage` the
 * `turn.completed` block with the cached input taken off, `costUsd` 0 with `costObserved` false
 * because Codex reports no USD. An adapter that wraps the driver keeps reading
 * the numbers it was written against; testbud's own engine reads the run
 * through `parseCodexEvalRun` instead, which says what was not reported.
 */
import type {
  PlainParsedModelRun,
  ReportedModelRun,
} from "../../entries/harness/kit.js";
import { turnTokens, type UsageEvent } from "./eval-usage.js";

const said = (e: UsageEvent): boolean =>
  e.type === "item.completed" &&
  e.item?.["type"] === "agent_message" &&
  typeof e.item["text"] === "string" &&
  e.item["text"] !== "";

/** `run` (the reported read) in the plain spelling, from the same `events`. */
export function plainCodexRun(
  run: ReportedModelRun,
  events: readonly UsageEvent[],
): PlainParsedModelRun {
  const tokens = turnTokens(events);
  return {
    ...run,
    turns: events.filter(said).length,
    usage: {
      costUsd: 0,
      durationMs: 0,
      inputTokens: tokens?.fresh ?? 0,
      outputTokens: tokens?.output ?? 0,
      cacheCreationTokens: 0,
      cacheReadTokens: tokens?.cached ?? 0,
    },
    costObserved: false,
  };
}
