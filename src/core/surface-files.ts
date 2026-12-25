/**
 * Which files of a declared folder a harness loads, and which folder a path
 * belongs to. The loader and the classifiers read both answers here, so a
 * folder's suffix cannot count for one of them and not for another.
 *
 * Pure: every answer is about a path.
 */
import { foldersOf, stemIn } from "./layout-lists.js";
import type { FileFolder } from "./layout-files.js";
import {
  SESSION_SKILL_FILE,
  type PluginLayout,
  type SurfaceKind,
} from "./layout.js";

/** The kinds of folder whose files the loader reads into its file map. */
export type LoadedKind = SurfaceKind | "rule";

const lastSegment = (path: string): string =>
  path.slice(path.lastIndexOf("/") + 1);

/** Whether the harness loads `rel`, a path inside `folder`, as one of `kind`. */
export const isLoadable = (
  kind: LoadedKind,
  folder: FileFolder,
  rel: string,
): boolean =>
  kind === "skill"
    ? lastSegment(rel) === SESSION_SKILL_FILE
    : stemIn(folder, rel) !== null;

/**
 * Whether `rel` is a markdown file that `folder` holds and the harness does not
 * read, because files there are named with another suffix (`.mdc`,
 * `.instructions.md`). A script beside them is a helper, not a refused file.
 */
export const isRefusedMarkdown = (
  kind: LoadedKind,
  folder: FileFolder,
  rel: string,
): boolean =>
  kind !== "skill" && rel.endsWith(".md") && !isLoadable(kind, folder, rel);

/** A path under a declared folder, split there. */
export interface InFolder {
  readonly folder: FileFolder;
  /** The path inside the folder. */
  readonly rel: string;
}

/** Where `dir/` first ends in `path`, at a segment boundary; -1 when it is not there. */
function endOf(path: string, dir: string): number {
  const needle = `/${dir}/`;
  const at = `/${path}`.indexOf(needle);
  return at === -1 ? -1 : at + needle.length - 1;
}

/**
 * The folder of `kind` that `path` is in, wherever the folder sits: a declared
 * root holds the same folders below it (`.ai/skills`). The outermost folder
 * wins, and of two that end at one place the longer, more exact one.
 */
export function folderHolding(
  layout: PluginLayout,
  kind: LoadedKind,
  path: string,
): InFolder | null {
  const found = foldersOf(layout, kind)
    .map((folder) => ({ folder, end: endOf(path, folder.dir) }))
    .filter(({ end }) => end !== -1)
    .sort((a, b) => a.end - b.end || b.folder.dir.length - a.folder.dir.length)
    .at(0);
  return found === undefined
    ? null
    : { folder: found.folder, rel: path.slice(found.end) };
}

/** The folder of `kind` at the repository root that `path` is in. */
export function rootFolderHolding(
  layout: PluginLayout,
  kind: LoadedKind | "output-style",
  path: string,
): InFolder | null {
  const folder = foldersOf(layout, kind).find((f) =>
    path.startsWith(`${f.dir}/`),
  );
  return folder === undefined
    ? null
    : { folder, rel: path.slice(folder.dir.length + 1) };
}

/** Whether `path` is a file the harness loads as an agent or a command. */
export function isFileOf(
  layout: PluginLayout,
  kind: "agent" | "command",
  path: string,
): boolean {
  const at = folderHolding(layout, kind, path);
  return at !== null && isLoadable(kind, at.folder, at.rel);
}

/** Whether `path` is a rule file in the harness's own rules folder. */
export function isRuleFile(layout: PluginLayout, path: string): boolean {
  const at = rootFolderHolding(layout, "rule", path);
  return at !== null && isLoadable("rule", at.folder, at.rel);
}

/**
 * A subagent's name: its path under the folder, `/` written `:`, without the
 * suffix, so `agents/review/security.md` is `review:security`. A file name alone
 * would not be unique once the folder is read recursively, and the delegation
 * graph keys agents by name. `null` when `path` is no agent file.
 */
export function agentNameIn(layout: PluginLayout, path: string): string | null {
  const at = folderHolding(layout, "agent", path);
  const stem = at === null ? null : stemIn(at.folder, at.rel);
  return stem === null ? null : stem.replaceAll("/", ":");
}
