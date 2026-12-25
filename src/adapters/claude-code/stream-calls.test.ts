/**
 * What became of each call of a Claude Code stream. The lines are the ones the
 * real CLI printed against a scripted model (2.1.187 to 2.1.357), cut to the
 * fields read.
 */
import { describe, expect, test } from "vitest";

import { streamSubagents, streamToolCalls } from "./stream-calls.js";

const use = (id: string, name = "Bash", parent: string | null = null) => ({
  type: "assistant",
  message: {
    content: [{ type: "tool_use", id, name, input: { command: "x" } }],
  },
  parent_tool_use_id: parent,
});

const answer = (
  id: string,
  content: unknown,
  more: Readonly<Record<string, unknown>> = {},
) => ({
  type: "user",
  message: {
    content: [
      { type: "tool_result", content, is_error: true, tool_use_id: id },
    ],
  },
  parent_tool_use_id: null,
  ...more,
});

const fine = (id: string, parent: string | null = null) => ({
  type: "user",
  message: {
    content: [{ type: "tool_result", content: "ok", tool_use_id: id }],
  },
  parent_tool_use_id: parent,
});

const end = (...denied: string[]) => ({
  type: "result",
  result: "done",
  permission_denials: denied.map((id) => ({
    tool_name: "Bash",
    tool_use_id: id,
    tool_input: {},
  })),
});

const accepted = (id: string) => ({
  tool_result_meta: [
    {
      id,
      permission_decision: { decision: "accept", source: "config" },
    },
  ],
});

const outcomes = (...lines: readonly object[]) =>
  streamToolCalls(lines.map((l) => JSON.stringify(l)).join("\n")).map(
    (c) => c.outcome,
  );
const states = (...lines: readonly object[]) =>
  outcomes(...lines).map((o) => o.state);

const HOOK = "PreToolUse:Bash hook error: [./guard.sh]: policy says no";
const UNKNOWN_TOOL =
  "<tool_use_error>Error: No such tool available: Bsh</tool_use_error>";
const NO_MATCH =
  "<tool_use_error>String to replace not found in file.</tool_use_error>";

/** One main-loop call each: what came back, whether the run lists it, the state. */
const MAIN: readonly (readonly [string, object, readonly string[], string])[] =
  [
    ["a command that ran", fine("t"), [], "succeeded"],
    ["a command that exited 1", answer("t", "Exit code 1"), [], "failed"],
    ["a hook that exits 2", answer("t", HOOK), ["t"], "denied"],
    ["a hook that answers deny", answer("t", "no"), ["t"], "denied"],
    [
      "a deny rule",
      answer("t", "Permission to use Bash with command x has been denied."),
      ["t"],
      "denied",
    ],
    [
      "a tool nobody approved",
      answer(
        "t",
        "Claude requested permissions to use mcp__p__x, but you haven't granted it yet.",
      ),
      ["t"],
      "denied",
    ],
    ["a tool that does not exist", answer("t", UNKNOWN_TOOL), [], "failed"],
    ["an edit that found no match", answer("t", NO_MATCH), [], "failed"],
    [
      "an MCP tool that errored",
      answer("t", [{ type: "text", text: "it broke" }]),
      [],
      "failed",
    ],
    ["output that imitates a refusal", answer("t", HOOK), [], "failed"],
  ];

describe("a main-loop call", () => {
  test.each(MAIN)("%s", (...[, result, denied, state]) => {
    // Guards (P0): a refusal and a failure are told apart by the CLI's list, never by wording.
    expect(states(use("t"), result, end(...denied))).toEqual([state]);
  });

  test("a list entry that names no call refuses none", () => {
    const list = {
      type: "result",
      permission_denials: [{ tool_name: "Bash" }],
    };
    // Guards: an entry testbud cannot read is not pinned on some call.
    expect(states(use("t"), answer("t", "Exit code 1"), list)).toEqual([
      "failed",
    ]);
  });

  test("parallel calls each get their own outcome", () => {
    // Guards: one refusal does not colour the call beside it.
    expect(
      states(
        use("a"),
        use("b"),
        answer("a", HOOK),
        answer("b", "Exit code 1"),
        end("a"),
      ),
    ).toEqual(["denied", "failed"]);
  });

  test("a run with several result events is read from all of them", () => {
    // Guards (P0): a run waiting for a background subagent prints one list per
    // turn, not a cumulative one, so reading the last alone loses a refusal.
    expect(
      states(
        use("a"),
        answer("a", HOOK),
        end("a"),
        use("b"),
        answer("b", HOOK),
        end("b"),
      ),
    ).toEqual(["denied", "denied"]);
  });
});

describe("a call the run does not settle", () => {
  test("no answer, or an error no list came after, is unknown", () => {
    // Guards: a run cut short never turns a possible refusal into a failure.
    for (const lines of [
      [use("t")],
      [use("t"), answer("t", HOOK)],
      [use("t"), answer("t", HOOK), { type: "result", result: "" }],
      [end(), use("t"), answer("t", HOOK)],
    ])
      expect(
        outcomes(...lines).map((o) => o.state === "unknown" && o.why),
      ).toEqual([expect.stringContaining("the run ended")]);
  });

  test("a line that says the call was let run settles it without a list", () => {
    expect(states(use("t"), answer("t", "x", accepted("t")))).toEqual([
      "failed",
    ]);
    // Guards: another call's decision is not this one's.
    expect(states(use("t"), answer("t", "x", accepted("u")))).toEqual([
      "unknown",
    ]);
  });
});

describe("a subagent's call", () => {
  const nested = { parent_tool_use_id: "agent" };
  const dispatch = {
    type: "assistant",
    message: {
      content: [
        {
          type: "tool_use",
          id: "agent",
          name: "Agent",
          input: { subagent_type: "p:reviewer", prompt: "go" },
        },
      ],
    },
  };
  const run = [
    dispatch,
    use("rule", "Bash", "agent"),
    answer("rule", "denied by rule", nested),
    use("hook", "Bash", "agent"),
    answer("hook", HOOK, nested),
    use("broke", "Bash", "agent"),
    answer("broke", "Exit code 1", { ...nested, ...accepted("broke") }),
    use("ok", "Bash", "agent"),
    fine("ok", "agent"),
    fine("agent"),
  ];
  const nestedStates = (...denied: string[]) =>
    streamSubagents(
      [...run, end(...denied)].map((l) => JSON.stringify(l)).join("\n"),
    ).map((s) => [s.name, s.toolCalls.map((c) => c.outcome.state)]);

  test("named by the list (2.1.228 on) it is denied", () => {
    expect(nestedStates("rule", "hook")).toEqual([
      ["p:reviewer", ["denied", "denied", "failed", "succeeded"]],
    ]);
  });

  test("left out of the list (2.1.187, a hook's refusal) it is unknown", () => {
    // Guards (P0): a version that does not name a nested refusal never has it
    // read as a failure.
    expect(nestedStates("rule")).toEqual([
      ["p:reviewer", ["denied", "unknown", "failed", "succeeded"]],
    ]);
  });
});

const init = (...names: readonly string[]) => ({
  type: "system",
  subtype: "init",
  mcp_servers: names.map((name) => ({ name, status: "connected" })),
});

describe("the MCP tool a call ran", () => {
  const mcpOf = (name: string, ...lines: readonly object[]) =>
    streamToolCalls(
      [...lines, use("t", name)].map((l) => JSON.stringify(l)).join("\n"),
    ).at(0)?.mcp;

  test.each([
    ["mcp__srv__echo", ["srv"], { server: "srv", tool: "echo" }],
    // Guards: a server whose name holds the separator, split in the wrong place.
    ["mcp__a__b__echo", ["a__b"], { server: "a__b", tool: "echo" }],
    // Guards: a plugin's own server, which `check.mcp` can name in full.
    [
      "mcp__plugin_p_db__q",
      ["plugin:p:db"],
      { server: "plugin_p_db", tool: "q" },
    ],
    ["Bash", ["srv"], undefined],
  ])("%s, with the servers %j", (name, servers, expected) => {
    expect(mcpOf(name, init(...servers))).toEqual(expected);
  });

  test("a stream with no init line still names the server", () => {
    expect(mcpOf("mcp__srv__echo")).toEqual({ server: "srv", tool: "echo" });
  });
});
