/**
 * What a subagent returned, read from a Claude Code `stream-json` run.
 *
 * WHERE THE TEXT IS (measured with the real CLI 2.1.357 against a scripted
 * model):
 * - in the foreground, the dispatch's own `tool_result` is the return.
 * - in the background, that `tool_result` is a launch receipt, and its line
 *   says so (`tool_use_result.status: "async_launched"`). The return comes
 *   later, whole, as the `summary` of a `task_notification` that names the
 *   dispatch and sets `summary_is_report`.
 * - without `summary_is_report` the `summary` is something else: the
 *   dispatch's description (a subagent that was stopped, or that wrote no
 *   text), or the harness's account of an API error. It is never the return.
 *
 * Pure.
 */
import * as Schema from "effect/Schema";

import type { ParsedModelRun } from "../../entries/harness/kit.js";

type SubagentTrace = ParsedModelRun["subagents"][number];

/** The return, or an empty one with the reason. */
export type SubagentReturn = Pick<
  SubagentTrace,
  "output" | "outputNotCaptured"
>;

const isLaunchLine = Schema.is(
  Schema.Struct({
    message: Schema.Struct({ content: Schema.Array(Schema.Unknown) }),
    tool_use_result: Schema.Struct({
      status: Schema.Literal("async_launched"),
    }),
  }),
);
const isAnswer = Schema.is(Schema.Struct({ tool_use_id: Schema.String }));
const isNotification = Schema.is(
  Schema.Struct({
    type: Schema.Literal("system"),
    subtype: Schema.Literal("task_notification"),
    tool_use_id: Schema.String,
    status: Schema.String,
  }),
);
const isReport = Schema.is(
  Schema.Struct({
    summary: Schema.String,
    summary_is_report: Schema.Literal(true),
  }),
);

const NO_RESULT = "the run ended before the subagent returned";
const NO_END = "the run's output does not say that the subagent finished";

const missing = (why: string): SubagentReturn => ({
  output: "",
  outputNotCaptured: { why },
});

/** Did the harness answer dispatch `id` with a launch receipt? */
const launched = (events: readonly unknown[], id: string): boolean =>
  events.some(
    (e) =>
      isLaunchLine(e) &&
      e.message.content.some((b) => isAnswer(b) && b.tool_use_id === id),
  );

/** The report of the background subagent that dispatch `id` started. */
function backgroundReturn(
  events: readonly unknown[],
  id: string,
): SubagentReturn {
  const end = events
    .filter((e) => isNotification(e))
    .filter((e) => e.tool_use_id === id)
    .at(-1);
  if (end === undefined) return missing(NO_END);
  return isReport(end)
    ? { output: end.summary }
    : missing(
        `Claude Code says the background subagent ended (${end.status}) and gives no text it returned`,
      );
}

/**
 * What the subagent that dispatch `id` started returned: `answer` is the text
 * of the dispatch's own result, undefined when the stream holds none.
 */
export function subagentReturn(
  events: readonly unknown[],
  id: string,
  answer: string | undefined,
): SubagentReturn {
  if (answer === undefined) return missing(NO_RESULT);
  return launched(events, id)
    ? backgroundReturn(events, id)
    : { output: answer };
}
