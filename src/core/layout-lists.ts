/**
 * Readers of the lists a `PluginLayout` names its files and folders in. Every
 * reader goes through these, so none re-derives an order or a default.
 *
 * Pure, and free of any library: a compiled hook loads a layout.
 */
import { assertNever } from "./assert-never.js";
import type { InstructionScope } from "./instruction-chain.js";
import type {
  ConfigFile,
  FileFolder,
  FolderScope,
  SurfaceFolder,
} from "./layout-files.js";
import type { PluginLayout, SurfaceKind } from "./layout.js";

/** Every kind of folder a layout lists. */
export type FolderKind = SurfaceKind | "rule" | "output-style";

function allFolders(
  layout: PluginLayout,
  kind: FolderKind,
): readonly FileFolder[] {
  switch (kind) {
    case "skill":
    case "agent":
    case "command":
      return layout.surfaces[kind] ?? [];
    case "rule":
      return layout.rules ?? [];
    case "output-style":
      return layout.outputStyles?.folders ?? [];
    default:
      return assertNever(kind);
  }
}

/**
 * The folders the harness reads `kind` from, highest precedence first; those
 * of one `scope` alone when it is given. Empty: it has no such surface.
 */
export const foldersOf = (
  layout: PluginLayout,
  kind: FolderKind,
  scope?: FolderScope,
): readonly FileFolder[] =>
  allFolders(layout, kind).filter(
    (f) => scope === undefined || f.scope === scope,
  );

/** What the name of a file the harness reads in `folder` may end with, the longest first. */
export const suffixesOf = (folder: FileFolder): readonly string[] =>
  [...(folder.suffixes ?? [".md"])].sort((a, b) => b.length - a.length);

/**
 * The path `rel` without the suffix the harness reads files of `folder` by, the
 * longest one it ends with. `null` when it ends with none: the harness does not
 * read it.
 */
export function stemIn(folder: FileFolder, rel: string): string | null {
  const suffix = suffixesOf(folder).find((s) => rel.endsWith(s));
  return suffix === undefined ? null : rel.slice(0, -suffix.length);
}

/**
 * Where a repository keeps `kind` for this harness, and so where testbud puts
 * a new one: the first project folder. `null` when it has none.
 */
export const projectHome = (
  layout: PluginLayout,
  kind: FolderKind,
): string | null => foldersOf(layout, kind, "project").at(0)?.dir ?? null;

/** Where a loaded file is, for {@link keyOf}. */
export interface FoundIn {
  readonly layout: PluginLayout;
  readonly kind: FolderKind;
  readonly folder: SurfaceFolder;
  /**
   * No project folder of any kind holds a file the harness loads, so the
   * repository is a plugin alone.
   */
  readonly relocate: boolean;
}

/**
 * The key a loaded file goes under: its real path, `<folder>/<rel>`.
 *
 * One exception: a sandbox is a project, so a plugin alone has its files keyed
 * where a project keeps that kind. Only the first plugin folder moves, since
 * two moved together could hold one name twice; and a kind no project folder
 * exists for stays where it is.
 */
export function keyOf(
  { layout, kind, folder, relocate }: FoundIn,
  rel: string,
): string {
  const moves =
    relocate && foldersOf(layout, kind, "plugin").at(0)?.dir === folder.dir;
  const home = moves ? projectHome(layout, kind) : null;
  return `${home ?? folder.dir}/${rel}`;
}

/**
 * The folders of `kind` under a root the user declared (`roots` in
 * `.testbudrc.json`): `<root>/<dir>` for every folder of both scopes, so an
 * adapter that gains a folder never moves the ones already read. The root `.`
 * is the repository's own.
 */
export const rootedFolders = (
  layout: PluginLayout,
  kind: FolderKind,
  root: string,
): readonly FileFolder[] =>
  foldersOf(layout, kind).map((f) => ({
    ...f,
    dir: root === "." ? f.dir : `${root}/${f.dir}`,
  }));

/**
 * The one settings file testbud writes: the first committed one. Every write
 * asks here, so none lands in a file of one machine or of another agent.
 * `undefined` when the harness has no settings file.
 */
export const settingsTarget = (
  layout: Pick<PluginLayout, "settings">,
): ConfigFile | undefined => layout.settings?.repo[0];

/** One settings file, and whether a teammate has it too. */
export interface ScopedSettingsFile extends ConfigFile {
  readonly scope: InstructionScope;
}

/** The settings files, the committed ones first; `local` ones are never scored. */
export const settingsFiles = (
  layout: PluginLayout,
): readonly ScopedSettingsFile[] => [
  ...(layout.settings?.repo ?? []).map((f) => ({
    ...f,
    scope: "repo" as const,
  })),
  ...(layout.settings?.local ?? []).map((f) => ({
    ...f,
    scope: "local" as const,
  })),
];

/** The settings files, the one that wins first: a machine's own over the committed. */
export const settingsByPrecedence = (
  layout: PluginLayout,
): readonly ConfigFile[] => [
  ...(layout.settings?.local ?? []),
  ...(layout.settings?.repo ?? []),
];

const escapeRe = (s: string): string =>
  s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Any file of `folder`, at any depth, as a RegExp source without anchors. */
const filesOf = (folder: FileFolder): string =>
  `${escapeRe(folder.dir)}/(?:.+/)?[^/]+(?:${suffixesOf(folder).map(escapeRe).join("|")})`;

const ruleFiles = (layout: PluginLayout): string =>
  foldersOf(layout, "rule").map(filesOf).join("|");

/**
 * Matches a rule file of the repository root, at any depth of a rules folder:
 * the vendor reads them recursively. Anchored, so another tool's `rules/` tree
 * never matches (#271). `null` when the layout has no rules folder.
 */
export function ruleFileRe(layout: PluginLayout): Readonly<RegExp> | null {
  const files = ruleFiles(layout);
  return files === "" ? null : new RegExp(`^(?:${files})$`);
}

/**
 * A rule file in a FOLDER's own rules folder, `pkg/.claude/rules/api.md`; group
 * 1 is that folder. Claude Code loads one the first time a file in the folder
 * is read, never at launch. Measured on 2.1.332 (2026-11-25): neither of
 * `pkg/.claude/rules/{u,s}.md` loaded when `other/b.txt` was read; both arrived
 * as `nested_memory` once `pkg/a.txt` was.
 */
export function folderRuleFileRe(
  layout: PluginLayout,
): Readonly<RegExp> | null {
  const files = ruleFiles(layout);
  return files === "" ? null : new RegExp(`^(.+?)/(?:${files})$`);
}
