/**
 * Whether an import whose file is absent is PROVABLY wrong. Two absences are
 * not: a file git ignores is on the author's machine and in no checkout, and a
 * file of a package that is not installed here arrives with the install. The
 * scan reads neither machine nor registry, so it says "not checked" of both.
 */
import type { DirListing } from "./instruction-imports.js";
import type { IsKeptOut } from "./kept-out.js";

/** Why nobody can tell, from the repository alone, whether the file is there. */
export type NotCheckable = "git-ignored" | "package-not-installed";

const INSTALLED = "node_modules";

/** The folder of the installed package `path` is in, or `null` outside one. */
function packageFolder(path: string): string | null {
  const segments = path.split("/");
  const at = segments.lastIndexOf(INSTALLED);
  if (at === -1) return null;
  const scoped = segments.at(at + 1)?.startsWith("@") ?? false;
  return segments.slice(0, at + (scoped ? 3 : 2)).join("/");
}

/**
 * Why an absent file cannot be called wrong, or `null` when it can. An
 * installed package is judged by what is in it, though git ignores it too: a
 * file it does not ship is wrong wherever the package is installed.
 */
export function notCheckable(
  path: string,
  list: DirListing,
  keptOut: IsKeptOut,
): NotCheckable | null {
  const pkg = packageFolder(path);
  if (pkg !== null)
    return list(pkg).length > 0 ? null : "package-not-installed";
  return keptOut(path, "file") ? "git-ignored" : null;
}
