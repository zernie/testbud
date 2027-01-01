/**
 * `audit`'s side of the `deprecated-key-files` rule: every instruction spec that
 * still uses `keyFiles`. What counts as a use is `core/keyfiles-source.ts`, which
 * `src/rules/deprecated-key-files.ts` reads too, so the two cannot disagree. The
 * walk and the reads are the composition root's (`specsUsingKeyFiles`).
 */
import { findKeyFilesInSpecSource } from "./core/keyfiles-source.js";
import type { KeyFilesUsage } from "./core/keyfiles.js";

/** One spec still using `keyFiles`, relative to the directory searched. */
export interface DeprecatedKeyFilesFinding extends KeyFilesUsage {
  readonly path: string;
}

/**
 * The detector: of the given instruction specs, the ones still using
 * `keyFiles`, sorted by path. The file walk and the reads are the caller's
 * (the composition root), so this stays free of I/O.
 */
export function findDeprecatedKeyFiles(io: {
  /** Instruction specs (`**\/*.md.spec.ts`, the glob `compile` uses), relative paths. */
  readonly specPaths: readonly string[];
  readonly read: (path: string) => string;
}): readonly DeprecatedKeyFilesFinding[] {
  return [...io.specPaths].sort().flatMap((path) => {
    const usage = findKeyFilesInSpecSource(io.read(path));
    return usage === null ? [] : [{ path, ...usage }];
  });
}
