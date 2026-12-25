/**
 * The tool calls of a Claude Code `stream-json` run, each joined to its result
 * and to what became of it. One reader for the main loop and for subagents.
 *
 * WHERE THE OUTCOME COMES FROM (measured with the real CLI against a scripted
 * model on 2.1.187, 2.1.228, 2.1.300 and 2.1.357):
 * - a `result` event's `permission_denials` names, by `tool_use_id`, every main
 *   loop call the CLI refused: a hook, a rule, no approval. The wording of the
 *   refusal differs by version, so it is never read.
 * - a run that waits for a background subagent prints SEVERAL `result` events,
 *   each naming only its own turn's refusals, so all of them are read.
 * - 2.1.187 leaves a SUBAGENT's hook refusals out of that list (later versions
 *   name them). So an errored subagent call that no list names is `failed` only
 *   when its own line says the CLI let it run (`permission_decision`, 2.1.300
 *   on), else `unknown`.
 *
 * Pure.
 */
import * as Schema from "effect/Schema";

import type { ParsedModelRun } from "../../entries/harness/kit.js";
import { plainMcpNames } from "./mcp-names.js";
import { subagentReturn } from "./subagent-return.js";
import { bashCommandOf } from "./trace-facts.js";

type ToolCall = ParsedModelRun["toolCalls"][number];
type CallOutcome = ToolCall["outcome"];
type SubagentTrace = ParsedModelRun["subagents"][number];

const Unknowns = Schema.Array(Schema.Unknown);

/** A stream line that carries message blocks. */
const isMessageLine = Schema.is(
  Schema.Struct({ message: Schema.Struct({ content: Unknowns }) }),
);
const isNestedLine = Schema.is(
  Schema.Struct({ parent_tool_use_id: Schema.String }),
);
const Loose = Schema.optional(Schema.Unknown);
const isToolUse = Schema.is(
  Schema.Struct({
    type: Schema.Literal("tool_use"),
    name: Schema.String,
    id: Loose,
    input: Loose,
  }),
);
const isToolResult = Schema.is(
  Schema.Struct({
    type: Schema.Literal("tool_result"),
    tool_use_id: Loose,
    content: Loose,
    is_error: Loose,
  }),
);
const isDenial = Schema.is(Schema.Struct({ tool_use_id: Schema.String }));
const isDenialList = Schema.is(
  Schema.Struct({
    type: Schema.Literal("result"),
    permission_denials: Unknowns,
  }),
);
const isMetaLine = Schema.is(Schema.Struct({ tool_result_meta: Unknowns }));
const isAccepted = Schema.is(
  Schema.Struct({
    id: Schema.String,
    permission_decision: Schema.Struct({ decision: Schema.Literal("accept") }),
  }),
);
const isInit = Schema.is(
  Schema.Struct({
    type: Schema.Literal("system"),
    subtype: Schema.Literal("init"),
    mcp_servers: Schema.Array(Schema.Struct({ name: Schema.String })),
  }),
);
const isDispatchInput = Schema.is(
  Schema.Struct({ subagent_type: Schema.String }),
);
const isTextPart = Schema.is(Schema.Struct({ text: Schema.String }));

const text = (v: unknown): string => (typeof v === "string" ? v : "");

const partText = (part: unknown): string =>
  isTextPart(part) ? part.text : text(part);

const contentText = (content: unknown): string =>
  Array.isArray(content) ? content.map(partText).join("") : text(content);

function parseJson(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

/** One stream line, parsed, with its place in the stream. */
interface Line {
  readonly at: number;
  readonly value: unknown;
}

/** A call's result as the stream carries it. */
interface CallResult {
  readonly at: number;
  readonly text: string;
  readonly isError: boolean;
  /** The line itself says the CLI let the call run. */
  readonly accepted: boolean;
}

/** A tool use: its id, and the dispatch it ran under when a subagent made it. */
interface CallUse {
  readonly id: string;
  readonly parent: string | undefined;
  readonly name: string;
  readonly input: unknown;
}

const parentOf = (value: unknown): string | undefined =>
  isNestedLine(value) ? value.parent_tool_use_id : undefined;

/** A result is looked up within its own loop: an id-less one never crosses over. */
const keyOf = (parent: string | undefined, id: string): string =>
  JSON.stringify([parent ?? null, id]);

const blocksOf = (value: unknown): readonly unknown[] =>
  isMessageLine(value) ? value.message.content : [];

const usesOf = ({ value }: Line): readonly CallUse[] =>
  blocksOf(value)
    .filter((b) => isToolUse(b))
    .map((b) => ({
      id: text(b.id),
      parent: parentOf(value),
      name: b.name,
      input: b.input,
    }));

const acceptedOn = (value: unknown, id: string): boolean =>
  isMetaLine(value) &&
  value.tool_result_meta.some((m) => isAccepted(m) && m.id === id);

const resultsOf = ({
  at,
  value,
}: Line): readonly (readonly [string, CallResult])[] =>
  blocksOf(value)
    .filter((b) => isToolResult(b))
    .map((b) => {
      const id = text(b.tool_use_id);
      const result = {
        at,
        text: contentText(b.content),
        isError: b.is_error === true,
        accepted: acceptedOn(value, id),
      };
      return [keyOf(parentOf(value), id), result];
    });

/** What the run's `result` events say of refusals. */
interface Refusals {
  readonly ids: ReadonlySet<string>;
  /** Where the last list stands: a call answered after it is on none. */
  readonly lastAt: number;
}

function refusalsOf(lines: readonly Line[]): Refusals {
  const lists = lines.flatMap(({ at, value }) =>
    isDenialList(value) ? [{ at, denials: value.permission_denials }] : [],
  );
  const ids = lists
    .flatMap((l) => l.denials)
    .flatMap((d) => (isDenial(d) ? [d.tool_use_id] : []));
  return {
    ids: new Set(ids),
    lastAt: lists.at(-1)?.at ?? -1,
  };
}

const NO_RESULT = "the run ended before Claude Code answered the call";
const NO_LIST =
  "the call came back as an error, and the run ended before Claude Code listed the calls it refused";
const NESTED =
  "a subagent's call came back as an error, and this Claude Code version does not say whether it was refused";

const unknown = (why: string): CallOutcome => ({ state: "unknown", why });

/** An errored call no list names: it failed, unless the lists cannot say so. */
function erroredOutcome(
  use: CallUse,
  result: CallResult,
  refusals: Refusals,
): CallOutcome {
  if (result.accepted) return { state: "failed" };
  if (result.at > refusals.lastAt) return unknown(NO_LIST);
  return use.parent === undefined ? { state: "failed" } : unknown(NESTED);
}

function outcomeOf(
  use: CallUse,
  result: CallResult | undefined,
  refusals: Refusals,
): CallOutcome {
  if (refusals.ids.has(use.id)) return { state: "denied" };
  if (result === undefined) return unknown(NO_RESULT);
  return result.isError
    ? erroredOutcome(use, result, refusals)
    : { state: "succeeded" };
}

/** A tool use of the run, with the `ToolCall` a trace carries for it. */
interface StreamCall {
  readonly use: CallUse;
  readonly call: ToolCall;
  /** The call's result, undefined when the stream holds none. */
  readonly result: CallResult | undefined;
}

/** The run's servers, spelled as a tool's name holds them (`plugin:p:s` → `plugin_p_s`). */
const serversOf = (lines: readonly Line[]): readonly string[] =>
  lines
    .flatMap(({ value }) => (isInit(value) ? value.mcp_servers : []))
    .map((s) => s.name.replace(/[^a-zA-Z0-9_-]/g, "_"));

/** The MCP tool a call's name says it ran. */
function mcpOf(token: string, servers: readonly string[]): ToolCall["mcp"] {
  const ref = plainMcpNames.read({ token, servers, place: "model" });
  return ref.kind === "mcp" && ref.server !== null && ref.tool !== null
    ? { server: ref.server, tool: ref.tool }
    : undefined;
}

const linesOf = (streamJson: string): readonly Line[] =>
  streamJson.split("\n").map((line, at) => ({ at, value: parseJson(line) }));

/** Every tool use of the stream, subagents' included, in order. */
function streamCalls(lines: readonly Line[]): readonly StreamCall[] {
  const results = new Map(lines.flatMap(resultsOf));
  const refusals = refusalsOf(lines);
  const servers = serversOf(lines);
  return lines.flatMap(usesOf).map((use) => {
    const result = results.get(keyOf(use.parent, use.id));
    const shell = bashCommandOf(use.name, use.input);
    const mcp = mcpOf(use.name, servers);
    const call = {
      name: use.name,
      input: use.input,
      resultText: result?.text ?? "",
      outcome: outcomeOf(use, result, refusals),
      ...(shell === undefined ? {} : { shell }),
      ...(mcp === undefined ? {} : { mcp }),
    };
    return { use, call, result };
  });
}

/** The tools the agent invoked, subagents' included; none for non-stream output. */
export const streamToolCalls = (streamJson: string): readonly ToolCall[] =>
  streamCalls(linesOf(streamJson)).map((c) => c.call);

/**
 * Recover sub-agent runs as nested traces. A subagent-dispatch tool call (the
 * `Agent` tool on the live CLI — older docs say `Task` — carrying an
 * `input.subagent_type`) spawns a subagent whose own events the CLI tags with a
 * top-level `parent_tool_use_id` = the dispatch tool-use id. Those tagged calls
 * are grouped under their dispatch, named by `subagent_type`. The INPUT FIELD
 * is matched, not the tool name, so a rename cannot break it. Under
 * `--plugin-dir` the value is namespaced `plugin:agent`; `check.subagent`
 * matches the bare name, so the full id is preserved here. What the subagent
 * returned is read by `./subagent-return.ts`. Empty for a harness that emits no
 * `parent_tool_use_id` (e.g. Codex).
 */
export function streamSubagents(streamJson: string): readonly SubagentTrace[] {
  const lines = linesOf(streamJson);
  const events = lines.map((l) => l.value);
  const calls = streamCalls(lines);
  return calls.flatMap(({ use, result }) =>
    use.parent === undefined && isDispatchInput(use.input)
      ? [
          {
            name: use.input.subagent_type,
            toolCalls: calls
              .filter((c) => c.use.parent === use.id)
              .map((c) => c.call),
            ...subagentReturn(events, use.id, result),
          },
        ]
      : [],
  );
}
