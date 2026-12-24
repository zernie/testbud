/**
 * What a Codex trace says the model received (`./model-request.ts`): the
 * mapping of one request body, then the real `codex` with a marker in each
 * file it sends, read through `check.received`.
 */
import { describe, expect, test } from "vitest";

import { check } from "../../check.js";
import { runHarnessTest } from "../../entries/index.js";
import { testWithBinary } from "../../testing/binaries.test-support.js";
import { codex } from "./harness.js";
import { codexModelRequest } from "./model-request.js";
import { codexRuntime } from "./runtime.js";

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

/** An MCP server with one tool, `ping`, described as MARK_MCP. */
const MCP_SERVER = `
const answer = (id, result) => console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === "initialize")
    answer(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "m", version: "1" } });
  else if (method === "tools/list")
    answer(id, { tools: [{ name: "ping", description: "MARK_MCP", inputSchema: { type: "object" } }] });
});`;

const FILES = {
  "AGENTS.md": "MARK_ROOT",
  "a/AGENTS.md": "MARK_FOLDER",
  "a/note.txt": "MARK_RESULT",
  "server.cjs": MCP_SERVER,
  ".agents/skills/s/SKILL.md":
    "---\nname: s\ndescription: MARK_SKILL\n---\nMARK_BODY",
  ".codex/agents/a.toml":
    'name="a"\ndescription="MARK_AGENT"\ndeveloper_instructions="x"\n',
  ".codex/config.toml":
    'developer_instructions = "MARK_DEVELOPER"\n[mcp_servers.m]\ncommand = "node"\nargs = ["server.cjs"]\n',
};

testWithBinary(codexRuntime.agentBinary)(
  "check.received agrees with what real codex sent",
  { timeout: 120_000 },
  async () => {
    const run = await runHarnessTest(codex(), {
      project: { files: FILES },
      prompt: "hi",
      model: [
        { tool: "shell", input: { command: "cat a/note.txt" } },
        { text: "ok" },
      ],
      timeoutMs: 100_000,
      sandbox: { dangerouslyUnsandboxed: "a test fixture we wrote" },
    });
    const verdict = (text: string) => check.received(text).eval(run).verdict;
    // Guards: testbud#1424, each of these was sent and read as not received.
    for (const sent of [
      "MARK_ROOT",
      "MARK_SKILL",
      "MARK_DEVELOPER",
      "MARK_AGENT",
      "MARK_MCP",
      "MARK_RESULT",
    ])
      expect([sent, verdict(sent)]).toEqual([sent, "pass"]);
    // Guards: text Codex did not send still fails: a skill's body before it is
    // read, a folder's file in a run that starts at the root, and a control.
    for (const unsent of ["MARK_BODY", "MARK_FOLDER", "MARK_NOWHERE"])
      expect([unsent, verdict(unsent)]).toEqual([unsent, "fail"]);
  },
);
