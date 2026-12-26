/**
 * The surfaces of one repository that no harness of the run reads: the bounded
 * walk (`./surface-discovery-fs.ts`) put to the one detector
 * (`unclaimedSurfaceFindings`, `./core/surface-discovery.ts`), with what only
 * the loaded files can answer.
 *
 * Silent on five kinds of file, each accounted for elsewhere: one inside a
 * plugin the repository lists or switches on (`./plugin-setups.ts`), one in a
 * folder a harness outside the run owns, one of a tool testbud does not support yet
 * ({@link UnreadFiles.otherTools}), one a harness already loads through a link,
 * and a copy of one it loads: same kind, same name, same text below the
 * frontmatter. A sync tool rewrites the frontmatter for each harness, never the
 * text, so other text means a source nobody synced, or another skill.
 */
import { unique } from "remeda";

import { relativeUnder, type FileView } from "./core/file-view.js";
import { frontmatterBody } from "./core/frontmatter-read.js";
import { ownsPath } from "./core/harness-evidence.js";
import {
  otherToolFiles,
  otherToolOf,
  type OtherToolFile,
} from "./core/other-tool.js";
import {
  discoverSurfaces,
  unclaimedSurfaceFindings,
  type DeclaredRootScope,
  type DiscoveredKind,
  type DiscoveredSurface,
  type UnclaimedSurfaceFinding,
} from "./core/surface-discovery.js";
import type { ExcludeSet } from "./exclude.js";
import { REGISTERED_LAYOUTS } from "./layout-registry.js";
import type { LoadedPlugin } from "./plugin-loader.js";
import { namedPlugins } from "./plugin-setups.js";
import type { SurfaceClassifier } from "./scan-core.js";
import { basename, dirname, relative, resolve } from "./posix-path.js";
import { realFilesOf, type RealFiles } from "./same-file.js";
import {
  boundedSurfacePaths,
  evidenceReaderOf,
} from "./surface-discovery-fs.js";
import { UNSUPPORTED_TOOLS } from "./unsupported-tools.js";

/** One harness's scan, as far as this question needs it. */
export interface UnreadInput {
  /** Every harness of the run, the one scanning included. */
  readonly run: readonly DeclaredRootScope[];
  readonly excludes: ExcludeSet | undefined;
  /** What the scanning harness loaded, and how its paths are told apart. */
  readonly loaded: Pick<LoadedPlugin, "sources">;
  readonly cls: SurfaceClassifier;
  /** Every agent file the scan read, by path: none of them is unread. */
  readonly checked: readonly string[];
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

/** The text of a file below its frontmatter; empty when it cannot be read. */
function bodyOf(view: FileView, path: string): string {
  const read = view.read(resolve(view.root, path));
  return read.kind === "text" ? frontmatterBody(read.text).trim() : "";
}

/** What two copies of a surface share: its name, and its text. */
const copyId = (
  view: FileView,
  { kind, path }: Pick<DiscoveredSurface, "kind" | "path">,
): string => JSON.stringify([nameOf(kind, path), bodyOf(view, path)]);

/** What a harness loaded: the real file of each, and what tells a copy of one. */
interface Loaded {
  readonly real: readonly string[];
  /** The {@link copyId} of each surface. */
  readonly copies: readonly string[];
}

/** The loaded surfaces. */
function loadedOf(
  view: FileView,
  files: RealFiles,
  { loaded, cls }: UnreadInput,
): Loaded {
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

/** Whether a path is inside a plugin the repository itself names. */
function insidePlugin(
  view: FileView,
  files: RealFiles,
  run: readonly DeclaredRootScope[],
): (path: string) => boolean {
  const top = view.realpath(view.root) ?? view.root;
  const { found } = namedPlugins(
    view,
    run.map((s) => s.layout),
  );
  const plugins = found.map((m) => m.real).filter((real) => real !== top);
  return (path) =>
    plugins.some((dir) => relativeUnder(dir, files.real(path)) !== undefined);
}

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

/**
 * The agent files of tools testbud does not support, but for the ones the scan
 * checked: by the same real file, a surface as a copy of a loaded one
 * ({@link Loaded}), an instruction file by the same text.
 */
function otherToolFilesIn(
  view: FileView,
  { excludes, loaded: { sources }, run, checked }: UnreadInput,
  { files, loaded }: { readonly files: RealFiles; readonly loaded: Loaded },
): readonly OtherToolFile[] {
  const names = unique(run.map((s) => s.layout.instructionFile));
  const instructions = Object.entries(sources).flatMap(([key, path]) =>
    names.includes(key) ? [path] : [],
  );
  const real = [...loaded.real, ...checked.map((p) => files.real(p))];
  const texts = instructions.map((p) => bodyOf(view, p));
  const isLoaded = (path: string): boolean => {
    const surface = discoverSurfaces([path]).at(0);
    return (
      real.includes(files.real(path)) ||
      (surface === undefined
        ? texts.includes(bodyOf(view, path))
        : loaded.copies.includes(copyId(view, surface)))
    );
  };
  return otherToolFiles(
    UNSUPPORTED_TOOLS,
    evidenceReaderOf(view, excludes),
  ).filter(({ path }) => !isLoaded(path));
}

/** What no harness of a run reads, as one harness's scan sees it. */
export interface UnreadFiles {
  /** The folders of surfaces nothing testbud knows accounts for. */
  readonly surfaces: readonly UnclaimedSurfaceFinding[];
  /** The agent files of a tool testbud knows and does not support yet. */
  readonly otherTools: readonly OtherToolFile[];
}

/** Every agent file no harness of `input.run` reads, as this scan sees it. */
export function unreadFilesIn(view: FileView, input: UnreadInput): UnreadFiles {
  const paths = boundedSurfacePaths(view, input.excludes);
  const files = realFilesOf(
    view,
    input.run.map((s) => s.layout),
  );
  const loaded = loadedOf(view, files, input);
  const repeated = repeats(view, files, new Set(paths));
  const ofPlugin = insidePlugin(view, files, input.run);
  const covered = (surface: DiscoveredSurface): boolean =>
    ownedElsewhere(input.run, surface.path) ||
    ofPlugin(surface.path) ||
    otherToolOf(UNSUPPORTED_TOOLS, surface.path) !== undefined ||
    loaded.copies.includes(copyId(view, surface)) ||
    loaded.real.includes(files.real(surface.path)) ||
    repeated(surface.path);
  return {
    surfaces: unclaimedSurfaceFindings(
      paths,
      { run: input.run, registered: REGISTERED_LAYOUTS },
      covered,
    ),
    otherTools: otherToolFilesIn(view, input, { files, loaded }),
  };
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
