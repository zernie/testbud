/**
 * Whose `.testbudrc.json#harnesses` a command reads when it is given a folder.
 *
 * The folder's own list first: `lint packages/app` is the same run as `lint`
 * inside it (#1034). Without one, the list of the project the command runs in,
 * when the folder is part of it. Another repository (`audit ../other`) is
 * never read under this one's list.
 */
import type { HarnessSelectionInput } from "./adapter-registry.js";
import { frameAt, frameFor } from "./core/frame.js";

type Declarations = HarnessSelectionInput["declared"];

/** A list of harnesses, and the folder of the config it is written in. */
export interface Declared {
  readonly harnesses: Declarations;
  /** The declared `roots` are relative to it. */
  readonly dir: string;
}

const isDeclared = (harnesses: Declarations = {}): boolean =>
  Object.keys(harnesses).length > 0;

/** The declaration that holds for `target`; `ownOf` reads a folder's own config. */
export function declaredFor(
  target: string,
  project: Declared,
  ownOf: (dir: string) => Declarations,
): Declared {
  if (target === project.dir) return project;
  const own = { harnesses: ownOf(target), dir: target };
  const inProject =
    frameFor(project.dir, target).root === frameAt(project.dir).root;
  return isDeclared(own.harnesses) || !inProject ? own : project;
}
