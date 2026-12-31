/**
 * One Codex request as the `ModelRequest` a trace carries, so `check.received`
 * reads what the model got and not only the prompt (measured on 0.153.0 and 0.180.0):
 *
 * - `system`: the request's `instructions`, Codex's own built-in prompt.
 * - `messages`: every input item in order. Codex puts `AGENTS.md` in a user
 *   message, `developer_instructions` and the skill list in a developer one,
 *   and a tool's result in an item of its own.
 * - A message of role `tools`, first: the text the PROJECT put in the tool
 *   definitions, which is where Codex describes MCP servers and subagents. The
 *   built-in tools' own text is left out, as the Claude Code mock leaves it
 *   out: a needle that matches it proves nothing about the project (#1068).
 *   Codex sends the definitions in the request's `tools`, or, for its newer
 *   models, in an input item of type `additional_tools`; both are read here.
 *
 * Text it cannot place is kept, never dropped: an item of a type it does not
 * know, or a body that is no Responses request, becomes a message holding all
 * its text. So a new kind of item costs a loose match, not a false "not
 * received". The model's own calls hold no text, because the model wrote them.
 *
 * Pure.
 */
import * as Schema from "effect/Schema";

import type { HarnessMockHandle } from "../../entries/harness/kit.js";

type ModelRequest = HarnessMockHandle["requests"][number];
type Message = ModelRequest["messages"][number];

const isRequest = Schema.is(
  Schema.Struct({
    instructions: Schema.optional(Schema.Unknown),
    input: Schema.Array(Schema.Unknown),
    tools: Schema.optional(Schema.Unknown),
  }),
);
const isRecord = Schema.is(Schema.Record(Schema.String, Schema.Unknown));
const isMessage = Schema.is(
  Schema.Struct({ role: Schema.String, content: Schema.Unknown }),
);
const isTyped = Schema.is(Schema.Struct({ type: Schema.String }));
const isList = Schema.is(Schema.Array(Schema.Unknown));
const isToolItem = Schema.is(
  Schema.Struct({
    type: Schema.Literal("additional_tools"),
    tools: Schema.Array(Schema.Unknown),
  }),
);
const isNamed = Schema.is(Schema.Struct({ name: Schema.String }));

/** Fields that name or encode something and hold no text the model reads. */
const NOT_TEXT: ReadonlySet<string> = new Set([
  "type",
  "id",
  "call_id",
  "status",
  "image_url",
  "encrypted_content",
]);

/** Every string inside `value` the model could read, joined. */
function textIn(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(textIn).join("");
  if (!isRecord(value)) return "";
  return Object.entries(value)
    .filter(([key]) => !NOT_TEXT.has(key))
    .map(([, inner]) => textIn(inner))
    .join("");
}

/** The items the model itself wrote: a call it made. */
const MODEL_CALLS: ReadonlySet<string> = new Set([
  "function_call",
  "custom_tool_call",
  "local_shell_call",
]);

function messageOf(item: unknown): Message {
  if (isMessage(item)) return { role: item.role, text: textIn(item.content) };
  const type = isTyped(item) ? item.type : "";
  return MODEL_CALLS.has(type)
    ? { role: "assistant", text: "" }
    : { role: "tool", text: textIn(item) };
}

/** Codex names an MCP server's tools `mcp__<server>`. */
const MCP_PREFIX = "mcp__";
/** The parameter whose description lists the subagents to choose from. */
const SUBAGENT_LIST = "agent_type";

/** Every `description` text inside a tool definition, with what it describes. */
function descriptions(
  value: unknown,
  of: string,
): readonly { readonly of: string; readonly text: string }[] {
  if (Array.isArray(value)) return value.flatMap((v) => descriptions(v, of));
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([key, inner]) =>
    key === "description" && typeof inner === "string"
      ? [{ of, text: inner }]
      : descriptions(inner, key),
  );
}

/** The text the project put in the definition of one tool. */
function projectTextOf(tool: unknown): readonly string[] {
  const mcp = isNamed(tool) && tool.name.startsWith(MCP_PREFIX);
  return descriptions(tool, "")
    .filter((d) => mcp || d.of === SUBAGENT_LIST)
    .map((d) => d.text);
}

function toolMessage(tools: readonly unknown[]): readonly Message[] {
  const text = tools.flatMap(projectTextOf).join("\n");
  return text === "" ? [] : [{ role: "tools", text }];
}

function parsed(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

/** The request `body` as a trace carries it; see the header for the mapping. */
export function codexModelRequest(body: string): ModelRequest {
  const request = parsed(body);
  if (!isRequest(request))
    return { system: "", messages: [{ role: "", text: body }] };
  const { tools } = request;
  const added = request.input.filter(isToolItem);
  const listed = [
    ...(isList(tools) ? tools : []),
    ...added.flatMap((item) => item.tools),
  ];
  const said = request.input.filter((item) => !isToolItem(item));
  return {
    system: textIn(request.instructions),
    messages: [...toolMessage(listed), ...said.map(messageOf)],
    ...((isList(tools) || added.length > 0) && {
      tools: listed.flatMap((t) => (isNamed(t) ? [t.name] : [])),
    }),
  };
}
