/**
 * Which files are the project's own. A plugin's folder is the plugin's, unless
 * a harness loads files out of it for the project too: a folder it always
 * reads, a root the owner declared, a path the project's manifest lists. The
 * loader is asked what it loads, so a new way to name a folder cannot be
 * forgotten here and leave the project's files out of its grade.
 */
import type { DeclaredHarness } from "./adapter-registry.js";
import { relativeUnder, type FileView } from "./core/file-view.js";
import { SURFACE_KINDS, type PluginLayout } from "./core/layout.js";
import { foldersOf } from "./core/layout-lists.js";
import type { ExcludeSet } from "./exclude.js";
import { loadPlugin } from "./plugin-loader.js";
import { join } from "./posix-path.js";

/** A project, the harnesses that read it, and what the owner leaves out. */
export interface ProjectRead {
  readonly view: FileView;
  readonly readers: readonly DeclaredHarness[];
  readonly excludes: ExcludeSet;
}

/**
 * The folders at the root that load for a plugin alone, such as a plain
 * `skills/`: none when the root has a plugin manifest.
 *
 * TODO(#725): ask the adapter (`answerFor`) instead of concluding it here from
 * the folder lists: a marketplace or a neutral manifest is not seen.
 */
function pluginOnly(view: FileView, layout: PluginLayout): readonly string[] {
  const isPlugin = layout.manifests.some(
    ({ path }) => view.entry(join(view.root, path)).kind === "present",
  );
  return isPlugin
    ? []
    : SURFACE_KINDS.flatMap((kind) =>
        foldersOf(layout, kind, "plugin").map((f) => join(view.root, f.dir)),
      );
}

/** Every file one harness loads for the project, by its absolute path. */
function filesLoaded(
  { view, excludes }: ProjectRead,
  { adapter, roots }: DeclaredHarness,
): readonly string[] {
  const { sources } = loadPlugin(view, adapter.layout, excludes, roots);
  const notProject = pluginOnly(view, adapter.layout);
  return Object.values(sources).filter(
    (file) => !notProject.some((dir) => relativeUnder(dir, file) !== undefined),
  );
}

/** Of `dirs`, relative to the root, the ones no harness loads a file from for the project. */
export function foldersApart(
  project: ProjectRead,
  dirs: readonly string[],
): readonly string[] {
  if (dirs.length === 0) return [];
  const files = project.readers.flatMap((r) => filesLoaded(project, r));
  return dirs
    .map((dir) => join(project.view.root, dir))
    .filter((dir) => !files.some((f) => relativeUnder(dir, f) !== undefined));
}
