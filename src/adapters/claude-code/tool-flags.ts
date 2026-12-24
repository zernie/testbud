/**
 * The `claude` flags that say which tools a run has and which it approves: the
 * one place both tiers (the scripted-model test and the real-model eval) build
 * them, so the same words mean the same run on either.
 *
 *   tools         which built-in tools EXIST (`--tools`); absent: all of them
 *   allowedTools  which run without asking (`--allowedTools`); never a limit
 *
 * Pure.
 */
import type { BuiltInToolNames } from "../../entries/harness/kit.js";

/**
 * How Claude Code spells its built-in tools. `--tools` takes a name and drops
 * what it does not know without a word: a permission rule (`Bash(git *)`), a
 * lower-case `read` and a typo each start the run with that tool missing, and
 * the word `default` restores every tool. So only a name of this shape is
 * passed, and what the init line reports is compared after the run. The two
 * aliases are the ones 2.1.357 reports under another name.
 */
export const CLAUDE_TOOL_NAMES: BuiltInToolNames = {
  name: /^[A-Z][A-Za-z0-9]*$/,
  why: "tools lists built-in tools by their bare names (Bash, Read). A permission rule such as Bash(git *) goes in allowedTools, with its tool's name in tools. An MCP tool exists wherever its server is configured, so it is approved in allowedTools and never listed in tools",
  reportedAs: { Agent: "Task", KillShell: "TaskStop" },
};

/**
 * The names `--tools` takes for a `tools` list: trimmed and deduplicated. A
 * name that is not a built-in tool's is refused, since the CLI would start the
 * run without it and say nothing.
 */
export function toolAvailabilityList(
  tools: readonly string[],
): readonly string[] {
  const names = tools.map((entry) => entry.trim()).filter((n) => n !== "");
  const other = names.find((name) => !CLAUDE_TOOL_NAMES.name.test(name));
  if (other !== undefined)
    throw new Error(
      `tools: "${other}" is not the name of a built-in tool: ${CLAUDE_TOOL_NAMES.why}`,
    );
  return [...new Set(names)];
}

/** What a run says of its tools. */
export interface ToolFlagsInput {
  /** Which built-in tools exist; absent: every one, `[]`: none. */
  readonly tools?: readonly string[];
  /** Which tools run without asking. */
  readonly allowedTools: readonly string[];
}

/**
 * The tool flags of one `claude` run. An empty `allowedTools` approves
 * nothing, so its flag is left out: a bare `--allowedTools` exits before any
 * model turn.
 */
export const claudeToolFlags = (a: ToolFlagsInput): readonly string[] => [
  ...(a.tools === undefined
    ? []
    : ["--tools", toolAvailabilityList(a.tools).join(",")]),
  ...(a.allowedTools.length === 0 ? [] : ["--allowedTools", ...a.allowedTools]),
];
