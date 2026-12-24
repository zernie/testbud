/**
 * Which paths are one file, for a repository several harnesses read.
 *
 * Two paths are one file when a link leads from one to the other, or when they
 * are the same place in two harnesses' own folders and hold the same bytes:
 * `.claude/skills/ship/SKILL.md` beside an identical
 * `.agents/skills/ship/SKILL.md`. Tools that keep several harnesses in step
 * write such copies, and no tool is named here: what they wrote decides. A copy
 * someone edited holds other bytes, so it is a file of its own again.
 *
 * The one answer to that question: the merge of the scans and the test
 * coverage both ask here, so they cannot count a repository differently.
 */
import { join, resolve } from "node:path";
import { firstBy, identity, unique } from "remeda";

import type { FileView } from "./core/file-view.js";
import {
  materializePrefix,
  SURFACE_KINDS,
  type PluginLayout,
} from "./core/layout.js";

/** Which file a path stands for, links followed and copies taken as one. */
export interface RealFiles {
  /** The file `path` stands for, absolute; `path` itself when it opens none. */
  readonly real: (path: string) => string;
  /** Whether `path` reaches its file through a link. */
  readonly linked: (path: string) => boolean;
}

/** The folders `layouts` keep their skills in, their agents in, and so on. */
const homesByKind = (
  layouts: readonly PluginLayout[],
): readonly (readonly string[])[] =>
  SURFACE_KINDS.map((kind) =>
    unique(
      layouts.flatMap((layout) => {
        const dir = layout.surfaces[kind];
        return dir === undefined ? [] : [join(materializePrefix(layout), dir)];
      }),
    ),
  );

/**
 * `path` as each harness's folder for that kind of surface would spell it;
 * none when it is in no such folder. The part before the folder stays, so
 * packages with a skill of one name are never compared with each other.
 */
function placesOf(
  path: string,
  kinds: readonly (readonly string[])[],
): readonly string[] {
  return kinds.flatMap((homes) =>
    homes.flatMap((home) => {
      const at = path.lastIndexOf(`/${home}/`);
      if (at === -1) return [];
      const tail = path.slice(at + home.length + 2);
      return homes.map((h) => `${path.slice(0, at)}/${h}/${tail}`);
    }),
  );
}

/** Whether both paths open a file, and the files hold the same text. */
function sameBytes(view: FileView, a: string, b: string): boolean {
  const [x, y] = [view.read(a), view.read(b)];
  return x.kind === "text" && y.kind === "text" && x.text === y.text;
}

/** {@link RealFiles} of a view; a path is relative to its root, or absolute. */
export function realFilesOf(
  view: FileView,
  layouts: readonly PluginLayout[],
): RealFiles {
  const kinds = homesByKind(layouts);
  const root = view.realpath(view.root) ?? view.root;
  const opened = (path: string): string =>
    view.realpath(resolve(view.root, path)) ?? path;
  return {
    real: (path) => {
      const own = opened(path);
      const places = placesOf(resolve(view.root, path), kinds);
      if (places.length < 2) return own;
      const same = places.map(opened).filter((p) => sameBytes(view, own, p));
      // The first by spelling, so every copy answers with the same path.
      return firstBy([own, ...same], identity());
    },
    linked: (path) =>
      ![path, resolve(root, path), resolve(view.root, path)].includes(
        opened(path),
      ),
  };
}
