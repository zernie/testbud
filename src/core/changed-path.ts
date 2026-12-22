/**
 * One entry of a git change listing, for `testbud test --changed`.
 *
 * 🔴 WHY TWO KINDS. Git reports a submodule, and an untracked nested repository,
 * as ONE path (`sub`), never by the files in it. Compared as a file it matches
 * nothing (`sub` is not `sub/lib.mjs`), so every test that depends on it was
 * skipped and the run passed. As a `tree` it says what git said: anything at or
 * below this path may have changed.
 *
 * A tree is not expanded into the files its two commits differ in: a CI clone
 * often lacks the old commit, and a listing that fails there would drop tests.
 *
 * Paths are POSIX and relative to the run's cwd.
 */
import { minimatch } from "minimatch";

export type ChangedPath =
  | { readonly kind: "file"; readonly path: string }
  /** `""` is the cwd itself, or a folder above it. */
  | { readonly kind: "tree"; readonly path: string };

/** Is `path` the folder `dir` or below it? `""` is the cwd. */
function isWithin(path: string, dir: string): boolean {
  if (dir === "") return path !== ".." && !path.startsWith("../");
  return path === dir || path.startsWith(`${dir}/`);
}

/** Can this change have changed the file or folder at `path`? */
export function covers(changed: ChangedPath, path: string): boolean {
  switch (changed.kind) {
    case "file":
      return changed.path === path;
    case "tree":
      return isWithin(path, changed.path);
  }
}

/** Can this change have changed a file `glob` matches? */
export function mayMatch(changed: ChangedPath, glob: string): boolean {
  switch (changed.kind) {
    case "file":
      return minimatch(changed.path, glob, { dot: true });
    case "tree":
      return (
        changed.path === "" ||
        minimatch(changed.path, glob, { dot: true, partial: true })
      );
  }
}

/** The change as the run prints it. */
export function describeChanged(changed: ChangedPath): string {
  switch (changed.kind) {
    case "file":
      return changed.path;
    case "tree":
      return `${changed.path === "" ? "." : changed.path} (a git submodule or nested repository)`;
  }
}
