/**
 * `claudeRunLoss` (`./eval-run-loss.ts`): why a Claude Code run was lost, read
 * from a stream line's own fields, never from what the agent read; and the
 * retry predicate `isRateLimited` that the trial pool reads agrees with it. The
 * `result` lines are trimmed from Claude Code 2.1.332 runs against a local
 * server answering each status.
 */
import { describe, expect, it } from "vitest";

import type { RunOut } from "./core/eval-driver.js";
import { claudeRunLoss } from "./eval-run-loss.js";

const line = (o: object): string => JSON.stringify(o);
const result = (fields: object): string =>
  line({ type: "result", subtype: "success", ...fields });

/** A request refused before any model call: no API time, no tokens. */
const BEFORE_MODEL = {
  is_error: true,
  terminal_reason: "api_error",
  duration_api_ms: 0,
  usage: { input_tokens: 0, output_tokens: 0 },
};

const RESULT_429 = result({
  ...BEFORE_MODEL,
  api_error_status: 429,
  api_error_type: "rate_limit_error",
  result:
    "API Error: Server is temporarily limiting requests (not your usage limit) · probe rate_limit_error",
});
const RESULT_529 = result({
  ...BEFORE_MODEL,
  api_error_status: 529,
  api_error_type: "overloaded_error",
});
const LOGGED_OUT = result({
  ...BEFORE_MODEL,
  result: "Not logged in · Please run /login",
});
const BAD_KEY = result({
  ...BEFORE_MODEL,
  api_error_status: 401,
  api_error_type: "authentication_error",
  result: "Invalid API key",
});
const CONNECTION = result({
  ...BEFORE_MODEL,
  api_error_status: null,
  result: "API Error: Connection error.",
});
const SERVER_500 = result({
  ...BEFORE_MODEL,
  api_error_status: 500,
  api_error_type: "api_error",
});
const MID_RUN_ERROR = result({
  is_error: true,
  duration_api_ms: 1738,
  usage: { input_tokens: 2, output_tokens: 14 },
  result: "the model stopped",
});
const SUCCESS = result({ is_error: false, result: "done" });
/** A run whose background subagents ended as `killed` says, trimmed from Claude Code 2.1.357. */
const withKilled = (killed: object, fields: object = {}): string =>
  result({
    is_error: false,
    result: "I started a helper",
    subagent_stats: { spawned: 1, killed },
    ...fields,
  });
const CUT = withKilled({ parent: 0, user: 0, system: 1 });
const TELEMETRY = line({
  type: "rate_limit_event",
  rate_limit_info: { status: "allowed", rateLimitType: "five_hour" },
});
/** A tool result whose text names every word a pattern over stdout matched. */
const READ_A_FILE_ABOUT_LIMITS = line({
  type: "user",
  message: {
    content: [
      {
        type: "tool_result",
        content:
          "const RATE_LIMIT_RE = /rate limit|\\b429\\b|overloaded|too many requests/; // rate_limit_error",
      },
    ],
  },
});

const ROWS: readonly [string, RunOut, string | null][] = [
  ["a 429 result", { code: 1, stdout: RESULT_429 }, "rate-limited"],
  ["a 529 result", { code: 1, stdout: RESULT_529 }, "rate-limited"],
  ["a logged-out run", { code: 0, stdout: LOGGED_OUT }, "setup-failed"],
  ["a rejected key", { code: 1, stdout: BAD_KEY }, "setup-failed"],
  ["a refused connection", { code: 1, stdout: CONNECTION }, "harness-error"],
  ["a 5xx", { code: 1, stdout: SERVER_500 }, "harness-error"],
  [
    "an error after the model ran",
    { code: 0, stdout: MID_RUN_ERROR },
    "harness-error",
  ],
  ["a clean run", { code: 0, stdout: SUCCESS }, null],
  [
    "a run that recovered from an error after its first result",
    { code: 0, stdout: [MID_RUN_ERROR, SUCCESS].join("\n") },
    null,
  ],
  [
    "a run whose last result is an error",
    { code: 1, stdout: [SUCCESS, MID_RUN_ERROR].join("\n") },
    "harness-error",
  ],
  [
    "a run whose subagent the harness stopped",
    { code: 0, stdout: CUT },
    "subagents-cut",
  ],
  [
    "a run whose agent stopped its own subagent",
    { code: 0, stdout: withKilled({ parent: 1, user: 0, system: 0 }) },
    null,
  ],
  [
    "an errored run whose subagent was stopped with it",
    {
      code: 1,
      stdout: withKilled(
        { parent: 0, user: 0, system: 1 },
        { is_error: true, duration_api_ms: 9 },
      ),
    },
    "harness-error",
  ],
  [
    "a run whose subagent counts have another shape",
    { code: 0, stdout: withKilled({ system: "1" }) },
    null,
  ],
  [
    "a clean run beside the limit telemetry",
    { code: 0, stdout: [TELEMETRY, SUCCESS].join("\n") },
    null,
  ],
  [
    "a clean run that read a file about limits",
    { code: 0, stdout: [READ_A_FILE_ABOUT_LIMITS, SUCCESS].join("\n") },
    null,
  ],
  [
    "a raw API error body",
    { code: 1, stdout: line({ error: { type: "rate_limit_error" } }) },
    "rate-limited",
  ],
  [
    "a raw API error body of another type",
    { code: 1, stdout: line({ error: { type: "invalid_request" } }) },
    null,
  ],
  [
    "a status beside an error of another type",
    { code: 1, stdout: line({ error: "rate_limit", api_error_status: 429 }) },
    "rate-limited",
  ],
  [
    "plain text naming a 429 on stderr",
    { code: 1, stdout: "", stderr: "Error: 429 happened" },
    "rate-limited",
  ],
  [
    "plain text naming overload",
    { code: 1, stdout: "overloaded_error" },
    "rate-limited",
  ],
  ["plain text with no limit", { code: 1, stdout: "all good" }, null],
  [
    "the telemetry event's name as text",
    { code: 0, stdout: "rate_limit_event" },
    null,
  ],
  [
    "stderr naming a limit beside stream-json output",
    {
      code: 0,
      stdout: [TELEMETRY, SUCCESS].join("\n"),
      stderr: "retrying after 429",
    },
    null,
  ],
];

describe("claudeRunLoss", () => {
  it.each(ROWS)("%s reads as %s", (_name, out, kind) => {
    // Guards (P0): a limit and a refused setup are named, so the eval stops;
    // a blip, a 5xx and a model error lose one run; an answer given without
    // the subagents it waited for is lost, one the agent cut itself is not;
    // nothing the agent read or the CLI's telemetry decides it.
    expect(claudeRunLoss(out)?.kind ?? null).toBe(kind);
  });

  it("keeps the harness's own words", () => {
    expect(claudeRunLoss({ code: 0, stdout: LOGGED_OUT })?.why).toContain(
      "Not logged in",
    );
    expect(claudeRunLoss({ code: 1, stdout: RESULT_429 })?.why).toContain(
      "status 429",
    );
  });
});
