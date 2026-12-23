/**
 * `claudeCode({ ... })`: Claude Code as the harness of a run, with its own
 * options. Beside `adapter.ts`, not in it: the hook runtime reads the adapter
 * on every tool call and never chooses a harness.
 */
import {
  harnessOf,
  type Harness,
  type SharedHarnessOptions,
} from "../../entries/harness/kit.js";
import { claudeCodeAdapter } from "./adapter.js";
import type { ClaudeCodeBuiltinTool } from "./dialect.js";
import {
  CLAUDE_PERMISSION_MODES,
  type ClaudeCodePermissionMode,
} from "./permission-modes.js";
import { CLAUDE_TOOL_NAMES } from "./tool-flags.js";

/**
 * The options of a Claude Code run, for {@link claudeCode}. `tools` takes any
 * capitalised name, so a tool newer than testbud's own list compiles.
 *
 * @public
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- a named interface, so the harness can get an option of its own
export interface ClaudeCodeOptions extends Pick<
  SharedHarnessOptions<
    ClaudeCodeBuiltinTool | (Capitalize<string> & {}),
    ClaudeCodePermissionMode
  >,
  | "tools"
  | "allowedTools"
  | "permissionMode"
  | "settings"
  | "userSettings"
  | "outputStyle"
> {}

/**
 * Claude Code as the harness of a run, with its own options.
 *
 * ```ts
 * claudeCode({ allowedTools: ["Read", "Bash(git *)"], permissionMode: "plan" });
 * ```
 *
 * Throws one line for an option Claude Code does not have, a tool or a mode
 * that is not one of its own, or two different modes in `permissionMode` and
 * `settings.permissions.defaultMode`.
 *
 * @public
 */
export const claudeCode: (options?: ClaudeCodeOptions) => Harness =
  harnessOf<ClaudeCodeOptions>(claudeCodeAdapter, {
    options: {
      tools: CLAUDE_TOOL_NAMES,
      allowedTools: true,
      permissionMode: CLAUDE_PERMISSION_MODES,
      settings: true,
      userSettings: true,
      outputStyle: true,
    },
  });
