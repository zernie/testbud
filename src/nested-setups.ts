/**
 * Folders below the root with agent files of their own, by the files a harness
 * reads when it works there. The walk is the one the folder instruction files
 * use: through no dot-directory it does not name and no link, and it
 * leaves out installed packages and what the repository excludes (`./exclude.ts`).
 */
import { firstBy, sortBy, unique } from "remeda";

import {
  relativeUnder,
  type FileView,
  type IgnoreTest,
} from "./core/file-view.js";
import { SESSION_SKILL_FILE, type PluginLayout } from "./core/layout.js";
import { foldersOf, suffixesOf, type FolderKind } from "./core/layout-lists.js";
import { excludeSet, type ExcludeSet } from "./exclude.js";
import { join } from "./posix-path.js";
import type { Mention } from "./setup.js";

/** A place a harness keeps agent files, relative to the folder they are for. */
interface AgentFiles {
  readonly at: string;
  /** The files in it, as globs; none when `at` is the file itself. */
  readonly files: readonly string[];
}

/** The places one layout field names. */
type PlacesOf = (layout: PluginLayout) => readonly AgentFiles[];

/** A layout field that makes no folder a setup, and why. */
const noPlace =
  (_why: string): PlacesOf =>
  () => [];

/** Files a harness reads in a folder by their exact path. */
const exact =
  (paths: (layout: PluginLayout) => readonly string[]): PlacesOf =>
  (layout) =>
    paths(layout).map((at) => ({ at, files: [] }));

/**
 * The project's folders of `kinds`. A plain name such as `prompts` is left
 * out: below the root it is an ordinary folder.
 */
const folders =
  (...kinds: readonly FolderKind[]): PlacesOf =>
  (layout) =>
    kinds.flatMap((kind) =>
      foldersOf(layout, kind, "project")
        .filter((folder) => folder.dir.startsWith("."))
        .map((folder) => ({
          at: folder.dir,
          files:
            kind === "skill"
              ? [`**/${SESSION_SKILL_FILE}`]
              : suffixesOf(folder).map((suffix) => `**/*${suffix}`),
        })),
    );

const projectHooks: PlacesOf = ({ hookFiles = [] }) =>
  hookFiles
    .filter((h) => h.scope === "project")
    .map((h) =>
      h.kind === "file"
        ? { at: h.path, files: [] }
        : { at: h.dir, files: [`*${h.suffix}`] },
    );

/**
 * Where each layout field puts agent files. A `Record` over every field, so a
 * kind of file an adapter can newly declare does not compile until it is
 * looked for below the root, or says why not.
 */
const PLACES_BY_FIELD: Readonly<Record<keyof PluginLayout, PlacesOf>> = {
  name: noPlace("an identifier"),
  folderInstructionFiles: exact((l) => l.folderInstructionFiles ?? []),
  manifests: exact((l) => l.manifests.map((f) => f.path)),
  mcpFiles: exact((l) => l.mcpFiles.map((f) => f.path)),
  settings: exact((l) => l.settings?.repo.map((f) => f.path) ?? []),
  hookFiles: projectHooks,
  surfaces: folders("skill", "agent", "command"),
  rules: folders("rule"),
  outputStyles: folders("output-style"),
  instructionFile: noPlace("the root's; a folder's own are listed apart"),
  instructionChain: noPlace("which of the files found load"),
  owns: noPlace("which files say a repository is this harness's"),
  marketplaces: noPlace("a list of plugins, each found by its own files"),
  manifestSurfaces: noPlace("read from a manifest, which is a place already"),
  lspServers: noPlace("a plugin's, and testbud checks nothing in it"),
  experimental_enabledPlugins: noPlace("which plugins the settings switch on"),
  experimental_hookSwitches: noPlace("which settings switch hooks off"),
  experimental_sources: noPlace("how the files of `surfaces` are read"),
  experimental_load: noPlace("which of the listed files load"),
  skillDiscovery: noPlace("how skills are found"),
  experimental_redirectTargets: noPlace("how a file points at another"),
  hookScriptsDir: noPlace("scripts, which load only where a hook names them"),
  pluginRootTokens: noPlace("path tokens"),
  projectRootTokens: noPlace("path tokens"),
  hookFailureWiring: noPlace("how a hook's failure is wired"),
  experimental_hookShellTool: noPlace("what hooks call the shell tool"),
  initRows: noPlace("what init writes"),
};

const agentFilesOf: PlacesOf = (layout) =>
  Object.values(PLACES_BY_FIELD).flatMap((places) => places(layout));

const globsOf = ({ at, files }: AgentFiles): readonly string[] =>
  files.length === 0 ? [`**/${at}`] : files.map((f) => `**/${at}/${f}`);

/** Where the place `at` starts in `rooted`, or -1. */
function startOf(rooted: string, { at, files }: AgentFiles): number {
  if (files.length > 0) return rooted.indexOf(`/${at}/`);
  return rooted.endsWith(`/${at}`) ? rooted.length - at.length - 1 : -1;
}

/**
 * The folder `path` is an agent file of by one place: `""` for the root, or
 * nothing when it is not in that place.
 */
function folderOf(path: string, place: AgentFiles): readonly string[] {
  const rooted = `/${path}`;
  const start = startOf(rooted, place);
  return start < 0 ? [] : [rooted.slice(1, start)];
}

/** A harness with the places it reads. */
interface Reader {
  readonly name: string;
  readonly places: readonly AgentFiles[];
}

const foldersBy = (path: string, { places }: Reader): readonly string[] =>
  places.flatMap((at) => folderOf(path, at));

/**
 * The folder `path` is for and who reads it there. Two places can claim one
 * file: `.claude/CLAUDE.md` is also a `CLAUDE.md` in `.claude`. The outermost
 * folder has it, whichever harness names that place.
 */
function claimOf(
  path: string,
  readers: readonly Reader[],
): { readonly folder: string; readonly by: readonly string[] } | undefined {
  const folder = firstBy(
    readers.flatMap((r) => foldersBy(path, r)),
    (f) => f.length,
  );
  return folder === undefined
    ? undefined
    : {
        folder,
        by: readers
          .filter((r) => foldersBy(path, r).includes(folder))
          .map((r) => r.name),
      };
}

/** `folder` as a mention, unless its real path is outside the repository. */
function mentionOf(
  view: FileView,
  folder: string,
  harness: string,
): readonly Mention[] {
  const abs = join(view.root, folder);
  const real = view.realpath(abs) ?? abs;
  const top = view.realpath(view.root) ?? view.root;
  return relativeUnder(top, real) === undefined
    ? []
    : [{ abs, real, origin: { kind: "nested" }, harness }];
}

const isPackages = (rel: string): boolean =>
  rel === "node_modules" || rel.endsWith("/node_modules");

/** What the walk passes over: the excludes, and installed packages at any depth. */
const passedOver = ({ globIgnore }: ExcludeSet): IgnoreTest => ({
  ...globIgnore,
  childrenIgnored: (p) =>
    isPackages(p.relative()) || globIgnore.childrenIgnored?.(p) === true,
});

/** Every folder below the root with agent files of its own, by name. */
export function nestedFolders(
  view: FileView,
  layouts: readonly PluginLayout[],
  excludes: ExcludeSet = excludeSet(view.root, []),
): readonly Mention[] {
  const read = layouts.map((l) => ({ name: l.name, places: agentFilesOf(l) }));
  const globs = read.flatMap((r) => r.places.flatMap(globsOf));
  const paths = view.glob(unique(globs), {
    cwd: view.root,
    dot: false,
    nodir: true,
    ignore: passedOver(excludes),
  });
  const claims = paths.flatMap((path) => claimOf(path, read) ?? []);
  const found = read.flatMap(({ name }) =>
    unique(claims.filter((c) => c.by.includes(name)).map((c) => c.folder))
      .filter((folder) => folder !== "")
      .flatMap((folder) => mentionOf(view, folder, name)),
  );
  return sortBy(found, (m) => m.abs);
}
