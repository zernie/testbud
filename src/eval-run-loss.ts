/**
 * Why a Claude Code run was lost, as a cause testbud acts on: the one
 * detector the run-loss rule (`experimental_runLoss`), the start guard, the
 * driver's `runError` and `isRateLimited` all read, so the retry
 * and the named cause cannot disagree.
 *
 * READ FROM FIELDS, NEVER FROM CONTENT. The transcript is stream-json: one
 * JSON object per line, with every tool result, file the agent opened and
 * word the model wrote NESTED inside such a line. A line is judged only by its
 * own top-level fields. A pattern over the whole stdout read the content too:
 * a finished attempt that had opened a file mentioning HTTP 429 was discarded
 * as rate-limited and run again. The CLI's informational `rate_limit_event`,
 * printed on every run, is never read.
 *
 * The fields, measured on Claude Code 2.1.332 against a local server: the
 * `result` event of a refused request carries `is_error`, and
 * `api_error_status` / `api_error_type` say why: 429 `rate_limit_error` and
 * 529 `overloaded_error` are limits (the harness already retried them); a
 * request that failed before any model call has 0 API ms and 0 tokens, with
 * the status absent when logged out and 401/403/404 for a bad key or model,
 * which repeat on every run; null when the connection was refused after the
 * harness's own retries, and a 5xx, which may not. The raw API error body
 * (`{"error":{"type":"rate_limit_error"}}`) is read the same way. Output that
 * holds no JSON line at all (a runner that prints plain text) is matched by
 * the pattern: there is no structure to read.
 *
 * A run prints a `result` each time its agent stops, so one that left work in
 * the background has several: the LAST is judged, and an error in an earlier
 * one was recovered from. Its `subagent_stats.killed` counts the background
 * subagents stopped by who stopped them (measured on 2.1.357): `system` is
 * the harness itself, which waits for them only up to a ceiling; `parent` is
 * the agent's own choice and loses nothing. A release that prints no
 * `subagent_stats` leaves no opinion.
 *
 * Each field is decoded on its own, so a field of another type reads as
 * absent rather than losing the run. Pure.
 */
import * as Schema from "effect/Schema";

import type { EvalDriver, RunOut } from "./core/eval-driver.js";

/** What the detector says of a run: the cause the run-loss rule names. */
export type ClaudeRunLoss = NonNullable<
  ReturnType<NonNullable<EvalDriver["experimental_runLoss"]>>
>;

const LIMIT_STATUSES: ReadonlySet<number> = new Set([429, 529]);
const LIMIT_TYPES: ReadonlySet<string> = new Set([
  "rate_limit_error",
  "overloaded_error",
]);
/** A bad key, a forbidden account, an unknown model: every run meets them. */
const SETUP_STATUSES: ReadonlySet<number> = new Set([401, 403, 404]);

// The separator is `[ -]?`, not `.?`: `.` matches `_`, and the CLI's
// informational `rate_limit_event`, printed on every run, then read as a limit.
const LIMIT_TEXT =
  /rate[ -]?limit(?:ed)?\b|rate_limit_error|\b429\b|overloaded|too many requests/i;

/** The top-level fields of one stream line this detector reads; each is decoded on its own. */
const LineSchema = Schema.Struct({
  type: Schema.optional(Schema.Unknown),
  is_error: Schema.optional(Schema.Unknown),
  api_error_status: Schema.optional(Schema.Unknown),
  api_error_type: Schema.optional(Schema.Unknown),
  duration_api_ms: Schema.optional(Schema.Unknown),
  usage: Schema.optional(Schema.Unknown),
  result: Schema.optional(Schema.Unknown),
  error: Schema.optional(Schema.Unknown),
  subagent_stats: Schema.optional(Schema.Unknown),
});
const isLine = Schema.is(LineSchema);
type Line = typeof LineSchema.Type;

const isNumber = Schema.is(Schema.Number);
const isString = Schema.is(Schema.String);
const isErrorBody = Schema.is(Schema.Struct({ type: Schema.String }));
const isSilentUsage = Schema.is(
  Schema.Struct({
    input_tokens: Schema.Literal(0),
    output_tokens: Schema.Literal(0),
  }),
);

/**
 * What a `result` event's `api_error_status` says: absent (or of another
 * type), null, or a status code. Absent and null are different facts: a
 * logged-out run has none; a refused connection has null.
 */
type Status =
  | { readonly kind: "absent" }
  | { readonly kind: "null" }
  | { readonly kind: "code"; readonly code: number };

function statusOf(line: Line): Status {
  const v = line.api_error_status;
  if (v === null) return { kind: "null" };
  return isNumber(v) ? { kind: "code", code: v } : { kind: "absent" };
}

/** Each line of `stdout` that is a JSON object, decoded; text lines are left out. */
function streamLines(stdout: string): readonly Line[] {
  return stdout.split("\n").flatMap((text) => {
    const v = parseJson(text);
    return isLine(v) ? [v] : [];
  });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const isResult = (line: Line): boolean => line.type === "result";

/** Whether a line's own error fields name a rate or usage limit. */
function lineLimited(line: Line): boolean {
  const status = statusOf(line);
  const body = isErrorBody(line.error) ? line.error.type : undefined;
  return (
    (status.kind === "code" && LIMIT_STATUSES.has(status.code)) ||
    LIMIT_TYPES.has(isString(line.api_error_type) ? line.api_error_type : "") ||
    LIMIT_TYPES.has(body ?? "")
  );
}

/** Whether an errored result was made before any model call: no API time, no tokens. */
const beforeModel = (r: Line): boolean =>
  r.duration_api_ms === 0 && isSilentUsage(r.usage);

/** A setup every run meets: logged out (no status), or a bad key or model. */
function setupStatus(status: Status): boolean {
  switch (status.kind) {
    case "absent":
      return true;
    case "null":
      return false;
    case "code":
      return SETUP_STATUSES.has(status.code);
  }
}

/** The harness's own words for an errored result. */
const messageOf = (r: Line): string =>
  (isString(r.result) ? r.result.trim() : "") || "(no message)";

/** Why a `result` event says its turn errored, or null; the words `runError` has always used. */
export function resultErrorWhy(r: Line): string | null {
  if (r.is_error !== true) return null;
  const status = statusOf(r);
  const code = status.kind === "code" ? ` (status ${String(status.code)})` : "";
  return `the result is an error${code}: ${messageOf(r)}`;
}

/** What an errored `result` event says: a limit, a setup every run meets, or this turn's error. */
function resultLoss(r: Line): ClaudeRunLoss | null {
  const why = resultErrorWhy(r);
  if (why === null) return null;
  if (lineLimited(r)) return { kind: "rate-limited", why };
  if (beforeModel(r) && setupStatus(statusOf(r)))
    return {
      kind: "setup-failed",
      why: `the harness ended before calling the model: ${messageOf(r)}`,
    };
  return { kind: "harness-error", why };
}

const hasKilled = Schema.is(
  Schema.Struct({ killed: Schema.Struct({ system: Schema.Finite }) }),
);

/** Why a `result` event says the harness stopped subagents that had not finished, or null. */
export function cutWhy(r: Line): string | null {
  const stats = r.subagent_stats;
  return hasKilled(stats) && stats.killed.system > 0
    ? `the harness stopped ${String(stats.killed.system)} subagent(s) that had not finished, so the answer was given without their work`
    : null;
}

/** The loss of a run whose subagents were cut, or null. */
function cutLoss(r: Line): ClaudeRunLoss | null {
  const why = cutWhy(r);
  return why === null ? null : { kind: "subagents-cut", why };
}

/** A limit said by a run that printed no `result`: a raw error line, or plain text. */
function unresultLoss(
  out: Readonly<RunOut>,
  lines: readonly Line[],
): ClaudeRunLoss | null {
  const limited =
    lines.length === 0
      ? LIMIT_TEXT.test(out.stderr ?? "") || LIMIT_TEXT.test(out.stdout)
      : lines.some(lineLimited);
  return limited
    ? {
        kind: "rate-limited",
        why: "the API refused the request with a rate limit",
      }
    : null;
}

/**
 * Why a Claude Code run is lost, or null for no opinion: a rate or usage
 * limit, a setup every run meets (logged out, a bad key or model), an
 * error the result reports for this turn, or subagents the harness stopped
 * before they finished. The driver's
 * `experimental_runLoss`.
 */
export function claudeRunLoss(out: Readonly<RunOut>): ClaudeRunLoss | null {
  const lines = streamLines(out.stdout);
  const result = lines.filter(isResult).at(-1);
  return result === undefined
    ? unresultLoss(out, lines)
    : (resultLoss(result) ?? cutLoss(result));
}

/** The last `result` event of a run, decoded, or undefined when it printed none. */
export const claudeResultOf = (out: Readonly<RunOut>): Line | undefined =>
  streamLines(out.stdout).filter(isResult).at(-1);
