/**
 * The files that say which agent a repository uses, read through the typed file
 * view: a plain file where a folder is documented, a dead link and a folder the
 * system refuses to open are each an answer the walk must name, never a throw.
 */
import type { FileView } from "./core/file-view.js";
import type { EvidenceReader } from "./core/harness-evidence.js";
import type { Excluded } from "./exclude.js";
import { join } from "./posix-path.js";

/** The two questions the walk asks. */
type Reads = Pick<FileView, "root" | "entry" | "list">;

/** Whether `rel` is there and is not a dead link. */
const existsIn = (view: Reads, rel: string): boolean =>
  view.entry(join(view.root, rel)).kind === "present";

/**
 * Every file under `dir`; a folder that may not be opened stands for itself. A
 * link the loader follows (a linked skill folder) is one path and is never
 * walked into, so a cycle cannot loop.
 */
function filesIn(
  view: Reads,
  excluded: Excluded,
  dir: string,
): readonly string[] {
  const listed = view.list(join(view.root, dir));
  switch (listed.kind) {
    case "entries":
      return listed.entries
        .map(({ name, entry }) => ({ entry, path: `${dir}/${name}` }))
        .filter(({ path }) => !excluded(join(view.root, path)))
        .flatMap(({ entry, path }) =>
          entry.kind === "dir"
            ? filesIn(view, excluded, path)
            : [path].filter(() => entry.kind !== "dead-link"),
        );
    case "unreadable":
      return [dir].filter((path) => existsIn(view, path));
    case "missing":
    case "not-a-dir":
      return [];
  }
}

/** The repository under `view.root`, as the questions evidence asks. */
export const evidenceIn = (
  view: Reads,
  excluded: Excluded,
): Required<EvidenceReader> => ({
  exists: (rel) => existsIn(view, rel),
  listFiles: (dir) =>
    [...filesIn(view, excluded, dir)].sort((a, b) => a.localeCompare(b)),
});
