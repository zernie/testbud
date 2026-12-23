/**
 * `claudeCode(...)`: the options Claude Code takes, what it refuses in one
 * line, and the flags they become.
 */
import { describe, expect, it } from "vitest";

import { harnessParts, type Harness } from "../../core/harness-value.js";
import { assertHarness } from "../../entries/harness/kit.js";
import { claudeCodeAdapter } from "./adapter.js";
import { claudeCode, type ClaudeCodeOptions } from "./harness.js";
import { claudeRunFlags } from "./run-args.js";

/** `claudeCode` as a JavaScript caller sees it. */
const loose = (options: unknown): Harness =>
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a JavaScript caller has no types
  claudeCode(options as ClaudeCodeOptions);

const WRONG: readonly (readonly [string, unknown, string])[] = [
  [
    "a misspelled option",
    { allowedTool: ["Read"] },
    'claude-code has no option "allowedTool"; it takes tools, allowedTools, permissionMode, settings, userSettings, outputStyle',
  ],
  ["a lower-case tool", { tools: ["read"] }, 'tools lists "read"'],
  [
    "a permission rule in tools",
    { tools: ["Bash(git *)"] },
    "goes in allowedTools",
  ],
  [
    "an MCP tool in tools",
    { tools: ["mcp__a__b"] },
    "approved in allowedTools",
  ],
  [
    "the CLI's word for every tool",
    { tools: ["default"] },
    'tools lists "default"',
  ],
  [
    "an unknown mode",
    { permissionMode: "yolo" },
    "name one of default, manual, acceptEdits, auto, bypassPermissions, dontAsk, plan",
  ],
  [
    "two modes",
    {
      permissionMode: "plan",
      settings: { permissions: { defaultMode: "acceptEdits" } },
    },
    'permissionMode "plan" and settings.permissions.defaultMode "acceptEdits" name two modes',
  ],
  [
    "a blank approval",
    { allowedTools: [""] },
    "claude-code: allowedTools must be a list",
  ],
  [
    "one approval that is no list",
    { allowedTools: "Read" },
    "claude-code: allowedTools must be a list",
  ],
  [
    "user settings that are text",
    { userSettings: "{}" },
    "claude-code: userSettings must be a record",
  ],
  [
    "a style that is no path",
    { outputStyle: true },
    "claude-code: outputStyle must be the path",
  ],
];

describe("claudeCode", () => {
  it("passes the check a third party's own function goes through", () => {
    expect(() => {
      assertHarness(claudeCodeAdapter, claudeCode);
    }).not.toThrow();
  });

  it("runs on the Claude Code adapter, with every option it takes", () => {
    const options: Required<ClaudeCodeOptions> = {
      tools: ["Read", "Bash"],
      allowedTools: ["Read", "Bash(git *)", "mcp__github__get_issue"],
      permissionMode: "plan",
      settings: { permissions: { defaultMode: "plan" } },
      userSettings: { env: { A: "1" } },
      outputStyle: "styles/terse.md",
    };
    const parts = harnessParts(claudeCode(options));
    expect(parts.adapter).toBe(claudeCodeAdapter);
    expect(parts.options).toEqual(options);
    expect(parts.offers).toEqual(Object.keys(options));
  });

  it.each([
    "default",
    "manual",
    "acceptEdits",
    "auto",
    "bypassPermissions",
    "dontAsk",
    "plan",
  ] as const)("starts in the mode %s", (permissionMode) => {
    expect(() => claudeCode({ permissionMode })).not.toThrow();
  });

  it("takes no tool at all, and approves nothing", () => {
    // Guards: `[]` means none, and is not read as "not written".
    expect(
      harnessParts(claudeCode({ tools: [], allowedTools: [] })).options,
    ).toEqual({ tools: [], allowedTools: [] });
  });

  it.each(WRONG)("refuses %s", (_what, options, words) => {
    expect(() => loose(options)).toThrow(words);
  });
});

describe("what claudeCode offers", () => {
  it("is the tools and modes its evals run with", async () => {
    const { runDefaults } = await claudeCodeAdapter.liveDriver();
    const modes = runDefaults?.permissionMode;
    const known = modes?.kind === "passed" ? Object.keys(modes.reportedAs) : [];
    expect(known.length).toBeGreaterThan(0);
    // Guards: a mode a run can start in that the value refuses, or the reverse.
    for (const permissionMode of known)
      expect(() => loose({ permissionMode })).not.toThrow();
    const approved = runDefaults?.allowedTools;
    const tools = approved?.kind === "passed" ? approved.tools : [];
    expect(() => loose({ tools })).not.toThrow();
  });
});

describe("the options as flags", () => {
  it("are the ones claudeRunFlags takes, under the same names", () => {
    const { options } = harnessParts(
      claudeCode({
        permissionMode: "plan",
        tools: ["Read"],
        allowedTools: ["Read"],
      }),
    );
    expect(claudeRunFlags(options)).toEqual([
      "--permission-mode",
      "plan",
      "--tools",
      "Read",
      "--allowedTools",
      "Read",
    ]);
    expect(claudeRunFlags(harnessParts(claudeCode()).options)).toEqual([]);
  });
});
