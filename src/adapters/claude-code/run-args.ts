/**
 * What a `claude` run may do with tools, as command-line flags: the one
 * function both tiers (the scripted-model test and the real-model eval) build
 * them with, and the one list of what a run approves when nobody says.
 *
 * Pure.
 */
import { join } from "node:path";

import type { HarnessWorld } from "../../entries/harness/kit.js";
import { claudeToolFlags } from "./tool-flags.js";

/**
 * The tools a run approves in advance when it names none. With nobody to ask,
 * a call that is not approved is refused, so the list holds every built-in
 * tool that edits or runs: an agent that cannot edit would fail every task
 * that needs one.
 */
export const CLAUDE_APPROVED_TOOLS: readonly string[] = [
  "Read",
  "Edit",
  "Write",
  "NotebookEdit",
  "Bash",
  "Skill",
];

/** The file a scripted test's `settings` are written to, for `--settings`: beside the project copy, never in it. */
export const claudeSettingsFile = (runDir: string): string =>
  join(runDir, "settings.json");

/**
 * What `--plugin-dir` takes for a scripted test's extensions: each plugin's own
 * directory, and the run directory once for all the loose skills, whose
 * manifest there lists them (`prepareWorld`).
 */
export const claudePluginDirs = ({
  runDir,
  extensions,
}: Pick<HarnessWorld, "runDir" | "extensions">): readonly string[] => {
  const plugins = extensions.filter((e) => e.kind !== "skills");
  return [
    ...plugins.map((e) => e.dir),
    ...(plugins.length === extensions.length ? [] : [runDir]),
  ];
};

/** The options of a run that `claude` takes as flags. */
export interface ClaudeRunOptions {
  /** `--permission-mode`. Absent: none is passed, so the mode the settings say stands. */
  readonly permissionMode?: string;
  /** `--tools`: which built-in tools exist. Absent: every one, `[]`: none. */
  readonly tools?: readonly string[];
  /** `--allowedTools`: which calls run without asking. Absent or `[]`: none. */
  readonly allowedTools?: readonly string[];
  /** `--plugin-dir`, once for each. */
  readonly pluginDirs?: readonly string[];
  /** `--settings`: the file that holds the run's `settings`. */
  readonly settingsFile?: string;
  /**
   * The run has no tool at all: no built-in one exists, no MCP server but the
   * built-in ones loads, and any call left is denied rather than accepted.
   * `permissionMode`, `tools` and `allowedTools` are then not read.
   */
  readonly noTools?: boolean;
}

const NO_TOOL_FLAGS: readonly string[] = [
  "--permission-mode",
  "dontAsk",
  "--tools",
  "",
  // eslint-disable-next-line local/no-rule-ids -- a Claude Code CLI flag that contains the words of a rule id, not the rule
  "--strict-mcp-config",
];

/** `flag value`, or nothing where there is no value. */
const flag = (name: string, value: string | undefined): readonly string[] =>
  value === undefined ? [] : [name, value];

function permissionFlags(o: ClaudeRunOptions): readonly string[] {
  if (o.noTools === true) return NO_TOOL_FLAGS;
  const { tools, allowedTools = [] } = o;
  return [
    ...flag("--permission-mode", o.permissionMode),
    ...claudeToolFlags({ tools, allowedTools }),
  ];
}

/** The flags of one `claude` run that say its options. */
export const claudeRunFlags = (o: ClaudeRunOptions): readonly string[] => [
  ...permissionFlags(o),
  ...(o.pluginDirs ?? []).flatMap((dir) => ["--plugin-dir", dir]),
  ...flag("--settings", o.settingsFile),
];
