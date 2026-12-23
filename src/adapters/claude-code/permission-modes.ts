/**
 * The permission modes `claude` starts in: the words `--permission-mode` and
 * the `permissions.defaultMode` settings key take, each by the name the init
 * line reports it under. Measured on 2.1.357: `manual` starts as `default`,
 * and an unknown word in the settings starts in `default` without a word.
 *
 * Data.
 */
import type { OfferedModes } from "../../entries/harness/kit.js";

/**
 * A permission mode a Claude Code run can start in. `manual` is another word
 * for `default`.
 *
 * @public
 */
export type ClaudeCodePermissionMode =
  | "default"
  | "manual"
  | "acceptEdits"
  | "auto"
  | "bypassPermissions"
  | "dontAsk"
  | "plan";

/** What Claude Code declares of a run's permission mode: to its evals and to `claudeCode(...)`. */
export const CLAUDE_PERMISSION_MODES: OfferedModes<ClaudeCodePermissionMode> = {
  kind: "passed",
  default: "default",
  reportedAs: {
    default: "default",
    manual: "default",
    acceptEdits: "acceptEdits",
    auto: "auto",
    bypassPermissions: "bypassPermissions",
    dontAsk: "dontAsk",
    plan: "plan",
  },
  settingsKey: ["permissions", "defaultMode"],
};
