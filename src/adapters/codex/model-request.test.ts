/**
 * What a Codex trace says the model received (`./model-request.ts`): the
 * mapping of one request body. The real `codex` is asked in
 * `model-request.real-agent.test.ts`.
 */
import { describe, expect, test } from "vitest";

import { codexModelRequest } from "./model-request.js";

const message = (role: string, ...texts: readonly string[]) => ({
  type: "message",
  id: "ID",
  role,
  content: texts.map((text) => ({ type: "input_text", text })),
});

const read = (body: unknown) => codexModelRequest(JSON.stringify(body));

describe("codexModelRequest", () => {
  test("keeps the instructions and every message, in order and with its role", () => {
    const input = [message("developer", "a", "b"), message("user", "c")];
    // Guards: testbud#1424, where only the last user message was kept.
    expect(read({ instructions: "built in", input })).toEqual({
      system: "built in",
      messages: [
        { role: "developer", text: "ab" },
        { role: "user", text: "c" },
      ],
    });
  });

  test("keeps a tool's result and leaves out the arguments the model wrote", () => {
    const input = [
      { type: "function_call", call_id: "1", name: "x", arguments: "WROTE" },
      { type: "function_call_output", call_id: "1", output: "RESULT" },
      {
        type: "custom_tool_call_output",
        call_id: "2",
        output: [{ type: "input_text", text: "PART" }],
      },
    ];
    // Guards: a needle in a call's own arguments is not "the model was told".
    expect(read({ input }).messages).toEqual([
      { role: "assistant", text: "" },
      { role: "tool", text: "RESULT" },
      { role: "tool", text: "PART" },
    ]);
  });
});

describe("codexModelRequest: tools sent as an input item", () => {
  test("reads tools sent as an input item, as Codex's newer models get them", () => {
    const ping = { type: "function", name: "ping", description: "MINE" };
    const item = {
      type: "additional_tools",
      role: "developer",
      tools: [
        { type: "custom", name: "exec", description: "BUILT_IN" },
        { type: "namespace", name: "mcp__m", tools: [ping] },
      ],
    };
    // Guards: a needle in Codex's own tool text is not "the model was told".
    expect(read({ input: [item, message("user", "hi")] })).toEqual({
      system: "",
      messages: [
        { role: "tools", text: "MINE" },
        { role: "user", text: "hi" },
      ],
      tools: ["exec", "mcp__m"],
    });
  });
});

describe("codexModelRequest: what it keeps and what it leaves out", () => {
  test("keeps the project's tool text and leaves out Codex's own", () => {
    const role = { type: "string", description: "MINE" };
    const tools = [
      { type: "function", name: "exec_command", description: "BUILT_IN" },
      {
        type: "namespace",
        name: "agents",
        description: "BUILT_IN",
        tools: [{ name: "spawn", parameters: { agent_type: role } }],
      },
      {
        type: "namespace",
        name: "mcp__m",
        description: "SERVER",
        tools: [{ name: "t", description: "TOOL" }],
      },
      { type: "web_search" },
    ];
    const request = read({ input: [], tools });
    // Guards: testbud#1068, a check must not pass on the harness's own text.
    expect(request.messages).toEqual([
      { role: "tools", text: "MINE\nSERVER\nTOOL" },
    ]);
    expect(request.tools).toEqual(["exec_command", "agents", "mcp__m"]);
  });

  test("text it cannot place is kept, so it never reads as not received", () => {
    // Guards: an item type this file does not know still shows its text.
    expect(read({ input: [{ type: "new", deep: { x: ["KEPT"] } }] })).toEqual({
      system: "",
      messages: [{ role: "tool", text: "KEPT" }],
    });
    // Guards: a body that is no Responses request keeps its text too, and
    // offers no tool list rather than an empty one.
    for (const body of ["{not json KEPT", '{"prompt":"KEPT"}'])
      expect(codexModelRequest(body)).toEqual({
        system: "",
        messages: [{ role: "", text: body }],
      });
  });
});
