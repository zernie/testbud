/** The spelling of MCP tools most harnesses use, and reading it back. */
import { describe, expect, test } from "vitest";

import { joinedMcpNames, type McpToolRef } from "./mcp-names.js";

const place = "config" as const;
const prefixed = joinedMcpNames("mcp__", "__");
const bare = joinedMcpNames("", "_");

const mcp = (server: string, tool: string | null): McpToolRef => ({
  kind: "mcp",
  server,
  tool,
});
const NOT_MCP: McpToolRef = { kind: "not-mcp" };
const UNKNOWN: McpToolRef = { kind: "unknown" };

describe("joinedMcpNames with a prefix", () => {
  test.each<[string, readonly string[], McpToolRef]>([
    ["mcp__github__search", [], mcp("github", "search")],
    // Every way to grant a whole server.
    ["mcp__github", [], mcp("github", null)],
    ["mcp__github__*", [], mcp("github", null)],
    ["mcp__github__.*", [], mcp("github", null)],
    // A declared server says where a name with two readings is split.
    ["mcp__a__b__c", [], mcp("a", "b__c")],
    ["mcp__a__b__c", ["a__b"], mcp("a__b", "c")],
    ["mcp__a__b__c", ["a", "a__b"], mcp("a__b", "c")],
    ["mcp__a__b", ["a__b"], mcp("a__b", null)],
    // A character no name holds: the token is a pattern or plain text.
    ["mcp__a.b__c", [], NOT_MCP],
    ["mcp__github__x y", [], NOT_MCP],
    ["mcp__", [], NOT_MCP],
    ["Read", [], NOT_MCP],
    // The right word in the wrong case is not something to judge.
    ["MCP__github__search", [], UNKNOWN],
  ])("%s, declared %j", (token, servers, expected) => {
    // Guards: a checked tool list read as something it does not say.
    expect(prefixed.read({ token, servers, place })).toEqual(expected);
  });
});

describe("joinedMcpNames without a prefix", () => {
  test.each<[string, readonly string[], McpToolRef]>([
    ["github_search", ["github"], mcp("github", "search")],
    ["github_*", ["github"], mcp("github", null)],
    ["my_server_run", ["my", "my_server"], mcp("my_server", "run")],
    // Nothing in the name says MCP: only a declared server can.
    ["github_search", [], UNKNOWN],
    ["github", ["github"], UNKNOWN],
    // No separator, so no two names are joined in it.
    ["bash", ["github"], NOT_MCP],
  ])("%s, declared %j", (token, servers, expected) => {
    // Guards: a built-in tool called an MCP tool, or the reverse.
    expect(bare.read({ token, servers, place })).toEqual(expected);
  });
});

test.each(
  [prefixed, bare].flatMap((names) =>
    [
      ["github", "search"],
      ["my-server", "a_b"],
      ["a__b", "c__d"],
      ["a_", "_b"],
    ].map(([server, tool]) => ({ names, server, tool })),
  ),
)("$server / $tool built into a name reads back", ({ names, server, tool }) => {
  const token = names.name({ server, tool, place });
  // Guards: `name` and `read` disagreeing about one spelling.
  expect(names.read({ token, servers: [server], place })).toEqual(
    mcp(server, tool),
  );
});
