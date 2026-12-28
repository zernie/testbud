/**
 * Which harnesses load the file at a repo-relative path, by their layouts
 * alone: what `compile` names a spec's harness by, and what a reader of several
 * harnesses attributes one file by (#1438).
 */
import { basename } from "node:path";

import type { HarnessAdapter } from "./core/adapter.js";

/** `path` and each shorter tail of it: a nested bundle has the layout of a root one. */
function tailsOf(path: string): readonly string[] {
  const segments = path.split("/");
  return segments.map((_, i) => segments.slice(i).join("/"));
}

// TODO(#1560): a harness may load a file it is not named for; ask its chain.
/** The harnesses whose instruction file `path` is, in any folder. */
export const instructionReadersOf = (
  path: string,
  harnesses: readonly HarnessAdapter[],
): readonly HarnessAdapter[] =>
  harnesses.filter((a) => a.layout.instructionFile === basename(path));

/**
 * The harnesses of `harnesses` that load `path`, at the root or in a nested
 * bundle; none when no layout has a place for it. An instruction file belongs
 * to the harness it is named for, not to every layout that mentions it.
 */
export function harnessesLoading(
  path: string,
  harnesses: readonly HarnessAdapter[],
): readonly HarnessAdapter[] {
  const instruction = instructionReadersOf(path, harnesses);
  if (instruction.length > 0) return instruction;
  const loadedAt = (tail: string) => harnesses.filter((a) => a.claims(tail));
  return (
    tailsOf(path)
      .map(loadedAt)
      .find((as) => as.length > 0) ?? []
  );
}
