/**
 * What a subagent returned, read from a Claude Code `stream-json` run.
 *
 * WHERE THE TEXT IS (measured with the real CLI 2.1.357 against a scripted
 * model):
 * - in the foreground, the dispatch's `tool_result` holds the return inside a
 *   frame written for the parent model ("[Subagent hand-back] …", every line
 *   of the report indented, then an agentId and a `<usage>` block). The words
 *   alone are on the same line, in `tool_use_result.content`: [] when the
 *   subagent wrote no text.
 * - a subagent that failed in the foreground comes back as an error, whose
 *   text is the harness's.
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

/** The dispatch's own result, as the stream's block carries it. */
export interface DispatchAnswer {
  readonly text: string;
  readonly isError: boolean;
}

const Unknowns = Schema.Array(Schema.Unknown);
const isAnswerLine = Schema.is(
  Schema.Struct({
    message: Schema.Struct({ content: Unknowns }),
    tool_use_result: Schema.Unknown,
  }),
);
const isLaunch = Schema.is(
  Schema.Struct({ status: Schema.Literal("async_launched") }),
);
const isReturn = Schema.is(Schema.Struct({ content: Unknowns }));
const isText = Schema.is(
  Schema.Struct({ type: Schema.Literal("text"), text: Schema.String }),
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
const ERRORED =
  "the dispatch came back as an error, so its text is Claude Code's and not the subagent's";
const NO_TEXT = "the subagent finished and wrote no text";
const FRAMED =
  "Claude Code wrote its own frame around the subagent's text, and this version does not give the text alone";
const NO_END = "the run's output does not say that the subagent finished";

const missing = (why: string): SubagentReturn => ({
  output: "",
  outputNotCaptured: { why },
});

/** What a line writes beside dispatch `id`'s result, or undefined. */
const besideResult = (events: readonly unknown[], id: string): unknown =>
  events
    .filter((e) => isAnswerLine(e))
    .find((e) =>
      e.message.content.some((b) => isAnswer(b) && b.tool_use_id === id),
    )?.tool_use_result;

const ownWords = (text: string): SubagentReturn =>
  text === "" ? missing(NO_TEXT) : { output: text };

/** What Claude Code writes around a subagent's text, in the versions seen. */
const FRAME_MARKS = ["[Subagent hand-back]", "agentId: ", "<usage>"];

/**
 * A result with no words of its own beside it (an older CLI). The frame is
 * never cut off: where it starts and ends is a guess, so framed text is not
 * reported. An answer that quotes a mark is not reported either.
 */
const unframed = (text: string): SubagentReturn =>
  FRAME_MARKS.some((mark) => text.includes(mark))
    ? missing(FRAMED)
    : ownWords(text);

const foregroundReturn = (
  beside: unknown,
  answer: DispatchAnswer,
): SubagentReturn => {
  if (answer.isError) return missing(ERRORED);
  return isReturn(beside)
    ? ownWords(
        beside.content
          .filter((p) => isText(p))
          .map((p) => p.text)
          .join(""),
      )
    : unframed(answer.text);
};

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
 * What the subagent that dispatch `id` started returned: `answer` is the
 * dispatch's own result, undefined when the stream holds none.
 */
export function subagentReturn(
  events: readonly unknown[],
  id: string,
  answer: DispatchAnswer | undefined,
): SubagentReturn {
  if (answer === undefined) return missing(NO_RESULT);
  const beside = besideResult(events, id);
  return isLaunch(beside)
    ? backgroundReturn(events, id)
    : foregroundReturn(beside, answer);
}
