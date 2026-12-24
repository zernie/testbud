/**
 * Which paths are one file, for a repository several harnesses read.
 *
 * Two paths are one file when a link leads from one to the other, or when they
 * are the same place in two harnesses' own folders and hold the same bytes:
 * `.claude/skills/ship/SKILL.md` beside an identical
 * `.agents/skills/ship/SKILL.md`. A skill is its whole folder, so a script that
 * differs, or is missing from one, makes two skills. A test beside one copy does
 * not: it is about the skill, not part of it. Tools that keep several harnesses
 * in step write such copies, and no tool is named here: what they wrote decides.
 *
 * The one answer to that question: the merge of the scans and the test
 * coverage both ask here, so they cannot count a repository differently.
 */
import { firstBy, identity, unique } from "remeda";

import type { FileView } from "./core/file-view.js";
import {
  materializePrefix,
  SURFACE_KINDS,
  type PluginLayout,
} from "./core/layout.js";
import { basename, dirname, join, relative, resolve } from "./posix-path.js";
import { isTestbudTest } from "./source-kinds.js";

/** Which file a path stands for, links followed and copies taken as one. */
export interface RealFiles {
  /** The file `path` stands for, absolute; `path` itself when it opens none. */
  readonly real: (path: string) => string;
  /** Whether `path` reaches its file through a link. */
  readonly linked: (path: string) => boolean;
  /**
   * Every path in the harnesses' folders that stands for the file `path` does,
   * itself first, relative to the view's root. What a user says about one path
   * of a file has to be weighed against what they say about the others.
   */
  readonly paths: (path: string) => readonly string[];
}

/** Where the harnesses keep one kind of surface, and what one of them is. */
interface Homes {
  readonly dirs: readonly string[];
  /** A skill is the folder its file sits in; any other surface is its file. */
  readonly unit: "folder" | "file";
}

/** The folders `layouts` keep their skills in, their agents in, and so on. */
const homesByKind = (layouts: readonly PluginLayout[]): readonly Homes[] =>
  SURFACE_KINDS.map((kind) => ({
    dirs: unique(
      layouts.flatMap((layout) => {
        const dir = layout.legacySurfaces[kind];
        return dir === undefined ? [] : [join(materializePrefix(layout), dir)];
      }),
    ),
    unit: kind === "skill" ? "folder" : "file",
  }));

/** One spelling of a path, and what has to match for two to be one file. */
interface Place {
  readonly path: string;
  readonly unit: Homes["unit"];
}

/**
 * `path` as each harness's folder for that kind of surface would spell it;
 * none when it is in no such folder. The part before the folder stays, so
 * packages with a skill of one name are never compared with each other.
 */
function placesOf(path: string, kinds: readonly Homes[]): readonly Place[] {
  return kinds.flatMap(({ dirs, unit }) =>
    dirs.flatMap((home) => {
      const at = path.lastIndexOf(`/${home}/`);
      if (at === -1) return [];
      const tail = path.slice(at + home.length + 2);
      return dirs.map((h) => ({
        path: `${path.slice(0, at)}/${h}/${tail}`,
        unit,
      }));
    }),
  );
}

/** Whether both paths open a file, and the files hold the same text. */
function sameBytes(view: FileView, a: string, b: string): boolean {
  const [x, y] = [view.read(a), view.read(b)];
  return x.kind === "text" && y.kind === "text" && x.text === y.text;
}

/** What a skill's folder ships: every file in it but the tests of it. */
const shippedIn = (view: FileView, dir: string): readonly string[] =>
  view
    .glob("**", { cwd: dir, dot: true, nodir: true })
    .filter((file) => !isTestbudTest(basename(file)));

/** Whether two folders ship the same files, byte for byte. */
function sameFolder(view: FileView, a: string, b: string): boolean {
  const files = unique([...shippedIn(view, a), ...shippedIn(view, b)]);
  return files.every((f) => sameBytes(view, join(a, f), join(b, f)));
}

/** The file a path opens, links followed; the path itself when there is none. */
const openedOf =
  (view: FileView) =>
  (path: string): string =>
    view.realpath(resolve(view.root, path)) ?? path;

/** The places that hold the file at `path`: linked to it, or a copy of it. */
function samePlaces(
  view: FileView,
  kinds: readonly Homes[],
  path: string,
): readonly string[] {
  const opened = openedOf(view);
  const at = resolve(view.root, path);
  // The folder's own path: a walk does not start inside a link.
  const folder = (p: string): string => opened(dirname(p));
  const isSame = (p: Place): boolean =>
    opened(p.path) === opened(path) ||
    (sameBytes(view, at, p.path) &&
      (p.unit === "file" || sameFolder(view, folder(at), folder(p.path))));
  const places = placesOf(at, kinds);
  return places.length < 2 ? [] : places.filter(isSame).map((p) => p.path);
}

/** {@link RealFiles} of a view; a path is relative to its root, or absolute. */
export function realFilesOf(
  view: FileView,
  layouts: readonly PluginLayout[],
): RealFiles {
  const kinds = homesByKind(layouts);
  const root = view.realpath(view.root) ?? view.root;
  const opened = openedOf(view);
  const same = (path: string): readonly string[] =>
    samePlaces(view, kinds, path);
  return {
    // The first by spelling, so every copy answers with the same path.
    real: (path) =>
      firstBy([opened(path), ...same(path).map(opened)], identity()),
    paths: (path) =>
      unique([path, ...same(path).map((p) => relative(resolve(view.root), p))]),
    linked: (path) =>
      ![path, resolve(root, path), resolve(view.root, path)].includes(
        opened(path),
      ),
  };
}
