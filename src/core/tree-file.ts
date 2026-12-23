/**
 * How a run's `file(path)` reads the tree the agent left, on both tiers that
 * hand out a `Trace`.
 *
 * `null` means one thing, that nothing is at the path. A path that is there
 * and cannot be read (a directory, no permission) throws the disk's own error,
 * so a check says "cannot tell" instead of "absent".
 *
 * Pure: the caller passes the read.
 */
const NOTHING_THERE = new Set(["ENOENT", "ENOTDIR"]);

const nothingThere = (e: unknown): boolean =>
  e instanceof Error &&
  "code" in e &&
  typeof e.code === "string" &&
  NOTHING_THERE.has(e.code);

/** What `read` returns for a path, or null when nothing is there. */
export function textOrAbsent(read: () => string): string | null {
  try {
    return read();
  } catch (e) {
    if (nothingThere(e)) return null;
    throw e;
  }
}
