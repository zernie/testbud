/**
 * `codex exec --json` in the plain-number spelling `codexEvalDriver.parse`
 * always returned: `turns` the agent messages that said something, `usage`
 * the last `turn.completed` block, `costUsd` 0 with `costObserved` false
 * because Codex reports no USD. An adapter that wraps the driver keeps reading
 * the numbers it was written against; testbud's own engine reads the run
 * through `parseCodexEvalRun` instead, which says what was not reported.
 */
import type {
  PlainParsedModelRun,
  ReportedModelRun,
} from "../../entries/harness/kit.js";

/** What this reads of a line of `codex exec --json` output. */
interface PlainEvent {
  readonly type?: string;
  readonly item?: Readonly<Record<string, unknown>>;
  readonly usage?: Readonly<Record<string, unknown>>;
}

const count = (v: unknown): number => (typeof v === "number" ? v : 0);
const said = (e: PlainEvent): boolean =>
  e.type === "item.completed" &&
  e.item?.["type"] === "agent_message" &&
  typeof e.item["text"] === "string" &&
  e.item["text"] !== "";

/** `run` (the reported read) in the plain spelling, from the same `events`. */
export function plainCodexRun(
  run: ReportedModelRun,
  events: readonly PlainEvent[],
): PlainParsedModelRun {
  const metered = events
    .flatMap((e) => (e.type === "turn.completed" && e.usage ? [e.usage] : []))
    .at(-1);
  return {
    ...run,
    turns: events.filter(said).length,
    usage: {
      costUsd: 0,
      durationMs: 0,
      inputTokens: count(metered?.["input_tokens"]),
      outputTokens: count(metered?.["output_tokens"]),
      cacheCreationTokens: 0,
      cacheReadTokens: count(metered?.["cached_input_tokens"]),
    },
    costObserved: false,
  };
}
