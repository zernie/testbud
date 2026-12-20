/**
 * Which model served a Claude Code run, read off its stream-json.
 *
 * Two lines name a model. The `system`/`init` line's `model` is the spelling
 * Claude Code was asked for (an alias stays an alias), so it is what the run
 * set out to use. Each top-level `assistant` line's `message.model` is the id
 * the API answered that turn with, so the distinct ids across those lines are
 * what served the run. A subagent's turns (a `parent_tool_use_id`) are left
 * out: a subagent may run on another model by design. A `<synthetic>` turn is
 * one Claude Code wrote itself (an error notice), not a model's answer.
 *
 * Pure: a function of the stdout text.
 */
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { hasAtLeast, map } from "remeda";

import type { ParsedModelRun } from "../../entries/harness/kit.js";

/** What a parser reports as `experimental_servedModel`. */
type Served = NonNullable<ParsedModelRun["experimental_servedModel"]>;

/** The model id Claude Code gives a turn it wrote itself, not a model. */
const SYNTHETIC = "<synthetic>";

const InitLine = Schema.Struct({
  type: Schema.Literal("system"),
  subtype: Schema.Literal("init"),
  model: Schema.String,
});

const TurnLine = Schema.Struct({
  type: Schema.Literal("assistant"),
  parent_tool_use_id: Schema.optional(Schema.NullOr(Schema.String)),
  message: Schema.Struct({ model: Schema.String }),
});

const Line = Schema.Union([InitLine, TurnLine]);
const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(Line));

/** Why a run whose stream names no answering model has no served model. */
const NO_TURN_MODEL =
  "the stream has no main-agent assistant turn that names its model";

/** The model lines of `stdout`, in stream order; other lines are left out. */
function modelLines(stdout: string): readonly (typeof Line.Type)[] {
  return stdout.split("\n").flatMap((text) => Option.toArray(decodeLine(text)));
}

/** The id a line says answered a main-agent turn, if it is one. */
function answeredBy(line: typeof Line.Type): readonly string[] {
  if (line.type !== "assistant") return [];
  const model = line.message.model;
  return (line.parent_tool_use_id ?? null) === null && model !== SYNTHETIC
    ? [model]
    : [];
}

/**
 * The model that served the run whose stream-json is `stdout`: the init
 * line's model as `asked`, and every distinct id that answered a main-agent
 * turn, first seen first. Unreported when no such turn names a model.
 */
export function servedModelOf(stdout: string): Served {
  const lines = modelLines(stdout);
  const answered = [...new Set(lines.flatMap(answeredBy))];
  if (!hasAtLeast(answered, 1))
    return { state: "unreported", harness: "claude-code", why: NO_TURN_MODEL };
  const init = lines.find((line) => line.type === "system");
  return {
    state: "reported",
    value: {
      ...(init === undefined ? {} : { asked: { model: init.model } }),
      answered: map(answered, (model) => ({ model })),
    },
  };
}
