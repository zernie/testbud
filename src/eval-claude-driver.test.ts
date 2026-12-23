/** What Claude Code's stream says of a whole run (`./eval-claude-driver.ts`). */
import * as R from "remeda";
import { describe, expect, it } from "vitest";

import {
  claudeRunError,
  parseClaudeRun,
  parseClaudeRunPlain,
} from "./eval-claude-driver.js";

/**
 * The two `result` events Claude Code 2.1.357 printed for a run that started
 * a background subagent, against a scripted model: `usage`, `num_turns` and
 * `duration_ms` are each result's own turns of the main agent; the cost and
 * `modelUsage` are the session's so far, subagent included.
 */
const modelUsage = {
  "model-a": {
    inputTokens: 300,
    outputTokens: 150,
    cacheReadInputTokens: 900,
    cacheCreationInputTokens: 600,
  },
  "model-b": {
    inputTokens: 14,
    outputTokens: 6,
    cacheReadInputTokens: 26,
    cacheCreationInputTokens: 22,
  },
};
const ownTurns = (input: number, output: number) => ({
  input_tokens: input,
  output_tokens: output,
  cache_creation_input_tokens: 2 * input,
  cache_read_input_tokens: 3 * input,
});
const STARTED = {
  type: "result",
  subtype: "success",
  is_error: false,
  num_turns: 2,
  duration_ms: 40,
  result: "I started a helper",
  total_cost_usd: 0.01,
  usage: ownTurns(200, 100),
  modelUsage,
};
const FINISHED = {
  ...STARTED,
  num_turns: 1,
  duration_ms: 30,
  result: "FINAL ANSWER",
  total_cost_usd: 0.05,
  usage: ownTurns(100, 50),
  subagent_stats: { spawned: 1, killed: { parent: 0, user: 0, system: 0 } },
};
const stream = (...events: readonly unknown[]) => ({
  code: 0,
  stdout: events.map((e) => JSON.stringify(e)).join("\n"),
});

describe("a run that printed several results", () => {
  const out = stream(STARTED, FINISHED);

  it("reports the last answer and cost, every agent's tokens, and the turns of both", () => {
    const run = parseClaudeRun(out);
    // Guards (P0): the first result is what the agent said before its
    // background work came back, so its answer and cost are not the run's.
    expect(run.output).toBe("FINAL ANSWER");
    expect(run.usage.costUsd).toEqual({ state: "reported", value: 0.05 });
    // Guards (P0): the tokens cover the agents the cost covers.
    expect(run.usage.tokens).toEqual({
      state: "reported",
      value: { input: 314, output: 156 },
    });
    expect(run.usage.cacheTokens).toEqual({
      state: "reported",
      value: { creation: 622, read: 926 },
    });
    // Guards: `num_turns` counts one result's turns, so the run's are the sum.
    expect(run.turns).toEqual({ state: "reported", value: 3 });
  });

  it("gives a wrapping adapter the same numbers in the plain spelling", () => {
    const run = parseClaudeRunPlain(out);
    // Guards: the two spellings of one run never disagree.
    expect(run).toMatchObject({
      output: "FINAL ANSWER",
      turns: 3,
      costObserved: true,
      usage: {
        costUsd: 0.05,
        durationMs: 70,
        inputTokens: 314,
        outputTokens: 156,
        cacheCreationTokens: 622,
        cacheReadTokens: 926,
      },
    });
  });

  it("an error in the last result is the run's, one in an earlier result is not", () => {
    const failed = { ...STARTED, is_error: true };
    // Guards (P0): a run whose last turn failed is never scored on its first.
    expect(claudeRunError(stream(STARTED, { ...failed }))).not.toBeNull();
    expect(claudeRunError(stream(failed, FINISHED))).toBeNull();
  });
});

describe("the tokens of a run whose result does not say what every agent used", () => {
  const bare = R.omit(FINISHED, ["modelUsage"]);

  it.each([
    ["no modelUsage", bare],
    [
      "a model with a count missing",
      { ...bare, modelUsage: { "model-a": { inputTokens: 3 } } },
    ],
  ])("%s: unreported, never the main agent's alone", (_name, result) => {
    const { usage } = parseClaudeRun(stream(result));
    // Guards (P0): `usage` counts the main agent only, so it is no stand-in.
    expect(usage.tokens.state).toBe("unreported");
    expect(usage.cacheTokens.state).toBe("unreported");
    expect(usage.costUsd.state).toBe("reported");
  });

  it("a run that called no model used no tokens", () => {
    const { usage } = parseClaudeRun(stream({ ...bare, modelUsage: {} }));
    // Guards: an empty record is a count of zero, not a missing count.
    expect(usage.tokens).toEqual({
      state: "reported",
      value: { input: 0, output: 0 },
    });
  });
});

it("turns are unreported when any result does not count its own", () => {
  const uncounted = R.omit(STARTED, ["num_turns"]);
  // Guards: a sum with a missing part is not the run's count.
  expect(parseClaudeRun(stream(uncounted, FINISHED)).turns.state).toBe(
    "unreported",
  );
});
