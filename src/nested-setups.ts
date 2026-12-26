/**
 * Folders below the root with agent files of their own, by the files a harness
 * reads when it works there. The walk is the one the folder instruction files
 * use: through no dot-directory it does not name and no link, and it
 * leaves out installed packages and what the repository excludes (`./exclude.ts`).
 */
import { sortBy, unique } from "remeda";

import {
  relativeUnder,
  type FileView,
  type IgnoreTest,
} from "./core/file-view.js";
import { SESSION_SKILL_FILE, type PluginLayout } from "./core/layout.js";
import {
  foldersOf,
  settingsFiles,
  suffixesOf,
  type FolderKind,
} from "./core/layout-lists.js";
import { excludeSet, type ExcludeSet } from "./exclude.js";
import { join } from "./posix-path.js";
import type { Mention } from "./setup.js";

/** A place a harness keeps agent files, relative to the folder they are for. */
interface AgentFiles {
  readonly at: string;
  /** The files in it, as globs; none when `at` is the file itself. */
  readonly files: readonly string[];
}

/** The files a harness reads in a folder by their exact path. */
const namedFiles = (layout: PluginLayout): readonly AgentFiles[] =>
  [
    ...(layout.folderInstructionFiles ?? []),
    ...[
      ...layout.manifests,
      ...layout.mcpFiles,
      ...settingsFiles(layout).filter((f) => f.scope === "repo"),
    ].map((f) => f.path),
  ].map((at) => ({ at, files: [] }));

const KINDS: readonly FolderKind[] = ["skill", "agent", "command", "rule"];

/**
 * The folders of a project's skills, agents, commands and rules. A plain name
 * such as `prompts` is left out: below the root it is an ordinary folder.
 */
const surfaceFolders = (layout: PluginLayout): readonly AgentFiles[] =>
  KINDS.flatMap((kind) =>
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

const agentFilesOf = (layout: PluginLayout): readonly AgentFiles[] => [
  ...namedFiles(layout),
  ...surfaceFolders(layout),
];

const globsOf = ({ at, files }: AgentFiles): readonly string[] =>
  files.length === 0 ? [`**/${at}`] : files.map((f) => `**/${at}/${f}`);

/** The folder `path` is an agent file of, or nothing for one of the root's own. */
function folderOf(path: string, { at, files }: AgentFiles): readonly string[] {
  const end = files.length === 0 ? path.length : path.indexOf(`/${at}/`);
  const start = files.length === 0 ? end - at.length - 1 : end;
  const isHere = files.length > 0 || path.endsWith(`/${at}`);
  return isHere && start > 0 ? [path.slice(0, start)] : [];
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
  const found = read.flatMap(({ name, places }) =>
    unique(
      paths.flatMap((path) => places.flatMap((at) => folderOf(path, at))),
    ).flatMap((folder) => mentionOf(view, folder, name)),
  );
  return sortBy(found, (m) => m.abs);
}
