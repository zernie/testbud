/**
 * The exact command line of each tier, and the options of a `claudeCode(...)`
 * value as flags. The two builders share one function for the options; these
 * lines pin what each of them sends, so neither moves when the other changes.
 */
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { buildAgentArgs } from "../../eval-agent-spawn.js";
import { buildClaudeArgs } from "../../harness-test.js";

const STREAM = [
  "--output-format",
  "stream-json",
  "--verbose",
  // eslint-disable-next-line local/no-rule-ids -- a Claude Code CLI flag that contains the words of a rule id, not the rule
  "--include-hook-events",
];

const EVAL = {
  base: { task: "go", cwd: "/w", timeoutMs: 1 },
  lead: ["-p", "go", ...STREAM],
};

/** A scripted test's argv, in the run directory `/r`. */
const args = (ctx: object) =>
  buildClaudeArgs({
    prompt: "go",
    runDir: "/r",
    extensions: [],
    options: {},
    ...ctx,
  });

describe("a scripted test's command line", () => {
  const lead = ["-p", "go", ...STREAM, "--model", "claude-sonnet-4-5"];

  it("approves the tools a scripted turn may call when no list is given", () => {
    // Guards: a scripted Skill or NotebookEdit call is not refused for permission.
    expect(args({})).toEqual([
      ...lead,
      "--allowedTools",
      "Read",
      "Edit",
      "Write",
      "NotebookEdit",
      "Bash",
      "Skill",
    ]);
  });

  it("says every option of the harness, in the order an eval says them", () => {
    expect(
      args({
        extensions: [{ kind: "plugin", dir: "/p" }],
        options: {
          permissionMode: "plan",
          tools: ["Read", "Bash"],
          allowedTools: ["Bash(git *)"],
          settings: { model: "x" },
          userSettings: { model: "y" },
        },
      }),
    ).toEqual([
      ...lead,
      "--permission-mode",
      "plan",
      "--tools",
      "Read,Bash",
      "--allowedTools",
      "Bash(git *)",
      "--plugin-dir",
      "/p",
      "--settings",
      join("/r", "settings.json"),
    ]);
  });
});

describe("the extensions on a scripted test's command line", () => {
  it("loads every loose skills folder as one plugin, at the run directory", () => {
    const skills = (dir: string) => ({ kind: "skills", dir });
    const argv = args({
      extensions: [skills("/a"), { kind: "plugin", dir: "/p" }, skills("/b")],
    });
    const dirs = argv.flatMap((a, i) =>
      a === "--plugin-dir" ? [argv[i + 1]] : [],
    );
    // Guards: two folders of loose skills never become two plugins of one name.
    expect(new Set(dirs)).toEqual(new Set(["/p", "/r"]));
    expect(dirs).toHaveLength(2);
  });
});

describe("an eval run's command line", () => {
  const { base, lead } = EVAL;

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
});

describe("an eval run with no tools", () => {
  const { base, lead } = EVAL;

  it("has none, whatever else it names", () => {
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
      // eslint-disable-next-line local/no-rule-ids -- a Claude Code CLI flag that contains the words of a rule id, not the rule
      "--strict-mcp-config",
      "--settings",
      "/s.json",
    ]);
  });
});
