/**
 * The repository as an adapter's own source sees it
 * (`PluginLayout.experimental_sources`): file names and texts, less every path
 * the repository's config excludes and every one that leaves the repository.
 */
import { listingOf, relativeUnder, type FileView } from "./core/file-view.js";
import type { SurfaceRepo } from "./core/surface-source.js";
import { excludedBy, excludeSet, type ExcludeSet } from "./exclude.js";
import { join } from "./posix-path.js";

/** Whether an adapter may not see a path: excluded, or not really in the repository. */
function hiddenIn(
  view: FileView,
  excludes: ExcludeSet | undefined,
): (path: string) => boolean {
  const excluded = excludedBy(excludes ?? excludeSet(view.root, []));
  const realRoot = view.realpath(view.root) ?? view.root;
  return (path) => {
    const real = view.realpath(join(view.root, path));
    return (
      excluded(join(view.root, path)) ||
      real === undefined ||
      relativeUnder(realRoot, real) === undefined
    );
  };
}

/** The text of a file of the repository, or `null` when there is none to read. */
export const textAt = (view: FileView, path: string): string | null => {
  const read = view.read(join(view.root, path));
  return read.kind === "text" ? read.text : null;
};

export function repoOf({
  view,
  excludes,
}: {
  readonly view: FileView;
  readonly excludes?: ExcludeSet;
}): SurfaceRepo {
  const isHidden = hiddenIn(view, excludes);
  const list = listingOf(view);
  const under = (dir: string): readonly string[] =>
    isHidden(dir) ? [] : list(dir).flatMap((e) => filesOf(e, dir));
  // A linked folder is not entered, so a link back up ends the walk.
  const filesOf = (
    { name, kind, link }: ReturnType<typeof list>[number],
    dir: string,
  ): readonly string[] => {
    const path = dir === "" ? name : `${dir}/${name}`;
    if (kind === "dir" && link === undefined) return under(path);
    return kind === "file" && !isHidden(path) ? [path] : [];
  };
  return {
    files: (dir) => [...under(dir)].sort((a, b) => a.localeCompare(b)),
    read: (path) => (isHidden(path) ? null : textAt(view, path)),
  };
}
