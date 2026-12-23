/**
 * What Claude Code says a run started with, read off the `system`/`init` line
 * that opens its stream-json: the tools it offers the agent, and the
 * permission mode it starts in.
 *
 * Pure: a function of the stdout text.
 */
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as R from "remeda";

import type { ParsedModelRun } from "../../entries/harness/kit.js";

/** What a parser reports as `experimental_startedWith`. */
type Started = NonNullable<ParsedModelRun["experimental_startedWith"]>;

const InitLine = Schema.Struct({
  type: Schema.Literal("system"),
  subtype: Schema.Literal("init"),
  tools: Schema.optional(Schema.Array(Schema.String)),
  permissionMode: Schema.optional(Schema.String),
});
const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(InitLine));

/** The first init line of `stdout`, or undefined. */
const initOf = (stdout: string): typeof InitLine.Type | undefined =>
  stdout.split("\n").flatMap((text) => Option.toArray(decodeLine(text)))[0];

/** What the run whose stream-json is `stdout` started with; unreported with no init line. */
export function startedWithOf(stdout: string): Started {
  const init = initOf(stdout);
  if (init === undefined)
    return {
      state: "unreported",
      harness: "claude-code",
      why: "the stream has no init line",
    };
  return {
    state: "reported",
    value: R.pickBy(R.pick(init, ["tools", "permissionMode"]), R.isDefined),
  };
}
