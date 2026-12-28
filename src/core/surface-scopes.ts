/**
 * WHICH folders a repo's model surfaces are read from, and in what order.
 *
 * Every folder the layout declares is read, never one chosen over another. A
 * loader that read the root `skills/` OR `.claude/skills/` and keyed the winner
 * under the loser's name reported fifty skills of one real plugin
 * (`nyldn/claude-octopus`, pinned corpus) as clean without opening the files it
 * named. The vendor loads both, under two names:
 *
 * > For example, `my-plugin/skills/deploy/SKILL.md` becomes `/my-plugin:deploy`
 * > and loads alongside a `deploy` skill in your project's `.claude/skills/`.
 * > — https://code.claude.com/docs/en/skills § "Where skills live"
 *
 * A file's key is its real path (`keyOf` in `./layout-lists.ts`), so two files
 * cannot claim one key. The one relocation, of a plugin that stands alone, moves
 * files only into a folder nothing is loaded from ({@link relocates}).
 *
 * Pure: the loader (`src/plugin-loader.ts`) reads the folders through a file
 * view and calls this for the decisions.
 */
import { foldersOf, rootedFolders } from "./layout-lists.js";
import type { FileFolder } from "./layout-files.js";
import { SURFACE_KINDS, type PluginLayout } from "./layout.js";
import type { LoadedKind } from "./surface-files.js";

/** One folder to read, and what it holds. */
export interface FolderRead {
  readonly kind: LoadedKind;
  readonly folder: FileFolder;
  /**
   * The folder is read only because the repo owner named a root above it in
   * `.testbudrc.json`: the harness itself does not load it.
   */
  readonly declared: boolean;
}

/**
 * The repo owner's `.testbudrc.json#harnesses["<name>"].roots`, normalized — or
 * dropped. (The flat top-level `surfaceRoots` key this once read was removed in
 * the same change that nested it under a harness name.)
 *
 * A DECLARATION BY THE REPO OWNER, never by an adapter: the rejected option B
 * let each harness declare roots, which inverts the dependency (registering a
 * Cursor adapter would start reading `.cursor/rules` in everyone's repo). A key
 * in the repo's own config cannot do that — it widens exactly one repository,
 * the one whose owner wrote it. See `research/audit-harness-dx.md` §9.
 *
 * Dropped rather than errored, because the failure of a bad entry is harmless
 * (nothing extra is read) while refusing to audit over a config typo is not:
 * absolute paths, an empty one, and anything with a `..` segment, which would reach
 * OUTSIDE the audited repo and is the only entry that could do real damage.
 * Order is kept and duplicates collapse, so the scope list is stable.
 *
 * `.` is the repository's own root: folders a harness reads only in a plugin
 * (`skills/`) are read in a repository that is none.
 */
export function normalizeSurfaceRoots(
  roots: readonly string[] | undefined,
): readonly string[] {
  const out: string[] = [];
  for (const raw of roots ?? []) {
    const said = raw.split("\\").join("/").trim();
    const r = said.replace(/^(?:\.\/+)+(?=.)/, "").replace(/\/+$/, "");
    if (r === "" || r.startsWith("/")) continue;
    if (r.split("/").includes("..")) continue;
    if (!out.includes(r)) out.push(r);
  }
  return out;
}

/** Every surface folder under one declared root. */
const readsUnder = (layout: PluginLayout, root: string): FolderRead[] =>
  SURFACE_KINDS.flatMap((kind) =>
    rootedFolders(layout, kind, root).map((folder) => ({
      kind,
      folder,
      declared: true,
    })),
  );

/** Every folder of one scope, kind by kind. */
const readsOf = (
  layout: PluginLayout,
  scope: FileFolder["scope"],
): FolderRead[] =>
  ([...SURFACE_KINDS, "rule"] as const).flatMap((kind) =>
    foldersOf(layout, kind, scope).map((folder) => ({
      kind,
      folder,
      declared: false,
    })),
  );

/** `reads` with each folder of a kind once, its first mention kept. */
const oncePerFolder = (reads: readonly FolderRead[]): readonly FolderRead[] =>
  reads.filter(
    (r, i) =>
      reads.findIndex(
        (o) => o.kind === r.kind && o.folder.dir === r.folder.dir,
      ) === i,
  );

/**
 * Every folder to read: the project's, the plugin's, then those under each root
 * the owner declared. A declared root that names a folder the layout already
 * lists adds nothing, so declaring `.claude` reads no tree twice.
 */
export const folderReads = (
  layout: PluginLayout,
  declaredRoots: readonly string[],
): readonly FolderRead[] =>
  oncePerFolder([
    ...readsOf(layout, "project"),
    ...readsOf(layout, "plugin"),
    ...declaredRoots.flatMap((root) => readsUnder(layout, root)),
  ]);

/** Whether a project's own folder is among `loaded`, of any kind but rules, or of `kind`. */
const holdsProjectFiles =
  (kind: LoadedKind) =>
  (read: FolderRead): boolean =>
    !read.declared &&
    read.folder.scope === "project" &&
    (read.kind !== "rule" || kind === "rule");

/**
 * Whether the plugin's `kind` moves into the project's folder: the repository is
 * a plugin alone, since none of `loaded` (the folders holding a file the harness
 * loads) is the project's. Rules beside a plugin's skills are its author's own
 * instructions, so they leave the skills where a sandbox runs them.
 */
export const relocates = (
  loaded: readonly FolderRead[],
  kind: LoadedKind,
): boolean => !loaded.some(holdsProjectFiles(kind));

/** The folder above a folder, as the warning spells it. */
const levelOf = ({ folder }: FolderRead): string => {
  const cut = folder.dir.lastIndexOf("/");
  return cut === -1 ? "<repo root>/" : `${folder.dir.slice(0, cut)}/`;
};

/** One scope's level in the warning, or nothing when no surface is read from it. */
function levelsOf(
  reads: readonly FolderRead[],
  scope: FileFolder["scope"],
): readonly string[] {
  const at = reads.filter((r) => r.folder.scope === scope).map(levelOf);
  return at.length === 0
    ? []
    : [`${scope} → ${[...new Set(at)].join(" and ")}`];
}

/**
 * The warning for a repository whose project and plugin folders both hold
 * surfaces. A real session loads both under DIFFERENT names, but the
 * deterministic sandbox is a project dir: a plugin skill at `skills/…` never
 * activates there. A declared root is no level of the harness, so it is not
 * counted.
 */
export function multiScopeWarning(
  contributing: readonly FolderRead[],
  fileCount: number,
): string | undefined {
  const own = contributing.filter((r) => !r.declared && r.kind !== "rule");
  const levels = [...levelsOf(own, "project"), ...levelsOf(own, "plugin")];
  if (levels.length < 2) return undefined;
  return (
    `repo carries surfaces at TWO discovery levels (${levels.join(", ")}), ` +
    `${String(fileCount)} file(s) in all. A session loads the project's as ` +
    `\`/<name>\` and, where this repository is installed as a plugin, the plugin's as ` +
    `\`/<plugin>:<name>\`, so a name in both places is TWO surfaces, not one. The deterministic sandbox is a project dir and registers ` +
    `the project scope only; install the plugin scope with \`pluginDir\` to exercise it.`
  );
}
