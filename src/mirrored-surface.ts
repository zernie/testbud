/**
 * One skill or subagent a repository keeps for several harnesses: a link in a
 * second harness's folder, or a byte-identical copy a sync tool wrote there. A
 * probe names the surface, not the file, so it exercised every such file (#1438).
 */
import type { Surface } from "./test-coverage.js";

/** What tells two files apart, all in repo-relative paths. */
export interface MirrorContext {
  /** The scored bundles' directories; `""` is the repository root. */
  readonly bundles: readonly string[];
  /** A file's text through any link, or null when it cannot be read. */
  readonly read: (path: string) => string | null;
}

const holds = (bundle: string, path: string): boolean =>
  bundle === "" || path.startsWith(`${bundle}/`);

/** The innermost bundle that holds `path`. */
const bundleOf = (bundles: readonly string[], path: string): string =>
  bundles
    .filter((b) => holds(b, path))
    .reduce((inner, b) => (b.length > inner.length ? b : inner), "");

/**
 * Whether two surfaces are one: the same text in the same bundle. The same text
 * in two bundles is two skills, each with its own tests.
 */
export function mirroredSurface({
  bundles,
  read,
}: MirrorContext): (a: Surface, b: Surface) => boolean {
  return (a, b) => {
    if (bundleOf(bundles, a.path) !== bundleOf(bundles, b.path)) return false;
    const text = read(a.path);
    return text !== null && text === read(b.path);
  };
}
