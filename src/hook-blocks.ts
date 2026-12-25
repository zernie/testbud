/**
 * Every block of hook registrations one harness reads in a repository, each
 * with the file it was read from. The loader and the hook inventory both read
 * hooks through {@link hookBlocksOf}, so they never disagree about a file.
 */
import type { HookBlock, HookOrigin } from "./core/hook-normalize.js";
import { hookDiskOf, type FileView, type HookReads } from "./core/file-view.js";
import type { ConfigFile, FolderScope, HookFile } from "./core/layout-files.js";
import type { PluginLayout } from "./core/layout.js";
import { jsonSettingsCodec } from "./core/settings-codec.js";
import { join, relative } from "./posix-path.js";

/** The repository at the absolute `root`, as `disk` reads it. */
export interface HookSource {
  readonly root: string;
  readonly disk: HookReads;
}

/** A file view as the reads hooks are found with. */
export const hookSourceOf = (view: FileView): HookSource => ({
  root: view.root,
  disk: hookDiskOf(view),
});

/**
 * The blocks of one repository under one layout, each with the order they were
 * found in. Lists, because a harness may load several files together.
 */
export interface HookBlocks {
  /** What a session of the harness runs, together. */
  readonly loaded: readonly HookBlock[];
  /** What the project declares and a plugin's own hooks hide. */
  readonly shadowed: readonly HookBlock[];
}

type Json = Readonly<Record<string, unknown>>;

/** The file through its codec; `null` when it is absent or does not parse. */
function parsedAt(
  { root, disk }: HookSource,
  { path, codec }: ConfigFile,
): Json | null {
  const abs = join(root, path);
  // `exists` first: `read` answers "" for a missing file, and a codec may parse
  // "" as an empty table where a missing file must stay `null`.
  if (!disk.exists(abs)) return null;
  try {
    return codec.parse(disk.read(abs));
  } catch {
    return null;
  }
}

/** The layout's manifest: the first that exists. */
const manifestFile = (
  { root, disk }: HookSource,
  { manifests }: PluginLayout,
): ConfigFile | undefined =>
  manifests.find((file) => disk.exists(join(root, file.path)));

/** What the layout's manifest says, or `null`: none there, or it does not parse. */
export function manifestIn(
  source: HookSource,
  layout: PluginLayout,
): Json | null {
  const file = manifestFile(source, layout);
  return file === undefined ? null : parsedAt(source, file);
}

/**
 * The plugin's own `name`, as its manifest gives it: the namespace a harness
 * may prefix onto the id of a skill.
 */
export function manifestNameIn(
  source: HookSource,
  layout: PluginLayout,
): string | null {
  const name = manifestIn(source, layout)?.name;
  return typeof name === "string" ? name : null;
}

/** One file that declares hooks; `hooks` is `undefined` when it cannot be read. */
type Declared = Omit<HookBlock, "origin">;

/** The hooks of a JSON file, whose path is relative to the root. */
const hooksFileAt = (source: HookSource, file: string): Declared => ({
  file,
  hooks: parsedAt(source, { path: file, codec: jsonSettingsCodec })?.hooks,
});

/** What the manifest itself declares: a block, or the path of a file with one. */
function fromManifest(
  source: HookSource,
  layout: PluginLayout,
): readonly Declared[] {
  const file = manifestFile(source, layout);
  const hooks = manifestIn(source, layout)?.hooks;
  if (file === undefined || hooks === undefined) return [];
  return typeof hooks === "string"
    ? [hooksFileAt(source, relative(source.root, join(source.root, hooks)))]
    : [{ file: file.path, hooks }];
}

/** The hook files of one scope that are there, a folder's each on its own. */
const fromHookFiles = (
  source: HookSource,
  { hookFiles }: PluginLayout,
  scope: FolderScope,
): readonly Declared[] =>
  (hookFiles ?? [])
    .filter((entry) => entry.scope === scope)
    .flatMap((entry) => hookFilePaths(source, entry))
    .filter((path) => source.disk.exists(join(source.root, path)))
    .map((path) => hooksFileAt(source, path));

/** What a plugin declares: its manifest, or the hook files when that names none. */
function pluginHooks(
  source: HookSource,
  layout: PluginLayout,
): readonly Declared[] {
  const own = fromManifest(source, layout);
  return own.length > 0 ? own : fromHookFiles(source, layout, "plugin");
}

/** What the project declares: its hook files and its committed settings, together. */
const projectHooks = (
  source: HookSource,
  layout: PluginLayout,
): readonly Declared[] => [
  ...fromHookFiles(source, layout, "project"),
  ...(layout.settings?.repo ?? []).map((file) => ({
    file: file.path,
    hooks: parsedAt(source, file)?.hooks,
  })),
];

/** Each file once, and only those that hold hooks. */
const blocksOf = (
  origin: HookOrigin,
  declared: readonly Declared[],
): readonly HookBlock[] =>
  declared
    .filter(
      ({ file, hooks }, i) =>
        hooks !== undefined && declared.findIndex((d) => d.file === file) === i,
    )
    .map((d) => ({ origin, ...d }));

/**
 * The hook blocks `layout`'s harness reads in the repository, as written (no
 * root variable expanded). The project's hook files and settings load
 * together; a plugin's own hooks hide them all. A run executes `loaded` alone.
 */
export function hookBlocksOf(
  source: HookSource,
  layout: PluginLayout,
): HookBlocks {
  const plugin = pluginHooks(source, layout);
  const project = projectHooks(source, layout);
  return plugin.length > 0
    ? {
        loaded: blocksOf("loaded", plugin),
        shadowed: blocksOf("shadowed-settings", project),
      }
    : { loaded: blocksOf("loaded", project), shadowed: [] };
}

/** Every block of {@link hookBlocksOf}, what a run executes first. */
export const everyHookBlock = (
  source: HookSource,
  layout: PluginLayout,
): readonly HookBlock[] => {
  const { loaded, shadowed } = hookBlocksOf(source, layout);
  return [...loaded, ...shadowed];
};

/** What a folder holds; nothing for a path that is no folder. */
function namesIn(disk: HookReads, abs: string): readonly string[] {
  if (!disk.exists(abs)) return [];
  try {
    return disk.list(abs);
  } catch {
    return [];
  }
}

/** The files one {@link HookFile} stands for: itself, or those of its folder. */
export function hookFilePaths(
  { root, disk }: HookSource,
  entry: HookFile,
): readonly string[] {
  if (entry.kind === "file") return [entry.path];
  const { dir, suffix } = entry;
  return namesIn(disk, join(root, dir))
    .filter((name) => name.endsWith(suffix))
    .sort((a, b) => (a < b ? -1 : 1))
    .map((name) => `${dir}/${name}`);
}
