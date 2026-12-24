/**
 * Every block of hook registrations one harness reads in a repository, each
 * with the file it was read from. The loader and the hook inventory both read
 * hooks through {@link hookBlocksOf}, so they never disagree about a file.
 */
import {
  hookBlocks,
  type HookBlock,
  type PluginHooks,
} from "./core/hook-normalize.js";
import { hookDiskOf, type FileView, type HookReads } from "./core/file-view.js";
import type { HookFile } from "./core/layout-files.js";
import type { PluginLayout } from "./core/layout.js";
import type { SettingsCodec } from "./core/settings-codec.js";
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
  path: string,
  codec: SettingsCodec,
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

/** The layout's manifest, or `null`: none there, or it does not parse. */
export const manifestIn = (
  source: HookSource,
  layout: PluginLayout,
): Json | null => parsedAt(source, layout.manifestPath, layout.legacySettings);

/** The `hooks` of a JSON file, or `undefined` when it cannot be read as one. */
function hooksInJson({ disk }: HookSource, abs: string): unknown {
  try {
    const parsed: unknown = JSON.parse(disk.read(abs));
    return parsed !== null && typeof parsed === "object" && "hooks" in parsed
      ? parsed.hooks
      : undefined;
  } catch {
    return undefined;
  }
}

/** What the manifest itself declares: a block, or the path of a file with one. */
function fromManifest(source: HookSource, layout: PluginLayout): PluginHooks {
  const hooks = manifestIn(source, layout)?.hooks;
  if (hooks === undefined) return { declared: false };
  if (typeof hooks !== "string")
    return {
      declared: true,
      hooks,
      file: layout.manifestPath,
      inManifest: true,
    };
  const abs = join(source.root, hooks);
  return {
    declared: true,
    hooks: hooksInJson(source, abs),
    file: relative(source.root, abs),
  };
}

/** The harness's own hook file, for a repository whose manifest names none. */
function fromHookFile(source: HookSource, layout: PluginLayout): PluginHooks {
  const file = layout.hooksConventionPath;
  if (file === undefined) return { declared: false };
  const abs = join(source.root, file);
  return source.disk.exists(abs)
    ? { declared: true, hooks: hooksInJson(source, abs), file }
    : { declared: false };
}

function pluginHooksIn(source: HookSource, layout: PluginLayout): PluginHooks {
  const declared = fromManifest(source, layout);
  return declared.declared ? declared : fromHookFile(source, layout);
}

/**
 * The hook blocks `layout`'s harness reads in the repository, as written (no
 * root variable expanded). A manifest's own hooks win over the hook file, and
 * either hides the project settings; a run executes `loaded` alone.
 */
export function hookBlocksOf(
  source: HookSource,
  layout: PluginLayout,
): HookBlocks {
  const blocks = hookBlocks(
    pluginHooksIn(source, layout),
    layout,
    () => parsedAt(source, layout.settingsPath, layout.legacySettings)?.hooks,
  );
  return {
    loaded: blocks.filter((b) => b.origin === "loaded"),
    shadowed: blocks.filter((b) => b.origin === "shadowed-settings"),
  };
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
    .map((name) => `${dir}/${name}`);
}
