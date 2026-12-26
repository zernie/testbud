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
