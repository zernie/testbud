/**
 * The surfaces of one repository that no harness of the run reads: the bounded
 * walk (`./surface-discovery-fs.ts`) put to the one detector
 * (`unclaimedSurfaceFindings`, `./core/surface-discovery.ts`), with what only
 * the loaded files can answer.
 *
 * Silent on three kinds of file, each accounted for elsewhere: one in a folder
 * a harness outside the run owns, one a harness already loads through a link,
 * and a copy of one it loads: same kind, same name, same text below the
 * frontmatter. A sync tool rewrites the frontmatter for each harness, never the
 * text, so other text means a source nobody synced, or another skill.
 */
import { unique } from "remeda";

import type { FileView } from "./core/file-view.js";
import { frontmatterBody } from "./core/frontmatter-read.js";
import { ownsPath } from "./core/harness-evidence.js";
import {
  unclaimedSurfaceFindings,
  type DeclaredRootScope,
  type DiscoveredKind,
  type DiscoveredSurface,
  type UnclaimedSurfaceFinding,
} from "./core/surface-discovery.js";
import type { ExcludeSet } from "./exclude.js";
import { REGISTERED_LAYOUTS } from "./layout-registry.js";
import type { LoadedPlugin } from "./plugin-loader.js";
import type { SurfaceClassifier } from "./scan-core.js";
import { basename, dirname, relative, resolve } from "./posix-path.js";
import { realFilesOf, type RealFiles } from "./same-file.js";
import { boundedSurfacePaths } from "./surface-discovery-fs.js";

/** One harness's scan, as far as this question needs it. */
export interface UnreadInput {
  /** Every harness of the run, the one scanning included. */
  readonly run: readonly DeclaredRootScope[];
  readonly excludes: ExcludeSet | undefined;
  /** What the scanning harness loaded, and how its paths are told apart. */
  readonly loaded: Pick<LoadedPlugin, "sources">;
  readonly cls: SurfaceClassifier;
}

/** What a copy of a surface keeps: its kind, and its folder or file name. */
function nameOf(kind: DiscoveredKind, path: string): string {
  return kind === "skill"
    ? `${kind}:${basename(dirname(path))}`
    : `${kind}:${basename(path).replace(/\.[^.]+$/, "")}`;
}

/** The kind of a loaded file, or `undefined` for one that is no surface. */
function kindOf(
  cls: SurfaceClassifier,
  key: string,
): DiscoveredKind | undefined {
  if (cls.isSkill(key)) return "skill";
  if (cls.isAgent(key)) return "agent";
  return cls.isCommand(key) ? "command" : undefined;
}

/** What two copies of a surface share: its name, and its text. */
const copyId = (
  view: FileView,
  { kind, path }: Pick<DiscoveredSurface, "kind" | "path">,
): string => {
  const read = view.read(resolve(view.root, path));
  const text = read.kind === "text" ? frontmatterBody(read.text).trim() : "";
  return JSON.stringify([nameOf(kind, path), text]);
};

/** The loaded surfaces: the real file of each, and its {@link copyId}. */
function loadedOf(
  view: FileView,
  files: RealFiles,
  { loaded, cls }: UnreadInput,
): { readonly real: readonly string[]; readonly copies: readonly string[] } {
  const surfaces = Object.entries(loaded.sources).flatMap(([key, path]) => {
    const kind = kindOf(cls, key);
    return kind === undefined ? [] : [{ kind, path }];
  });
  return {
    real: unique(surfaces.map((s) => files.real(s.path))),
    copies: unique(surfaces.map((s) => copyId(view, s))),
  };
}

/** Whether `run` says so: another harness's own folder. */
const ownedElsewhere = (
  run: readonly DeclaredRootScope[],
  path: string,
): boolean =>
  REGISTERED_LAYOUTS.some(
    (l) => !run.some((s) => s.layout.name === l.name) && ownsPath(l, path),
  );

/** Whether `path` only leads to another file of `paths`, which is reported itself. */
function repeats(
  view: FileView,
  files: RealFiles,
  paths: ReadonlySet<string>,
): (path: string) => boolean {
  const root = view.realpath(view.root) ?? view.root;
  return (path) =>
    files.linked(path) && paths.has(relative(root, files.real(path)));
}

/** Every folder of surfaces no harness of `input.run` reads, as this scan sees it. */
export function unreadSurfacesIn(
  view: FileView,
  input: UnreadInput,
): readonly UnclaimedSurfaceFinding[] {
  const paths = boundedSurfacePaths(view, input.excludes);
  const files = realFilesOf(
    view,
    input.run.map((s) => s.layout),
  );
  const loaded = loadedOf(view, files, input);
  const repeated = repeats(view, files, new Set(paths));
  const covered = (surface: DiscoveredSurface): boolean =>
    ownedElsewhere(input.run, surface.path) ||
    loaded.copies.includes(copyId(view, surface)) ||
    loaded.real.includes(files.real(surface.path)) ||
    repeated(surface.path);
  return unclaimedSurfaceFindings(
    paths,
    { run: input.run, registered: REGISTERED_LAYOUTS },
    covered,
  );
}

/**
 * One list out of every harness's: a file stays unread only while no harness
 * loaded it, and a folder only while it holds such a file.
 */
export function unreadByAll<T extends UnclaimedSurfaceFinding>(
  merged: readonly T[],
  scans: readonly (readonly UnclaimedSurfaceFinding[])[],
): readonly T[] {
  const unreadIn = (scan: readonly UnclaimedSurfaceFinding[], file: string) =>
    scan.some((u) => u.files.includes(file));
  return merged
    .map((u) => ({
      ...u,
      files: u.files.filter((f) => scans.every((s) => unreadIn(s, f))),
    }))
    .filter((u) => u.files.length > 0);
}
