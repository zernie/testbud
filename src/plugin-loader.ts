/**
 * testbud — harness-agnostic plugin/repo harness loader (composition root).
 *
 * Lives at the app/composition root, NOT in any harness adapter, so every
 * adapter (Claude Code, Codex, OpenCode, …) loads its plugin through the SAME
 * loader by injecting its own `PluginLayout` — no adapter imports a sibling
 * adapter. The unit that matters is not a single hook but the *assembled
 * machine*: the hooks, settings, instruction file, skills, subagents, and
 * commands a plugin/repo actually ships, working together. `loadPlugin` reads
 * that real harness so a `runHarnessTest` or an eval runs against what ships —
 * not a hand-retyped subset that can drift. Hooks, instruction file and skills
 * are exercisable at the deterministic tier; subagents/commands/MCP are
 * materialized but only run under a real model, so `LoadedPlugin.warnings` flags
 * them (no silent empty machine).
 *
 *   runHarnessTest(claudeCode(), {
 *     extensions: [{ kind: "plugin", dir: "./" }],
 *     model: scriptModel([...]),
 *   });
 *
 * Resolution order for hooks: inline `hooks` in the layout's manifest, a `hooks`
 * string path in the manifest, the layout's `hooks` convention path (e.g.
 * obra/superpowers' `hooks/hooks.json`), then a plain repo's settings file.
 * The layout's plugin-root token in any hook command is expanded to the plugin's
 * absolute path, so the real hook scripts run from where they live (no copying
 * needed). The plugin's instruction file and skills/ are materialized into the
 * sandbox so the assembled context is present too.
 *
 * `layout` is REQUIRED here — there is no harness default at the composition
 * root. Each adapter supplies its own (the Claude Code wrapper at
 * `src/adapters/claude-code/plugin-loader.ts` defaults it to `claudeCodeLayout`
 * to preserve `loadPlugin(dir)` ergonomics and the public `testbud/*` exports).
 */
import { futureArm, seal } from "./core/future.js";
import { hookBlocksOf, manifestIn } from "./hook-blocks.js";
import { chosenHooks } from "./core/hook-normalize.js";
import * as Result from "effect/Result";

import { join, relative, basename } from "./posix-path.js";
import {
  hookDiskOf,
  type FileView,
  type ListFailure,
  type ReadFailure,
  type ViewOf,
} from "./core/file-view.js";

import { foldersOf, keyOf, projectHome } from "./core/layout-lists.js";
import {
  SESSION_SKILL_FILE,
  type PluginLayout,
  type SurfaceKind,
} from "./core/layout.js";
import { declaredMcpServers, hidesServers } from "./mcp-sources.js";
import { excludedBy, type Excluded } from "./exclude.js";
import {
  manifestOverlays,
  type ManifestOverlay,
  type ManifestPathProblem,
  type OverlayReaders,
} from "./manifest-surfaces.js";
import type { ExcludeSet } from "./exclude.js";
import {
  skillTreeEntryOfIn,
  walkableRootIn,
  type LinkHop,
} from "./core/view-walk.js";
import {
  isLoadable,
  isRefusedMarkdown,
  type LoadedKind,
} from "./core/surface-files.js";
import {
  folderReads,
  multiScopeWarning,
  normalizeSurfaceRoots,
  relocates,
  type FolderRead,
} from "./core/surface-scopes.js";

/** How many files of each kind were materialized. */
/** What one materialization pass produced, and what the warnings need of it. */
interface MaterializedSurfaces {
  /** Every file to write, with where it was read. */
  readonly files: readonly LoadedFile[];
  /** The files by folder, for the warnings; none for a directory that is one skill. */
  readonly folders: readonly FreshFolder[];
  /** The keys only the project scope reads; see {@link LoadedPlugin.projectOnly}. */
  readonly projectOnly: readonly string[];
  /** What the walks found and could not read: every tree read, materialized or not. */
  readonly notLoaded: readonly NotLoaded[];
}

/** One file of the map: its key, its text, and its absolute path on disk. */
interface LoadedFile {
  readonly key: string;
  readonly text: string;
  readonly onDisk: string;
}

/**
 * Why something the plugin has was not loaded: the file view's own reasons, or
 * a path its manifest lists and the harness refuses. A minor release may add a
 * kind, which `"~future"` stands for: keep a `default`.
 *
 * @public
 */
export type PluginNotLoadedReason =
  | { readonly kind: "missing" }
  | { readonly kind: "not-a-file" }
  | { readonly kind: "not-a-dir" }
  /** `code`: the system's own error code. */
  | { readonly kind: "unreadable"; readonly code: string }
  | {
      readonly kind: "manifest-path";
      readonly problem: ManifestPathProblem;
    }
  | { readonly kind: "~future"; readonly "~unconstructible": never };

/**
 * A plugin read from disk into the pieces a deterministic run needs: settings
 * with hooks resolved, the files to materialize and warnings for surfaces that
 * cannot be exercised without a real model. Pass it to a harness test to load
 * the whole plugin as it ships.
 *
 * @public
 */
export interface LoadedPlugin {
  readonly "~unconstructible": never;
  /** A `.claude/settings.json`-shaped object with hooks resolved. */
  readonly settings: { hooks?: unknown };
  /** Files to materialize in the sandbox (CLAUDE.md, skills, agents, commands). */
  readonly files: Record<string, string>;
  /**
   * Surfaces that are present in the plugin but cannot be exercised at the
   * deterministic tier (subagents and slash commands need a real model; MCP
   * servers aren't wired by the loader). Empty when the plugin is fully
   * covered. Surfaced so "load the whole plugin" never silently tests nothing —
   * read it in a test, or just to know what the deterministic run won't reach.
   */
  readonly warnings: readonly string[];
  /**
   * Map from a materialized `files` key to the ABSOLUTE on-disk path it was read
   * from. A surface can be materialized under a canonical key (`.claude/skills/
   * foo/SKILL.md`) while living on disk at a different root (the repo-root
   * `skills/` OR the project-level `.claude/skills/`), so a consumer that needs
   * the real dir (e.g. resolving a skill's bundled resources) must reverse-map
   * through this instead of guessing from the key. Present for every surface file.
   */
  readonly sources: Record<string, string>;
  /**
   * The project settings' `hooks` block when a plugin manifest or `hooks.json`
   * supplied {@link settings} instead — `undefined` otherwise (including when
   * the settings ARE what `settings` holds, so nothing is counted twice).
   *
   * 🔴 A REPO CAN BE BOTH, AND BOTH ARE LIVE. A plugin's manifest hooks run for
   * whoever INSTALLS it; its `.claude/settings.json` hooks run for whoever works
   * IN it. The loader picks one session for `settings` (the sandbox runs the
   * plugin), so the other was never looked at: the testbud repository's own
   * compiled nudges pointed at a runtime that did not exist for three weeks and
   * `hook-script-exists` never read the file they were wired in (measured
   * 2026-10-11). Raw — no token is expanded — and only PATH-CHECKED; the
   * deterministic tier never runs it.
   */
  readonly shadowedSettingsHooks?: unknown;
  /**
   * {@link settings}' `hooks` block as the file wrote it — no root variable
   * expanded. `settings` writes the plugin root in so the shipped wiring runs;
   * a READER of a hook line (what it names, which hook it is) needs the line
   * the author wrote, or every message quotes a machine path. Absent when
   * `settings` holds no hooks.
   */
  readonly hooksAsWritten?: unknown;
  /**
   * The file {@link settings}' `hooks` block was read from, relative to the
   * plugin root: the manifest, the hook file it names or the layout's hook
   * convention file (`hooks/hooks.json`), or the project settings. Absent when
   * `settings` holds no hooks. A finding about one registration names this
   * file, never a guess at where hooks usually live.
   */
  readonly hooksFile?: string;
  /**
   * The {@link files} keys only the PROJECT scope reads (the layout's
   * project folders, `.claude/` on Claude Code): the harness loads them for
   * whoever works in the repo, and no plugin install ships them. A file the
   * plugin also reads, from its own directories or a manifest listing, is not
   * here, whatever its path. Absent when there is none.
   */
  readonly projectOnly?: readonly string[];
  /**
   * Every file or directory the loader found and could not read, with the
   * file view's own reason: unreadable (with the system's code), not a file
   * (a directory named like the instruction file), not a directory, or gone
   * between being found and being read. Each is reported once, by its absolute
   * on-disk path; everything else is still loaded. Empty when nothing failed.
   */
  readonly notLoaded: readonly {
    readonly path: string;
    readonly reason: PluginNotLoadedReason;
  }[];
  /**
   * The harness loads Language Server Protocol servers (the layout's manifest
   * key or config file). testbud checks none of them, so a plugin of nothing
   * else is not scored rather than graded F (#1098).
   */
  readonly lspServers: boolean;
}

/**
 * A layout with its manifest, parsed ONCE per load and handed to every reader
 * of it (hooks, listed surfaces, MCP, LSP). `null`: no manifest, or unreadable.
 */
interface ManifestRead {
  readonly layout: PluginLayout;
  readonly manifest: Readonly<Record<string, unknown>> | null;
}

/** One entry of {@link LoadedPlugin.notLoaded}. */
type NotLoaded = {
  readonly path: string;
  readonly reason: PluginNotLoadedReason;
};

/** What a walk produced: the text of each file it read, and what it could not read. */
interface Tree {
  readonly files: Readonly<Record<string, string>>;
  readonly notLoaded: readonly NotLoaded[];
  /**
   * Where a key came from, when that is not `<folder>/<key>`: a file a
   * manifest listed by path lives anywhere in the plugin.
   */
  readonly origin?: Readonly<Record<string, string>>;
}

const EMPTY_TREE: Tree = { files: {}, notLoaded: [] };

/** What every step of one walk shares: the view, the base keys are relative to, the exclude test. */
interface Walk {
  readonly view: FileView;
  readonly base: string;
  readonly excluded: Excluded;
}

/** `entries` with each on-disk path once, the first entry for it kept. */
function oncePerPath(entries: readonly NotLoaded[]): readonly NotLoaded[] {
  return entries.filter(
    (n, i) => entries.findIndex((m) => m.path === n.path) === i,
  );
}

/**
 * One line for a file the loader could not read: its path and the reason, in
 * words. Shared by the scan's warning and the test tiers' refusal, so the two
 * never word it differently.
 */
export function describeNotLoaded({ path, reason }: NotLoaded): string {
  switch (reason.kind) {
    case "unreadable":
      return `${path}: not loaded, unreadable (${reason.code})`;
    case "not-a-file":
      return `${path}: not loaded, not a file`;
    case "not-a-dir":
      return `${path}: not loaded, not a directory`;
    case "missing":
      return `${path}: not loaded, gone before it could be read`;
    case "manifest-path":
      return reason.problem === "escapes-plugin"
        ? `${path}: not loaded, the manifest path leaves the plugin root`
        : `${path}: not loaded, a manifest path must start with ./`;
    case "~future":
      return futureArm(reason);
  }
}

const MAX_SESSION_SKILL_FILE_BYTES = 256 * 1024;

/**
 * The {@link LinkHop} of every walk but a SKILLS folder's: only that one may
 * cross a directory link, once per path (`skillTreeEntryOfIn` in
 * `core/view-walk.ts` says why). With `mayFollow` false, `skillTreeEntryOfIn`
 * classifies exactly as `entryOfIn` does.
 */
const NO_DIR_LINKS: LinkHop = { scanRoot: "", mayFollow: false };

/**
 * Recursively collect text files under `dir` as `relativePath → contents`.
 *
 * 🔴 A DIRECTORY SYMLINK IS NOT DESCENDED INTO. `stat` FOLLOWS a link, so a
 * surface dir containing `self -> ..` (an ancestor, or any backlink inside a
 * linked-in tree) recursed forever. Measured 2026-08-12 on a two-file fixture:
 * `scanPlugin` did not merely slow down, it THREW —
 * `ELOOP: too many symbolic links encountered` out of `readTree`, up through
 * `loadPlugin`, and out of the audit. A link to a large external tree is the
 * quieter half of the same bug: the loader reads a foreign tree into the file map
 * that the entire report is computed from.
 *
 * The decision is `entryOfIn`, which lives in `core/view-walk.ts` rather than
 * here — asked through `skillTreeEntryOfIn`, which answers exactly as `entryOfIn` does unless the
 * walk is over a skills folder and may still cross one directory link (a skill
 * folder `testbud init` linked in).
 * It was shared with `harnessSurfaceFilesOnDisk` in `scan.ts` — the other walk
 * over the same trees, and exactly the kind of pair this repo has been bitten by
 * fixing on only one side — until that walk was deleted with the foreign-runner
 * warning it fed (tombstone in `core/foreign-runner.ts`). That module carries the
 * full rationale: a symlinked FILE is still read (it cannot recurse), and an
 * unreadable entry is skipped rather than thrown, so a dangling link cannot take
 * down an audit.
 *
 * The walk's own ENTRY POINTS are classified by `walkableRootIn` at each call site,
 * not here: this function is also the recursion step, and re-checking a directory
 * `entryOfIn` has already cleared would cost a syscall per directory to answer a
 * question that cannot come out differently.
 */
function readTree(
  walk: Walk,
  dir: string,
  links: LinkHop = NO_DIR_LINKS,
): Tree {
  // Every caller hands it a path already classified as a directory, so a
  // listing that fails is a directory that turned unreadable or vanished: it is
  // recorded as not loaded and the walk goes on without it.
  const names = namesIn(walk.view, dir);
  if (Result.isFailure(names))
    return { files: {}, notLoaded: [{ path: dir, reason: names.failure }] };
  return mergeTrees(
    names.success.map((entry) => entryTree(walk, join(dir, entry), links)),
  );
}

/** One directory entry of {@link readTree}'s walk, as a tree of its own. */
function entryTree(walk: Walk, full: string, links: LinkHop): Tree {
  // `.testbudrc.json#exclude`, applied HERE — per entry, inside the recursion —
  // and not merely at the surface-dir entry point. A vendored tree is usually
  // excluded at its own root (`bench`, `vendor/corpus`), which is a descendant
  // of a surface dir, so a check that only guarded the walk's start would let
  // every one of its files into the file map the whole report is computed from.
  // It is asked of the LINK's path, before anything follows it, so an excluded
  // linked skill folder is not read either.
  if (walk.excluded(full)) return EMPTY_TREE;
  const { kind, size, mayFollowBelow } = skillTreeEntryOfIn(
    walk.view,
    full,
    links,
  );
  if (kind === "dir")
    return readTree(walk, full, { ...links, mayFollow: mayFollowBelow });
  // The cap keeps a stray binary out of the in-memory file map, and the size
  // comes from the SAME stat that classified the entry. Asking a second time
  // needed its own `catch` — reachable only if the file vanished between the two
  // calls — which is dead code the 100% coverage gate could only ever fail on.
  if (kind !== "file" || size > MAX_SESSION_SKILL_FILE_BYTES) return EMPTY_TREE;
  return fileTree(walk.view, full, relative(walk.base, full));
}

/** One file as a tree: its text under `key`, or why it could not be read. */
function fileTree(view: FileView, path: string, key: string): Tree {
  const text = textOf(view, path);
  return Result.isSuccess(text)
    ? { files: { [key]: text.success }, notLoaded: [] }
    : { files: {}, notLoaded: [{ path, reason: text.failure }] };
}

/** Several trees as one, in order: a later key wins, as `Object.assign` did. */
function mergeTrees(trees: readonly Tree[]): Tree {
  return {
    files: Object.fromEntries(trees.flatMap((t) => Object.entries(t.files))),
    notLoaded: trees.flatMap((t) => t.notLoaded),
  };
}

/**
 * A file's text, or why it could not be read. Asked only of a path already
 * classified as a file, so a failure is a file that is unreadable, is not a
 * file after all, or vanished mid-walk: the caller records it as not loaded
 * and goes on, so one such file does not stop the whole load.
 */
function textOf(
  view: FileView,
  path: string,
): Result.Result<string, ReadFailure> {
  const got = view.read(path);
  return got.kind === "text" ? Result.succeed(got.text) : Result.fail(got);
}

/** A directory's entry names in the source's order, or why it could not be listed. */
function namesIn(
  view: FileView,
  dir: string,
): Result.Result<readonly string[], ListFailure> {
  const listed = view.list(dir);
  return listed.kind === "entries"
    ? Result.succeed(listed.entries.map((e) => e.name))
    : Result.fail(listed);
}

/**
 * Load the real harness in `view` (at `view.root`). Returns the resolved settings (hooks),
 * the files (CLAUDE.md + skills + agents + commands) to write into the test
 * sandbox, and `warnings` for surfaces the deterministic tier can't drive. Merge
 * `settings` with any inline settings and spread `files` into the fixture.
 *
 * `surfaceRoots` is this function's parameter name for what the repo owner
 * writes as `.testbudrc.json#harnesses["<name>"].roots` — extra repo-relative
 * bases to read `<base>/<surfaceDir>/…` from, for a repo that keeps its skills
 * somewhere no harness reads by default. The config key is nested UNDER a
 * harness name precisely so a root cannot be declared without saying whose
 * layout reads it; this parameter receives one harness's slice of that, which
 * is why it is still a bare list here. `excludes` still wins over it:
 * both the per-tree check in {@link materializeSurfaces} and `readTree` drop an
 * excluded path whatever declared it, so a root that is declared AND excluded is
 * read exactly as if it had never been declared.
 *
 * `rootName` is the name a nameless root `SKILL.md` is materialized under: the
 * root's basename, unless the caller has no real directory to name it after
 * (the browser audit reads a map under a synthetic root and passes the repo's
 * name).
 */
export const loadPlugin = (
  ...[view, layout, excludes, surfaceRoots, rootName]: Parameters<
    typeof loadForScan
  >
): LoadedPlugin =>
  loadFrom({ view, layout, excludes, surfaceRoots, rootName, hookRoots: ["."] })
    .loaded;

/** {@link loadPlugin}, for a caller that then learns which files do not load. */
export interface PluginForScan {
  readonly loaded: LoadedPlugin;
  /** Its warnings, saying nothing of the files at these paths on disk. */
  readonly warningsWithout: (left: ReadonlySet<string>) => readonly string[];
}

/**
 * What {@link loadPlugin} loads, and its warnings once some files are left out.
 * A scan asks whether the repository is a plugin at all, where a caller of
 * `loadPlugin` has said so: its root hooks run even with no manifest there.
 */
export const loadForScan = (
  view: FileView,
  layout: PluginLayout,
  excludes?: ExcludeSet,
  surfaceRoots?: readonly string[],
  rootName?: string,
): PluginForScan =>
  loadFrom({
    view,
    layout,
    excludes,
    surfaceRoots,
    rootName,
    hookRoots: surfaceRoots ?? [],
  });

interface LoadRequest {
  readonly view: FileView;
  readonly layout: PluginLayout;
  readonly excludes: ExcludeSet | undefined;
  readonly surfaceRoots: readonly string[] | undefined;
  readonly rootName: string | undefined;
  /** The roots its hooks are read with; `.` reads the repository as a plugin. */
  readonly hookRoots: readonly string[];
}

function loadFrom({
  view,
  layout,
  excludes,
  surfaceRoots,
  rootName = basename(view.root),
  hookRoots,
}: LoadRequest): PluginForScan {
  const { root } = view;
  const excluded = excludedBy(excludes);
  const read: ManifestRead = {
    layout,
    manifest: manifestIn(view, layout),
  };
  const { hooks, file, shadowed } = chosenHooks(
    hookBlocksOf(view, { layout, roots: hookRoots }).loaded,
  );
  // Expand the plugin-root token to the real absolute path so the actual hook
  // scripts execute — we test the shipped wiring, not a reimplementation.
  const resolvedHooks = hooks
    ? (JSON.parse(
        layout.pluginRootTokens.reduce(
          (text, token) => text.replaceAll(token, root),
          JSON.stringify(hooks),
        ),
      ) as unknown)
    : undefined;

  const instruction = instructionTree(view, layout, excluded);
  const at = { view, layout, excluded, rootName };
  const surfaces = materializeSurfaces(at, read.manifest, surfaceRoots);
  const loaded: readonly LoadedFile[] = [
    ...Object.entries(instruction.files).map(([key, text]) => ({
      key,
      text,
      onDisk: join(root, key),
    })),
    ...surfaces.files,
  ];
  const files = Object.fromEntries(loaded.map((f) => [f.key, f.text]));
  const sources = Object.fromEntries(loaded.map((f) => [f.key, f.onDisk]));

  const warningsWithout = (left: ReadonlySet<string>) =>
    pluginWarnings(
      view,
      surfaces.folders.map(({ read: folder, files: held }) => ({
        read: folder,
        files: held.filter((f) => !left.has(f.onDisk)),
      })),
      { hooks: resolvedHooks, files },
      read,
    );

  const plugin = seal<LoadedPlugin>({
    settings: resolvedHooks ? { hooks: resolvedHooks } : {},
    files,
    sources,
    warnings: warningsWithout(new Set()),
    ...(shadowed === undefined ? {} : { shadowedSettingsHooks: shadowed }),
    ...(hooks ? { hooksAsWritten: hooks } : {}),
    ...hooksFileKey(hooks, file),
    ...(surfaces.projectOnly.length > 0
      ? { projectOnly: surfaces.projectOnly }
      : {}),
    notLoaded: oncePerPath([...instruction.notLoaded, ...surfaces.notLoaded]),
    lspServers: declaresLspServers(view, read),
  });
  return { loaded: plugin, warningsWithout };
}

/** The layout's instruction file at the root, keyed by its layout path; empty when absent or excluded. */
function instructionTree(
  view: FileView,
  layout: PluginLayout,
  excluded: Excluded,
): Tree {
  // TODO(#1560): the chain says which root file loads; this is only its first choice.
  const path = join(view.root, layout.instructionFile);
  return hookDiskOf(view).exists(path) && !excluded(path)
    ? fileTree(view, path, layout.instructionFile)
    : EMPTY_TREE;
}

/** The `hooksFile` key when hooks were loaded from `file`, or nothing — so the key is absent rather than `undefined`. */
function hooksFileKey(
  hooks: unknown,
  file: string | undefined,
): Pick<LoadedPlugin, "hooksFile"> {
  return hooks && file !== undefined ? { hooksFile: file } : {};
}

/**
 * One surface dir's tree, or `{}` when there is nothing to read.
 *
 * `walkableRootIn` classifies the walk's ENTRY POINT — `stat` follows a symlink,
 * so a `skills -> ..` link handed the whole repo (node_modules included) to the
 * file map the entire report is computed from. It is a DIFFERENT rule from the
 * per-entry one and that function says why; a shared skills dir linked in from
 * outside is still read.
 */
function surfaceTreeAt(
  view: FileView,
  dir: string,
  excluded: Excluded,
  links: LinkHop = NO_DIR_LINKS,
): Tree {
  return isDirIn(view, dir) &&
    walkableRootIn(view, dir, view.root) &&
    !excluded(dir)
    ? readTree({ view, base: dir, excluded }, dir, links)
    : EMPTY_TREE;
}

/** Whether `path` is a directory, through a link (`stat`, not `lstat`). */
function isDirIn(view: FileView, path: string): boolean {
  const at = view.entry(path);
  if (at.kind !== "present") return false;
  const { entry } = at;
  return (
    entry.kind === "dir" ||
    (entry.kind === "symlink" && entry.resolved.kind === "dir")
  );
}

/** What reading the folders of one repository shares. */
interface LoadAt {
  readonly view: FileView;
  readonly layout: PluginLayout;
  readonly excluded: Excluded;
  /** The name a nameless root skill goes under. */
  readonly rootName: string;
}

/** One declared folder with what the walk (and the manifest) found in it. */
interface ReadFolder extends FolderRead {
  readonly tree: Tree;
}

/** The entry a folder-relative path belongs to: its skill folder, or the file itself. */
const entryOf = (rel: string): string => rel.split("/")[0] ?? rel;

/**
 * What makes two entries the same: one surface kind AND one real path. The
 * kind is part of it because an agent and a command that share a source file
 * are two things the harness runs, not one discovered twice. The path is where
 * the entry IS on disk: a manifest-listed entry sits wherever the manifest
 * points (`origin`), not under the directory it is keyed in, so a manifest
 * listing a folder another scope also reads is still one entry (#1121). An
 * inline manifest entry's origin is the manifest itself, which no walked entry
 * shares.
 */
function entryIdentity(
  view: FileView,
  { kind, folder, tree }: ReadFolder,
  rel: string,
): string {
  const onDisk = sourceOf(tree, rel, join(view.root, folder.dir));
  const tail = rel.length - entryOf(rel).length;
  const entry = onDisk.slice(0, onDisk.length - tail);
  return `${kind}\u0000${view.realpath(entry) ?? entry}`;
}

/** The identity of every entry (skill folder, or top-level file) in `reads`. */
const entriesIn = (
  view: FileView,
  reads: readonly ReadFolder[],
): ReadonlySet<string> =>
  new Set(
    reads.flatMap((read) =>
      Object.keys(read.tree.files).map((rel) => entryIdentity(view, read, rel)),
    ),
  );

/**
 * The link policy a surface's walk gets: the SKILLS surface may cross one
 * directory link per path — a linked skill folder is how `testbud init`
 * installs a skill, and the harness lists it — every other surface none.
 */
const linksFor = (kind: LoadedKind, root: string): LinkHop =>
  kind === "skill" ? { scanRoot: root, mayFollow: true } : NO_DIR_LINKS;

/**
 * The readers {@link manifestOverlays} needs, over this loader's own walk: a
 * listed directory is read by {@link readTree}, so excludes, the link policy and
 * the size cap apply to it exactly as to a default surface directory.
 */
function overlayReaders({
  view,
  excluded,
  rootName,
}: Omit<LoadAt, "layout">): OverlayReaders<PluginNotLoadedReason> {
  return {
    root: view.root,
    rootName,
    kindOf: (path) => entryKindIn(view, path),
    excluded,
    readDir: (dir, kind) => listedDirTree({ view, excluded }, dir, kind),
    readFile: (path) => textOrFailure(view, path),
    missing: { kind: "missing" },
    notAFile: { kind: "not-a-file" },
    notADir: { kind: "not-a-dir" },
  };
}

/** A manifest-listed directory, walked as its surface's default directory is. */
function listedDirTree(
  { view, excluded }: Pick<LoadAt, "view" | "excluded">,
  dir: string,
  kind: SurfaceKind,
): Tree {
  if (!walkableRootIn(view, dir, view.root)) return EMPTY_TREE;
  const links = linksFor(kind, view.root);
  return readTree({ view, base: dir, excluded }, dir, links);
}

/** Whether a path is a directory, a file, or absent, as the view sees it. */
function entryKindIn(view: FileView, path: string): "file" | "dir" | "missing" {
  if (view.entry(path).kind !== "present") return "missing";
  return isDirIn(view, path) ? "dir" : "file";
}

/** One file's text, or the view's reason it could not be read. */
function textOrFailure(
  view: FileView,
  path: string,
): { readonly text: string } | { readonly failure: ReadFailure } {
  const text = textOf(view, path);
  return Result.isSuccess(text)
    ? { text: text.success }
    : { failure: text.failure };
}

/** Where a tree's file came from: a manifest-listed origin, else under its walked dir. */
function sourceOf(tree: Tree, rel: string, dir: string): string {
  return tree.origin?.[rel] ?? join(dir, rel);
}

/** `tree` with the files a manifest lists merged in beside its own. */
const merged = (tree: Tree, overlay: Tree): Tree => ({
  files: { ...tree.files, ...overlay.files },
  notLoaded: [...tree.notLoaded, ...overlay.notLoaded],
  origin: { ...tree.origin, ...overlay.origin },
});

/**
 * One folder with the manifest's listed paths applied: a key that REPLACES its
 * directory empties every plugin folder of that kind, and the listed files go
 * into the first of them; one that ADDS leaves them all as the walk read them.
 */
function overlaid(
  read: ReadFolder,
  overlays: readonly ManifestOverlay<PluginNotLoadedReason>[],
): ReadFolder {
  const overlay = overlays.find((o) => o.kind === read.kind);
  if (overlay === undefined || read.declared) return read;
  const isTarget = overlay.folder.dir === read.folder.dir;
  if (!isTarget && read.folder.scope !== "plugin") return read;
  const own = overlay.combine === "adds" ? read.tree : EMPTY_TREE;
  return { ...read, tree: isTarget ? merged(own, overlay.tree) : own };
}

/** One declared folder as the harness reads it: its walk, less the markdown it refuses. */
function readFolder({ view, excluded }: LoadAt, read: FolderRead): ReadFolder {
  const { kind, folder } = read;
  const links = linksFor(kind, view.root);
  const tree = surfaceTreeAt(
    view,
    join(view.root, folder.dir),
    excluded,
    links,
  );
  const files = Object.entries(tree.files).filter(
    ([rel]) => !isRefusedMarkdown(kind, folder, rel),
  );
  return { ...read, tree: { ...tree, files: Object.fromEntries(files) } };
}

/** Whether a folder holds a file the harness loads; a stray `README.md` is none. */
const holdsLoadable = ({ kind, folder, tree }: ReadFolder): boolean =>
  Object.keys(tree.files).some((rel) => isLoadable(kind, folder, rel));

/** A folder with the files of it that no earlier folder already loaded. */
interface FreshFolder {
  readonly read: ReadFolder;
  readonly files: readonly LoadedFile[];
}

/**
 * The files of each folder whose ENTRY no earlier one already loaded. Dedup is
 * by whole entry, never by file: `.claude/skills` linked to `../skills`
 * resolves every skill folder to one already read, so each is read once (#761);
 * two distinct skill folders keep every file they hold, even a helper they
 * share through a link.
 */
function freshFolders(
  { view, layout }: LoadAt,
  loaded: readonly ReadFolder[],
): readonly FreshFolder[] {
  return loaded.map((read, i) => {
    const { kind, folder, tree } = read;
    const taken = entriesIn(
      view,
      loaded.slice(0, i).filter((earlier) => earlier.kind === kind),
    );
    const relocate = !read.declared && relocates(loaded, kind);
    const at = { layout, kind, folder, relocate };
    const files = Object.entries(tree.files)
      .filter(([rel]) => !taken.has(entryIdentity(view, read, rel)))
      .map(([rel, text]) => ({
        key: keyOf(at, rel),
        text,
        onDisk: sourceOf(tree, rel, join(view.root, folder.dir)),
      }));
    return { read, files };
  });
}

/** How many files these folders hold. */
const filesIn = (folders: readonly FreshFolder[]): number =>
  folders.reduce((n, { files }) => n + files.length, 0);

/**
 * The keys a project folder holds that no plugin reads. A project file the
 * plugin manifest lists ships with the plugin, so it is not here whatever its
 * path.
 */
function projectOnlyKeys(
  view: FileView,
  reads: readonly ReadFolder[],
  fresh: readonly FreshFolder[],
): readonly string[] {
  const isPlugin = (r: FolderRead) =>
    !r.declared && r.folder.scope === "plugin";
  const plugin = entriesIn(view, reads.filter(isPlugin));
  return fresh
    .filter(({ read }) => isProjectSurface(read))
    .flatMap(({ read, files }) => {
      const dir = `${read.folder.dir}/`;
      return files
        .map((f) => f.key)
        .filter(
          (key) =>
            !plugin.has(entryIdentity(view, read, key.slice(dir.length))),
        );
    });
}

/** A project's own surface folder: rules are instructions, not a surface. */
const isProjectSurface = (r: FolderRead): boolean =>
  r.kind !== "rule" && !r.declared && r.folder.scope === "project";

/**
 * Read every folder the layout declares, and those under each root the owner
 * declared, into the file map. A folder with no file the harness loads
 * contributes nothing; `core/surface-scopes.ts` says which folders and why, and
 * `keyOf` what a file is keyed under.
 *
 * Rules (`.claude/rules/*.md` on Claude Code) are read for the checks that read
 * text and are never counted: they are instructions, not something a run
 * invokes, so they do not make a machine out of an empty directory (#175).
 *
 * `<root>/SKILL.md` is a directory that IS one skill, so pointing at it works.
 */
function materializeSurfaces(
  at: LoadAt,
  manifest: ManifestRead["manifest"],
  surfaceRoots: readonly string[] | undefined,
): MaterializedSurfaces {
  const { view, layout } = at;
  const overlays = manifestOverlays(layout, manifest, overlayReaders(at));
  const reads = folderReads(layout, normalizeSurfaceRoots(surfaceRoots)).map(
    (read) => overlaid(readFolder(at, read), overlays),
  );
  // Every folder read above, whether or not it is materialized below: a file it
  // found and could not read is reported either way.
  const notLoaded = reads.flatMap((r) => r.tree.notLoaded);
  const single = singleSkill(at);
  if (single !== null)
    return { ...single, notLoaded: [...notLoaded, ...single.notLoaded] };
  const fresh = freshFolders(at, reads.filter(holdsLoadable));
  return {
    files: fresh.flatMap((f) => f.files),
    folders: fresh.filter(({ read }) => read.kind !== "rule"),
    projectOnly: projectOnlyKeys(view, reads, fresh),
    notLoaded,
  };
}

/**
 * The whole directory as one skill, when it holds a `SKILL.md` and the harness
 * has skills: its bundled resources (scripts, references, assets) ship too.
 */
function singleSkill(at: LoadAt): MaterializedSurfaces | null {
  const { view, layout, excluded, rootName } = at;
  const { root } = view;
  const home =
    projectHome(layout, "skill") ?? foldersOf(layout, "skill").at(0)?.dir;
  if (
    home === undefined ||
    !hookDiskOf(view).exists(join(root, SESSION_SKILL_FILE))
  )
    return null;
  // No `walkableRootIn` here on purpose: `root` is the directory the CALLER
  // named (`testbud audit <dir>`), not one this walk discovered, and refusing
  // to read the path someone explicitly pointed at is not a containment rule.
  const tree = readTree({ view, base: root, excluded }, root);
  const files = Object.entries(tree.files).map(([rel, text]) => ({
    key: join(home, rootName, rel),
    text,
    onDisk: join(root, rel),
  }));
  return {
    files,
    folders: [],
    projectOnly: [],
    notLoaded: tree.notLoaded,
  };
}

/**
 * The warning for a directory that yields neither hooks nor files. True of the
 * harness that read it, not of the directory: another harness may read more.
 */
export const NOTHING_LOADED =
  "nothing was loaded (no hooks, CLAUDE.md, skills, agents, or commands) — an integration test of it would run an agent with nothing installed.";

/**
 * Flag surfaces a run holds but does not exercise by itself. A subagent
 * (`agents/`) runs only when the model calls it, a slash command (`commands/`)
 * only when the prompt names it, and an MCP server is not among the loaded
 * files. A plugin that yields neither hooks nor files would otherwise be a
 * silent empty machine.
 */
function pluginWarnings(
  view: FileView,
  folders: readonly FreshFolder[],
  { hooks, files }: { readonly hooks: unknown; readonly files: object },
  { layout }: ManifestRead,
): string[] {
  const warnings: string[] = [];
  const count = (kind: LoadedKind): number =>
    filesIn(folders.filter(({ read }) => read.kind === kind));
  // Only a folder that added a file of its own is a discovery level: one that
  // is a link to another adds nothing. A declared root's files are not the
  // harness's own, so they are not counted.
  const multiScope = multiScopeWarning(
    folders.filter((f) => f.files.length > 0).map((f) => f.read),
    filesIn(folders.filter(({ read }) => !read.declared)),
  );
  if (multiScope !== undefined) warnings.push(multiScope);
  if (count("agent") > 0) {
    warnings.push(
      `plugin defines ${String(count("agent"))} subagent file(s) under ${folderName(layout, "agent")}/ — one runs only when the model calls it: script that call in runHarnessTest, or run an eval.`,
    );
  }
  if (count("command") > 0) {
    warnings.push(
      `plugin defines ${String(count("command"))} slash-command file(s) under ${folderName(layout, "command")}/ — one runs only when the prompt is its slash command.`,
    );
  }
  if (hasMcp(view, layout)) {
    warnings.push(
      `plugin declares MCP server(s) (${mcpPlace(layout)}) — the loaded files do not start it; pass the plugin in \`extensions\` and the run does.`,
    );
  }
  if (!hooks && Object.keys(files).length === 0) {
    warnings.push(NOTHING_LOADED);
  }
  return warnings;
}

/** What a layout calls its folder of `kind`: the last segment of the first one. */
const folderName = (layout: PluginLayout, kind: SurfaceKind): string =>
  basename(foldersOf(layout, kind).at(0)?.dir ?? kind);

/**
 * Whether the harness finds MCP servers declared: a file holds the servers'
 * key, or cannot be read and may. A file that is there without the key declares
 * none.
 */
function hasMcp(view: FileView, layout: PluginLayout): boolean {
  const { declaring, unread } = declaredMcpServers(view, layout);
  return declaring.length > 0 || unread.some(hidesServers);
}

/** The key servers are declared under, and the file of their own. */
const mcpPlace = ({ mcpFiles }: PluginLayout): string =>
  [mcpFiles.at(0)?.key.join("."), mcpFiles.at(-1)?.path].join(" / ");

/**
 * Whether the plugin declares LSP servers: the layout's config file at the
 * plugin root, or its manifest key. A harness with no LSP servers says nothing.
 */
function declaresLspServers(
  view: FileView,
  { layout, manifest }: ManifestRead,
): boolean {
  const lsp = layout.lspServers;
  if (lsp === undefined) return false;
  const { exists } = hookDiskOf(view);
  if (lsp.files.some((file) => exists(join(view.root, file)))) return true;
  return manifest?.[lsp.manifestKey] !== undefined;
}

type HooksObj = { hooks?: Record<string, unknown[]> };

/**
 * Merge a loaded plugin's settings with inline settings. Inline wins; when both
 * declare hooks, the per-event arrays are concatenated (plugin hooks first), so
 * a test can layer an extra hook on top of the real plugin. Returns `undefined`
 * when neither side has hooks (so the caller skips `--settings`).
 */
function mergeSettings(base: { hooks?: unknown }, override: unknown): unknown {
  const baseHasHooks = base.hooks !== undefined;
  if (override === undefined) return baseHasHooks ? base : undefined;
  if (!baseHasHooks) return override;
  const b = base as HooksObj;
  const o = override as HooksObj;
  const events = new Set([
    ...Object.keys(b.hooks ?? {}),
    ...Object.keys(o.hooks ?? {}),
  ]);
  const hooks: Record<string, unknown[]> = {};
  for (const e of events) {
    hooks[e] = [...(b.hooks?.[e] ?? []), ...(o.hooks?.[e] ?? [])];
  }
  return { ...o, hooks };
}

/**
 * Resolve the effective harness for a test/eval (arm): load the plugin if given,
 * then layer inline settings + files on top. Shared by `runHarnessTest` and
 * the evals so both test the assembled machine the same way. `layout` is
 * REQUIRED (no harness default at the composition root), and so is `viewOf`:
 * the root that calls this decides how a plugin directory is read.
 */
export function resolveHarness(
  opts: {
    plugin?: string;
    settings?: unknown;
    files?: Record<string, string>;
  },
  layout: PluginLayout,
  viewOf: ViewOf,
): { settings: unknown; files: Record<string, string> } {
  const loaded = opts.plugin
    ? loadPlugin(viewOf(opts.plugin), layout)
    : { settings: {}, files: {}, notLoaded: [] };
  // A run must not go ahead on a machine missing a file it ships: the test or
  // eval would pass or fail for a reason nobody can see. The scan reports such
  // a file and grades the rest; a run refuses, naming every one.
  if (loaded.notLoaded.length > 0)
    throw new Error(
      `cannot run the harness: ${loaded.notLoaded.map(describeNotLoaded).join("; ")}`,
    );
  return {
    files: { ...loaded.files, ...opts.files },
    settings: mergeSettings(loaded.settings, opts.settings),
  };
}
