/** The server a plugin ships is named with the plugin's name in front of it. */
import { expect, test } from "vitest";

import { claudeCodeDialect } from "./dialect.js";

const read = (token: string, servers: readonly string[] = []) =>
  claudeCodeDialect.mcpTool.read({ token, servers, place: "config" });

test("a plugin's own server is not guessed from the joined name", () => {
  // Guards: "server `plugin_han_playwright` is not declared", said of a tool
  // that works.
  expect(read("mcp__plugin_han_playwright__click")).toEqual({
    kind: "mcp",
    server: null,
    tool: "click",
  });
});

test("a declared server whose name starts the same way is still named", () => {
  expect(read("mcp__plugin_db__query", ["plugin_db"])).toEqual({
    kind: "mcp",
    server: "plugin_db",
    tool: "query",
  });
});

test("any other tool keeps the plain reading", () => {
  expect(read("mcp__github__search")).toEqual({
    kind: "mcp",
    server: "github",
    tool: "search",
  });
  expect(read("Read")).toEqual({ kind: "not-mcp" });
});
