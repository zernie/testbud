/**
 * What a Codex trace says the model received (`./model-request.ts`), asked of
 * the real `codex`: a marker in each file it sends, read through
 * `check.received`. In the nightly run on the newest Codex by its name.
 */
import { expect } from "vitest";

import { check } from "../../check.js";
import { runHarnessTest } from "../../entries/index.js";
import { testWithBinary } from "../../testing/binaries.test-support.js";
import { codex } from "./harness.js";
import { codexRuntime } from "./runtime.js";

/** An MCP server with one tool, `ping`, described as MARK_MCP. */
const MCP_SERVER = `
const answer = (id, result) => console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === "initialize")
    answer(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "m", version: "1" } });
  else if (method === "tools/list")
    answer(id, { tools: [{ name: "ping", description: "MARK_MCP", inputSchema: { type: "object" } }] });
  // A client may open with a request this server does not know, and waits for the answer.
  else if (id !== undefined)
    console.log(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } }));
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
    'developer_instructions = "MARK_DEVELOPER"\n[mcp_servers.m]\ncommand = "node"\nargs = ["server.cjs"]\n[features]\nomit_skill_descriptions = false\n',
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
