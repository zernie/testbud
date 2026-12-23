/**
 * What a Codex run spent, read from `codex exec --json`.
 *
 * READ FROM CODEX'S SOURCE (openai/codex `main`, 2026-12-23, `codex-rs/exec`):
 * the `usage` of `turn.completed` is built from the token updates of the run's
 * own thread alone, so a subagent's tokens are in no event; `input_tokens`
 * includes `cached_input_tokens`; and `turn.completed` is printed once per
 * run, however many times the model was asked. Pure.
 */
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { ReportedModelRun } from "../../entries/harness/kit.js";

/** What this reads of a line of `codex exec --json` output. */
export interface UsageEvent {
  readonly type?: string;
  readonly item?: Readonly<Record<string, unknown>>;
  readonly usage?: Readonly<Record<string, unknown>>;
}

/** A `turn.completed` token block, its three counts read and the fresh input worked out. */
export interface TurnTokens {
  /** Input tokens not served from the cache. */
  readonly fresh: number;
  readonly cached: number;
  readonly output: number;
}

export const NO_USD =
  "`codex exec --json` reports tokens, never a USD cost for the run";
const NO_CACHE_WRITES =
  "testbud reads cached input from `codex exec --json`, never cache writes";
const NO_TURN = "the run printed no `turn.completed` event";
const NO_COUNTS =
  "the `turn.completed` event carries no input, cached input and output token counts that fit together";
const SUBAGENT_TOKENS =
  "the run started a subagent, and `codex exec --json` counts only the tokens of the run's own agent";
const NO_TURN_COUNT =
  "`codex exec --json` prints one `turn.completed` per run, however many times the model was asked";

/** A fact Codex does not report, with the reason. */
export const unreportedHere = (why: string) =>
  ({ state: "unreported", harness: "codex", why }) as const;

const decodeUsage = Schema.decodeUnknownOption(
  Schema.Struct({
    input_tokens: Schema.Finite,
    cached_input_tokens: Schema.Finite,
    output_tokens: Schema.Finite,
  }).check(
    Schema.makeFilter((u) =>
      u.cached_input_tokens <= u.input_tokens
        ? undefined
        : "more cached input than input",
    ),
  ),
);

/** The run's token block, or undefined when it printed none testbud can read. */
export function turnTokens(
  events: readonly UsageEvent[],
): TurnTokens | undefined {
  const turn = events.filter((e) => e.type === "turn.completed").at(-1);
  return decodeUsage(turn?.usage).pipe(
    Option.map((u) => ({
      fresh: u.input_tokens - u.cached_input_tokens,
      cached: u.cached_input_tokens,
      output: u.output_tokens,
    })),
    Option.getOrUndefined,
  );
}

/** The items Codex prints about a subagent the run's agent started. */
const SUBAGENT_ITEMS: ReadonlySet<unknown> = new Set([
  "collab_tool_call",
  "sub_agent_activity",
]);

function tokensOf(
  events: readonly UsageEvent[],
): ReportedModelRun["usage"]["tokens"] {
  if (!events.some((e) => e.type === "turn.completed"))
    return unreportedHere(NO_TURN);
  if (events.some((e) => SUBAGENT_ITEMS.has(e.item?.["type"])))
    return unreportedHere(SUBAGENT_TOKENS);
  const t = turnTokens(events);
  return t === undefined
    ? unreportedHere(NO_COUNTS)
    : { state: "reported", value: { input: t.fresh, output: t.output } };
}

/** What the run spent and how many turns it took, or why Codex does not say. */
export const codexUsage = (
  events: readonly UsageEvent[],
): Pick<ReportedModelRun, "turns" | "usage"> => ({
  turns: unreportedHere(NO_TURN_COUNT),
  usage: {
    costUsd: unreportedHere(NO_USD),
    tokens: tokensOf(events),
    cacheTokens: unreportedHere(NO_CACHE_WRITES),
  },
});
