/**
 * What the OpenCode layout says about OpenCode, held against the vendor facts
 * its header cites: the order of its lists, the file its own CLI writes, and
 * where its MCP servers sit.
 */
import { describe, expect, it } from "vitest";

import { foldersOf, settingsFiles } from "../../core/layout-lists.js";
import { opencodeAdapter } from "./adapter.js";
import { opencodeDialect } from "./dialect.js";
import { opencodeLayout } from "./layout.js";

const dirs = (kind: "skill" | "agent" | "command") =>
  foldersOf(opencodeLayout, kind).map((f) => f.dir);

describe("the order of OpenCode's lists", () => {
  it.each(["skill", "agent", "command"] as const)(
    "puts the plural %s folder before the singular one",
    (kind) => {
      expect(dirs(kind).slice(0, 2)).toEqual([
        `.opencode/${kind}s`,
        `.opencode/${kind}`,
      ]);
    },
  );

  it("reads its own skills before the folders it shares", () => {
    expect(dirs("skill").slice(2)).toEqual([
      ".agents/skills",
      // eslint-disable-next-line local/no-harness-names -- OpenCode reads this folder itself; it is a fact about OpenCode.
      ".claude/skills",
    ]);
  });

  it("puts a file of `.opencode/` before the root one, and `.jsonc` before `.json`", () => {
    expect(settingsFiles(opencodeLayout).map((f) => f.path)).toEqual([
      ".opencode/opencode.jsonc",
      ".opencode/opencode.json",
      "opencode.jsonc",
      "opencode.json",
    ]);
  });
});

describe("OpenCode's MCP servers", () => {
  const config = `{
    // a local server
    "mcp": { "docs": { "type": "local", "command": ["docs-mcp"] }, },
  }`;

  it("sit directly under `mcp`, in each of the four config files", () => {
    // Guards: a layout that looks one key too deep finds no server at all.
    expect(opencodeLayout.mcpFiles.map((f) => f.path)).toEqual(
      settingsFiles(opencodeLayout).map((f) => f.path),
    );
    for (const { codec, key } of opencodeLayout.mcpFiles) {
      const parsed = codec.parse(config);
      expect(key).toEqual(["mcp"]);
      expect(Object.keys(parsed[key[0]] ?? {})).toEqual(["docs"]);
    }
  });

  it("have tools named by the server and the tool", () => {
    expect(
      opencodeDialect.mcpTool.read({
        token: "docs_search",
        servers: ["docs"],
        place: "model",
      }),
    ).toEqual({ kind: "mcp", server: "docs", tool: "search" });
  });
});

describe("a repository of OpenCode's own", () => {
  it.each(["opencode.json", "opencode.jsonc"])("owns %s", (file) => {
    expect(opencodeLayout.owns.files).toContain(file);
  });

  it.each(["opencode.json", ".opencode/opencode.jsonc"])(
    "is detected by %s",
    (file) => {
      expect(opencodeAdapter.detect((p) => p === file).via).toBe("settings");
    },
  );
});

describe("OpenCode's tool catalog", () => {
  it.each(["todowrite", "websearch", "apply_patch", "skill", "question"])(
    "has %s",
    (tool) => {
      expect(opencodeDialect.builtinAgentTools).toContain(tool);
    },
  );

  it("fires `session.created`, not `session.start`", () => {
    expect(opencodeDialect.hookEvents).toContain("session.created");
    expect(opencodeDialect.hookEvents).not.toContain("session.start");
  });
});
