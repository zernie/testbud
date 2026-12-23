/**
 * The permission modes `claude` starts in: the words `--permission-mode` and
 * the `permissions.defaultMode` settings key take, each by the name the init
 * line reports it under. Measured on 2.1.357: `manual` starts as `default`,
 * and an unknown word in the settings starts in `default` without a word.
 *
 * Data.
 */
import type { RunPermissionModeDefault } from "../../entries/harness/kit.js";

/** What the Claude Code live driver declares of a run's permission mode. */
export const CLAUDE_PERMISSION_MODES: RunPermissionModeDefault = {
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
