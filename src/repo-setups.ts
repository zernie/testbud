/**
 * The list of setups a repository is. Computed once and read by the audit
 * command (what to report on), the empty check (is there anything here) and
 * the check for unread folders (whose folder is this), so the three cannot
 * give different answers.
 */
import { partition } from "remeda";

import type { FileView } from "./core/file-view.js";
import { frameAt } from "./core/frame.js";
import type { PluginLayout } from "./core/layout.js";
import type { ExcludeSet } from "./exclude.js";
import { nestedFolders } from "./nested-setups.js";
import { namedPlugins } from "./plugin-setups.js";
import { originsOf, setupsOf, type RepoSetups } from "./setup.js";

/** Whose files to look for, and what of the repository to leave out. */
export interface SetupsInput {
  readonly layouts: readonly PluginLayout[];
  readonly excludes?: ExcludeSet;
}

/** Every setup of the repository `view` holds. */
export function repoSetups(
  view: FileView,
  { layouts, excludes }: SetupsInput,
): RepoSetups {
  const { found, unresolved } = namedPlugins(view, layouts);
  const top = view.realpath(view.root) ?? view.root;
  const [project, others] = partition(
    [...found, ...nestedFolders(view, layouts, excludes)],
    (m) => m.real === top,
  );
  return {
    project: {
      dir: frameAt(view.root).repo(view.root),
      origins: originsOf(project),
    },
    others: setupsOf(view.root, others),
    unresolved,
  };
}
