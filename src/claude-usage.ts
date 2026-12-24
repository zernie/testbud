/**
 * What a Claude Code run spent, read from its stream-json: cost, tokens and
 * turns, for the main agent and every agent it started.
 *
 * Measured on Claude Code 2.1.357 against a scripted model: a run that leaves
 * a subagent in the background prints one `result` per time its agent stops.
 * In each, `usage` and `num_turns` count the main agent's turns since the
 * result before it, while `total_cost_usd` and `modelUsage` are the session's
 * so far, subagents included. Pure.
 */
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as R from "remeda";

import type {
  EvalUsage,
  ReportedModelRun,
  RunUsage,
} from "./core/eval-driver.js";
import {
  reported,
  reportedNumber,
  reportedOr,
  unreported,
  type Reported,
} from "./core/reported.js";
import { EVAL_RUNTIME } from "./eval-agent-spawn.js";
import { parseResultEvent } from "./harness-test.js";

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object";
}

/** Why a run with no `result` event (one the timeout killed) reports nothing. */
const NO_RESULT = "the run ended without a result event";

/**
 * The tokens of every model the session called, as the last `result` event's
 * `modelUsage` lists them. Its sibling `usage` is no substitute: it counts the
 * main agent alone, and only since the previous result.
 */
const decodeModelUsage = Schema.decodeUnknownOption(
  Schema.Struct({
    modelUsage: Schema.Record(
      Schema.String,
      Schema.Struct({
        inputTokens: Schema.Finite,
        outputTokens: Schema.Finite,
        cacheCreationInputTokens: Schema.Finite,
        cacheReadInputTokens: Schema.Finite,
      }),
    ),
  }),
);

/** The two token facts of a run, reported or not together: they come from one record. */
function tokensFrom(
  result: Readonly<Record<string, unknown>> | null,
  why: string,
): Pick<RunUsage, "tokens" | "cacheTokens"> {
  const decoded = decodeModelUsage(result);
  if (Option.isNone(decoded)) {
    return {
      tokens: unreported(EVAL_RUNTIME.name, why),
      cacheTokens: unreported(EVAL_RUNTIME.name, why),
    };
  }
  const models = Object.values(decoded.value.modelUsage);
  return {
    tokens: reported({
      input: R.sumBy(models, (m) => m.inputTokens),
      output: R.sumBy(models, (m) => m.outputTokens),
    }),
    cacheTokens: reported({
      creation: R.sumBy(models, (m) => m.cacheCreationInputTokens),
      read: R.sumBy(models, (m) => m.cacheReadInputTokens),
    }),
  };
}

/**
 * What a run spent, every agent it started included, read from its last
 * `result` event: the cost and `modelUsage` there are the session's so far
 * (measured on 2.1.357). A field the event lacks is `unreported`, and a run
 * with no `result` event reports nothing: its cost is unknown, never $0.
 */
export function usageFrom(
  result: Readonly<Record<string, unknown>> | null,
): Omit<RunUsage, "durationMs"> {
  const why = (text: string): string =>
    result === null ? NO_RESULT : `the result event carries no ${text}`;
  return {
    costUsd: reportedNumber(
      result?.total_cost_usd,
      EVAL_RUNTIME.name,
      why("total_cost_usd"),
    ),
    ...tokensFrom(result, why("token counts of every model")),
  };
}

/**
 * The main agent's turns: each `result` counts those since the one before it,
 * so the run's are their sum, reported only when every result counted its own.
 */
export function turnsFrom(
  results: readonly Readonly<Record<string, unknown>>[],
): Reported<number> {
  const counts = results.map((r) => r.num_turns).filter(R.isNumber);
  if (results.length === 0) return unreported(EVAL_RUNTIME.name, NO_RESULT);
  return counts.length === results.length
    ? reported(R.sum(counts))
    : unreported(EVAL_RUNTIME.name, "a result event carries no num_turns");
}

/** Parse per-run cost and tokens from a stream — pure, model-free. */
export function parseUsage(stdout: string): Omit<RunUsage, "durationMs"> {
  return usageFrom(parseResultEvent(stdout));
}

/** A finished run's usage in plain numbers: the reported read, 0 for what it lacks. */
export function plainUsage(
  usage: ReportedModelRun["usage"],
  results: readonly Readonly<Record<string, unknown>>[],
): EvalUsage {
  const tokens = reportedOr(usage.tokens, () => ({ input: 0, output: 0 }));
  const cache = reportedOr(usage.cacheTokens, () => ({ creation: 0, read: 0 }));
  return {
    costUsd: reportedOr(usage.costUsd, () => 0),
    durationMs: R.sum(results.map((r) => r.duration_ms).filter(R.isNumber)),
    inputTokens: tokens.input,
    outputTokens: tokens.output,
    cacheCreationTokens: cache.creation,
    cacheReadTokens: cache.read,
  };
}

/** An `assistant` event's message id and usage, or null for any other line. */
function assistantUsage(
  line: string,
): readonly [string, Readonly<Record<string, unknown>>] | null {
  try {
    const evt: unknown = JSON.parse(line);
    if (!isRecord(evt) || evt.type !== "assistant" || !isRecord(evt.message))
      return null;
    const { id, usage } = evt.message;
    return typeof id === "string" && isRecord(usage) ? [id, usage] : null;
  } catch {
    return null;
  }
}

/**
 * What a run with no `result` event had spent, read from its `assistant`
 * events: a FLOOR, not a measurement. Each API response is counted once (the
 * events of one response share its message id). Input and cache tokens are
 * exact; `output_tokens` is the count at `message_start`, a placeholder far
 * below the real one, and no USD is reported at all — Claude Code's cost
 * tracking docs say the same of this recovery path.
 */
export function streamUsage(stdout: string): EvalUsage {
  const byId = Object.fromEntries(
    stdout
      .split("\n")
      .map(assistantUsage)
      .filter((e) => e !== null),
  );
  const sum = (key: string): number =>
    Object.values(byId).reduce(
      (acc, u) => acc + (typeof u[key] === "number" ? u[key] : 0),
      0,
    );
  return {
    costUsd: 0,
    durationMs: 0,
    inputTokens: sum("input_tokens"),
    outputTokens: sum("output_tokens"),
    cacheCreationTokens: sum("cache_creation_input_tokens"),
    cacheReadTokens: sum("cache_read_input_tokens"),
  };
}
