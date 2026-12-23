/**
 * The one builder of Claude Code's tool flags: `tools` says which built-in
 * tools exist, `allowedTools` which run without asking, and neither stands in
 * for the other. A name the CLI would drop without a word is refused.
 */
import { describe, expect, it } from "vitest";

import { claudeToolFlags, toolAvailabilityList } from "./tool-flags.js";

describe("claudeToolFlags", () => {
  it("limits with --tools and approves with --allowedTools, each on its own", () => {
    // Guards (P1, #1401): a list that only approved tools read as one that limited them.
    expect(claudeToolFlags({ allowedTools: ["Read", "Bash(git *)"] })).toEqual([
      "--allowedTools",
      "Read",
      "Bash(git *)",
    ]);
    expect(
      claudeToolFlags({ tools: ["Read", "Bash"], allowedTools: ["Read"] }),
    ).toEqual(["--tools", "Read,Bash", "--allowedTools", "Read"]);
  });

  it("tells no tools from every tool, and approves nothing without a bare flag", () => {
    // Guards: `--tools ""` is "none exist"; a bare `--allowedTools` is a usage error.
    expect(claudeToolFlags({ tools: [], allowedTools: [] })).toEqual([
      "--tools",
      "",
    ]);
    expect(claudeToolFlags({ allowedTools: [] })).toEqual([]);
  });
});

describe("toolAvailabilityList", () => {
  it("trims and dedupes the names it takes", () => {
    // Guards: silent on correct, before the refusals below.
    expect(toolAvailabilityList(["Read", "Bash", "Read", " Write "])).toEqual([
      "Read",
      "Bash",
      "Write",
    ]);
    expect(toolAvailabilityList([])).toEqual([]);
  });

  it.each([
    ["a permission rule", "Bash(git *)"],
    ["an MCP tool", "mcp__github__create_issue"],
    ["a lower-case name", "read"],
    ["the CLI's word for every tool", "default"],
  ])("refuses %s, by name", (_what, name) => {
    // Guards: 2.1.357 drops the first three and reads the last as "all tools", each without a word.
    expect(() => toolAvailabilityList(["Read", name])).toThrow(name);
  });
});
