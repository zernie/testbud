/** The documents of a repository nothing points at (`RepoFacts.docs`). */
import { findOrphanDocs } from "./core/orphans.js";
import type { RepoFacts } from "./core/rule.js";
import type { RepoSource } from "./repo-source.js";

type From<K extends keyof RepoSource> = Readonly<Pick<RepoSource, K>>;

/** The documents of the folders the config names. */
export function unreferencedDocs({
  view,
  excludes,
  docs,
  known,
}: From<"view" | "excludes" | "docs" | "known">): ReturnType<
  RepoFacts["docs"]
> {
  if (docs === undefined) return { kind: "off" };
  const { orphans, totalDocs, include } = findOrphanDocs({
    basePath: view.root,
    include: docs.include,
    repoExclude: excludes.globIgnore,
    layouts: known.map((a) => a.layout),
  });
  return { kind: "read", unreferenced: orphans, total: totalDocs, include };
}
