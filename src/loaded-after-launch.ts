/**
 * The instruction files each harness loads after launch, and where it cuts
 * them: a fact of the repository (`RepoFacts.loadedAfterLaunch`).
 */
import type { LoadedAfterLaunch } from "./core/repo-facts.js";
import { measureOnDemand } from "./scan.js";
import type { RepoSource } from "./repo-source.js";

/** Whether a path from the root is the scanned folder or inside it. */
const isInside = (path: string, scope: string): boolean =>
  scope === "." || path === scope || path.startsWith(`${scope}/`);

/** Each harness of the run, its files that load after launch heaviest first. */
export const loadedAfterLaunch = (
  from: Readonly<
    Pick<
      RepoSource,
      "view" | "harnesses" | "excludes" | "scope" | "folderFiles"
    >
  >,
): readonly LoadedAfterLaunch[] =>
  from.harnesses.map((harness) => {
    const check = measureOnDemand(from.view, harness, {
      folderFiles: from.folderFiles(harness.layout),
      excludes: from.excludes,
      limit: undefined,
    });
    if (check.kind === "not-modelled")
      return { harness: harness.name, files: [], cut: null };
    const files = check.files.filter((f) => isInside(f.path, from.scope));
    return { harness: harness.name, files, cut: check.rule };
  });
