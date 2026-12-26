/**
 * What one `audit` run reports on: the project, the one plugin a repository is,
 * or a ranking of the plugins it lists. Decided from its setups
 * (`./repo-setups.ts`), so a setup that is not the target is still named.
 */
import { hasAtLeast } from "remeda";

import type { RepoPath } from "./core/frame.js";
import type { NonEmpty } from "./core/harness-evidence.js";
import type { RepoSetups, SetupOrigin } from "./setup.js";

/** Which of a repository's setups the report is on. */
export type AuditTarget =
  | { readonly kind: "project" }
  | { readonly kind: "plugin"; readonly dir: RepoPath }
  | {
      readonly kind: "ranking";
      readonly dirs: NonEmpty<RepoPath>;
      /** Whether the project has agent files too, which the ranking leaves out. */
      readonly hasOwnProject: boolean;
    };

/** Whether a marketplace of the repository publishes it. */
export const isListed = ({
  origins,
}: Readonly<{ origins: readonly SetupOrigin[] }>): boolean =>
  origins.some((o) => o.kind === "listed");

/**
 * The target for `setups`. One listed plugin is the whole repository only when
 * the project has no agent files of its own (`hasOwn`), and two or more are
 * ranked. A plugin that is only switched on is never a target: whether it
 * loads is up to the machine.
 */
export function auditTarget(
  { project, others }: Pick<RepoSetups, "project" | "others">,
  hasOwn: () => boolean,
): AuditTarget {
  const plugins = [
    ...(isListed(project) ? [project.dir] : []),
    ...others.filter(isListed).map((o) => o.dir),
  ];
  if (hasAtLeast(plugins, 2))
    return {
      kind: "ranking",
      dirs: plugins,
      hasOwnProject: !isListed(project) && hasOwn(),
    };
  const only = plugins.at(0);
  return only === undefined || isListed(project) || hasOwn()
    ? { kind: "project" }
    : { kind: "plugin", dir: only };
}
