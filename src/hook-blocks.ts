/**
 * Every block of hook registrations one harness reads in a repository, each
 * with the file it was read from. The loader and the hook inventory both read
 * hooks through {@link hookBlocksOf}, so they never disagree about a file.
 */
import {
  declaredHookNames,
  mergedHooks,
  type HookBlock,
} from "./core/hook-normalize.js";
import {
  hookSwitchState,
  switchesIn,
  type FoundSwitch,
  type HookIdentity,
} from "./core/hook-status.js";
import type { DeclaredHookState } from "./core/switched-off-hooks.js";
import { hookDiskOf, type FileView } from "./core/file-view.js";
import type { ConfigFile, FolderScope, HookFile } from "./core/layout-files.js";
import type { PluginLayout } from "./core/layout.js";
import type { HookConfig, LoadAnswer, NotLoadedFile } from "./core/load.js";
import { jsonSettingsCodec } from "./core/settings-codec.js";
import type { SurfaceRepo } from "./core/surface-source.js";
import { answerOf, NOTHING } from "./load-answer.js";
import { join, relative } from "./posix-path.js";
import { repoOf, textAt } from "./surface-repo.js";

/** One harness to read a repository's hooks for. */
export interface HookReader {
  readonly layout: PluginLayout;
  /** `.testbudrc.json#harnesses.<name>.roots`; none named when absent. */
  readonly roots?: readonly string[];
}

/** The hook blocks of one repository under one layout. */
export interface HookBlocks {
  /** Every block some session runs, a plugin's own first. */
  readonly loaded: readonly HookBlock[];
  /** The hook files that are there and never run. */
  readonly notLoaded: readonly NotLoadedFile[];
}

type Json = Readonly<Record<string, unknown>>;

const isThere = (view: FileView, path: string): boolean =>
  hookDiskOf(view).exists(join(view.root, path));

/** The file through its codec; `null` when it is absent or does not parse. */
function parsedAt(view: FileView, { path, codec }: ConfigFile): Json | null {
  const text = textAt(view, path);
  if (text === null) return null;
  try {
    return codec.parse(text);
  } catch {
    return null;
  }
}

/** The layout's manifest: the first that exists. */
const manifestFile = (
  view: FileView,
  { manifests }: PluginLayout,
): ConfigFile | undefined => manifests.find((file) => isThere(view, file.path));

/** What the layout's manifest says, or `null`: none there, or it does not parse. */
export function manifestIn(view: FileView, layout: PluginLayout): Json | null {
  const file = manifestFile(view, layout);
  return file === undefined ? null : parsedAt(view, file);
}

/**
 * The plugin's own `name`, as its manifest gives it: the namespace a harness
 * may prefix onto the id of a skill.
 */
export function manifestNameIn(
  view: FileView,
  layout: PluginLayout,
): string | null {
  const name = manifestIn(view, layout)?.name;
  return typeof name === "string" ? name : null;
}

/** The hooks of a JSON file, whose path is relative to the root. */
const hooksFileAt = (view: FileView, file: string): HookConfig => ({
  file,
  hooks: parsedAt(view, { path: file, codec: jsonSettingsCodec })?.hooks,
});

/** Whether `value` is a hooks block: under each event, a list. */
const isBlock = (value: unknown): boolean =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every((entries) => Array.isArray(entries));

const isPath = (value: unknown): value is string => typeof value === "string";

/**
 * What the manifest itself registers: a block, the path of a file with one, or
 * a list of both. A list of anything else is kept as one value, as written.
 */
function fromManifest(
  view: FileView,
  layout: PluginLayout,
): readonly HookConfig[] {
  const file = manifestFile(view, layout);
  const hooks = manifestIn(view, layout)?.hooks;
  if (file === undefined || hooks === undefined) return [];
  const listed: readonly unknown[] = Array.isArray(hooks) ? hooks : [hooks];
  if (!listed.every((item) => isPath(item) || isBlock(item)))
    return [{ file: file.path, hooks }];
  const inline = listed.filter((item) => !isPath(item));
  return [
    ...(inline.length > 0
      ? [{ file: file.path, hooks: mergedHooks(inline) }]
      : []),
    ...listed
      .filter(isPath)
      .map((path) =>
        hooksFileAt(view, relative(view.root, join(view.root, path))),
      ),
  ];
}

/** The hook files of one scope that are there, a folder's each on its own. */
const fromHookFiles = (
  view: FileView,
  { hookFiles }: PluginLayout,
  scope: FolderScope,
): readonly HookConfig[] =>
  (hookFiles ?? [])
    .filter((entry) => entry.scope === scope)
    .flatMap((entry) => hookFilePaths(view, entry))
    .filter((path) => isThere(view, path))
    .map((path) => hooksFileAt(view, path));

/** Each file once, and only those that hold hooks. */
const registering = (configs: readonly HookConfig[]): readonly HookConfig[] =>
  configs.filter(
    ({ file, hooks }, i) =>
      hooks !== undefined && configs.findIndex((c) => c.file === file) === i,
  );

/** What the layout's files and the manifest register: the default answer. */
function listedIn(view: FileView, layout: PluginLayout): LoadAnswer {
  const plugin = registering([
    ...fromManifest(view, layout),
    ...fromHookFiles(view, layout, "plugin"),
  ]);
  const project = registering([
    ...fromHookFiles(view, layout, "project"),
    ...(layout.settings?.repo ?? []).map((file) => ({
      file: file.path,
      hooks: parsedAt(view, file)?.hooks,
    })),
  ]);
  return {
    project: { ...NOTHING, hooks: project },
    ...(plugin.length > 0 ? { plugin: { ...NOTHING, hooks: plugin } } : {}),
    notLoaded: [],
  };
}

/**
 * The repository an adapter reads its hooks from. A settings file may be a link
 * out of the repository, and the harness follows it, so a text is read as it is.
 */
const hookRepoOf = (view: FileView): SurfaceRepo => ({
  files: (dir) => repoOf({ view }).files(dir),
  read: (path) => textAt(view, path),
});

/** What the adapter says of the hooks. */
function answerFor(
  view: FileView,
  { layout, roots = [] }: HookReader,
): LoadAnswer {
  const at = { view, layout, roots, repo: hookRepoOf(view) };
  return answerOf(at, ["hook"], listedIn(view, layout));
}

const blocksOf = (
  declaredBy: FolderScope,
  configs: readonly HookConfig[] = [],
): readonly HookBlock[] => configs.map((c) => ({ declaredBy, ...c }));

/**
 * The hook blocks one harness reads in the repository, as written (no root
 * variable expanded), and the hook files it leaves.
 */
export function hookBlocksOf(view: FileView, reader: HookReader): HookBlocks {
  const { project, plugin, notLoaded } = answerFor(view, reader);
  return {
    loaded: [
      ...blocksOf("plugin", plugin?.hooks),
      ...blocksOf("project", project.hooks),
    ],
    notLoaded,
  };
}

/** What a folder holds; nothing for a path that is no folder. */
function namesIn(view: FileView, dir: string): readonly string[] {
  const listed = view.list(join(view.root, dir));
  return listed.kind === "entries" ? listed.entries.map((e) => e.name) : [];
}

/** The files one {@link HookFile} stands for: itself, or those of its folder. */
export function hookFilePaths(
  view: FileView,
  entry: HookFile,
): readonly string[] {
  if (entry.kind === "file") return [entry.path];
  const { dir, suffix } = entry;
  return namesIn(view, dir)
    .filter((name) => name.endsWith(suffix))
    .sort((a, b) => (a < b ? -1 : 1))
    .map((name) => `${dir}/${name}`);
}

/** The hook files of either scope that are there. */
const hookFilesThere = (
  view: FileView,
  { hookFiles }: PluginLayout,
): readonly ConfigFile[] =>
  (hookFiles ?? [])
    .flatMap((entry) => hookFilePaths(view, entry))
    .map((path) => ({ path, codec: jsonSettingsCodec }));

/**
 * Every switch the repository's committed files set on its hooks, or
 * `undefined` where the layout names none it can read. A machine's own
 * settings are left out, so the answer is the same on every machine.
 */
function hookSwitchesIn(
  view: FileView,
  layout: PluginLayout,
): readonly FoundSwitch[] | undefined {
  const read = layout.experimental_hookSwitches;
  if (read === undefined) return undefined;
  const files = [
    ...(layout.settings?.repo ?? []),
    ...hookFilesThere(view, layout),
  ];
  return switchesIn(
    files.map((file) => ({
      path: file.path,
      settings: parsedAt(view, file) ?? {},
    })),
    read,
  );
}

/**
 * Every hook the repository declares for one harness, whatever it runs,
 * and whether one of its files switches it off. The hook inventory holds
 * command lines alone, so it cannot answer this.
 */
export function declaredHooksIn(
  view: FileView,
  reader: HookReader,
): readonly (DeclaredHookState & HookIdentity)[] {
  const switches = hookSwitchesIn(view, reader.layout);
  return hookBlocksOf(view, reader).loaded.flatMap(
    ({ file, declaredBy, hooks }) =>
      declaredHookNames(hooks).map((names) => {
        const hook = { file, declaredBy, names };
        return {
          ...hook,
          harness: { name: reader.layout.name },
          switched: hookSwitchState(hook, switches),
        };
      }),
  );
}
