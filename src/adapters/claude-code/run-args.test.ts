/**
 * The exact command line of each tier, and the options of a `claudeCode(...)`
 * value as flags. The two builders share one function for the options; these
 * lines pin what each of them sends, so neither moves when the other changes.
 */
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { buildAgentArgs } from "../../eval-agent-spawn.js";
import { buildClaudeArgs } from "../../harness-test.js";

const STREAM = [
  "--output-format",
  "stream-json",
  "--verbose",
  "--include-hook-events",
];

describe("a scripted test's command line", () => {
  const args = (ctx: object) =>
    buildClaudeArgs({ prompt: "go", extensions: [], ...ctx });
  const lead = ["-p", "go", ...STREAM, "--model", "claude-sonnet-4-5"];

  it("approves four tools when its spec names none", () => {
    // Guards: the test tier's own default does not follow the eval tier's list.
    expect(args({})).toEqual([
      ...lead,
      "--allowedTools",
      "Read",
      "Edit",
      "Write",
      "Bash",
    ]);
  });

  it("loads its extensions, then says its tools", () => {
    expect(
      args({
        extensions: [{ kind: "plugin", dir: "/p" }],
        tools: ["Read", "Bash"],
        allowedTools: ["Bash(git *)"],
      }),
    ).toEqual([
      ...lead,
      "--plugin-dir",
      "/p",
      "--tools",
      "Read,Bash",
      "--allowedTools",
      "Bash(git *)",
    ]);
  });
});

describe("an eval run's command line", () => {
  const base = { task: "go", cwd: "/w", timeoutMs: 1 };
  const lead = ["-p", "go", ...STREAM];

  it("says nothing nobody named", () => {
    // Guards: the default list is the resolver's to fill, never the runner's.
    expect(buildAgentArgs(base)).toEqual(lead);
  });

  it("says every option, in one order", () => {
    expect(
      buildAgentArgs({
        ...base,
        model: "haiku",
        effort: "low",
        maxBudgetUsd: 1,
        permissionMode: "plan",
        availableTools: ["Read"],
        allowedTools: ["Read", "Edit"],
        pluginDirs: ["p"],
        settingsFile: "/s.json",
      }),
    ).toEqual([
      ...lead,
      "--model",
      "haiku",
      "--effort",
      "low",
      "--max-budget-usd",
      "1",
      "--permission-mode",
      "plan",
      "--tools",
      "Read",
      "--allowedTools",
      "Read",
      "Edit",
      "--plugin-dir",
      resolve("p"),
      "--settings",
      "/s.json",
    ]);
  });

  it("gives a run with no tools none, whatever else it names", () => {
    expect(
      buildAgentArgs({
        ...base,
        experimental_noTools: true,
        permissionMode: "plan",
        availableTools: ["Bash"],
        allowedTools: ["Bash"],
        settingsFile: "/s.json",
      }),
    ).toEqual([
      ...lead,
      "--permission-mode",
      "dontAsk",
      "--tools",
      "",
      "--strict-mcp-config",
      "--settings",
      "/s.json",
    ]);
  });
});
