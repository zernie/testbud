/**
 * The disk view: the machine's {@link FileView}, over a directory on disk.
 *
 * Every answer is one or two syscalls, made when asked. Nothing is cached: a
 * caller that writes files between two questions (a behavioural scan runs the
 * agent between scans) gets the disk as it is now.
 *
 * Semantics are `src/fs-walk.ts`'s: `lstat` describes the ENTRY (is it a
 * link?), `stat` describes what a link points at, and `realpath` names it.
 * Paths absent for an ordinary reason (`ENOENT`, `ENOTDIR`) are `missing`;
 * any other failure (a loop of links, `ELOOP`; a name too long,
 * `ENAMETOOLONG`) is `unreadable` with its code, never folded into `missing`.
 * `list` answers in readdir order; `glob` is glob's `globSync` verbatim.
 *
 * The io layer: `node:fs` and `glob` are legal here and nowhere on the scan
 * path above it.
 */
import { resolve } from "node:path";
import { globSync } from "glob";

import type { FileView, GlobOptions, IgnoreTest } from "../core/file-view.js";
import { entry, list, read, realpath } from "./disk-reads.io.js";

function isPatternList(
  x: readonly string[] | IgnoreTest,
): x is readonly string[] {
  return Array.isArray(x);
}

/** glob's `globSync`, from the port's options: copies of the lists, nothing added. */
function globOn(
  patterns: string | readonly string[],
  opts: GlobOptions,
): readonly string[] {
  const { ignore } = opts;
  return globSync(typeof patterns === "string" ? patterns : [...patterns], {
    cwd: opts.cwd,
    ignore:
      ignore === undefined || !isPatternList(ignore) ? ignore : [...ignore],
    dot: opts.dot,
    nodir: opts.nodir,
    nocase: opts.nocase,
    withFileTypes: false,
  });
}

/** The disk under `dir`, as a {@link FileView}. Stateless. */
export function diskView(dir: string): FileView {
  return { root: resolve(dir), entry, list, read, realpath, glob: globOn };
}
