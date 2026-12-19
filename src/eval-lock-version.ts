/**
 * Which on-disk lock versions exist and what each carries: read by
 * `readLock` in `./eval-lock.ts`, which refuses any other.
 */
import { servedRecordOf } from "./eval-lock-served.js";
import { trackedOf } from "./eval-lock-tracked.js";
import { lockSpecHashOf } from "./eval-spec-lock.js";
import type { TrackedInputs } from "./core/eval-tracked.js";
import type { ServedGroup } from "./core/served-tally.js";

/**
 * On-disk lock-format version, salted into nothing (the lock is keyed by name,
 * not by hash) but VALIDATED on read so an incompatible shape fails loud rather
 * than deserializing into a stale structure. Bump on a breaking shape change.
 *
 * Version 2 adds `tracked` (the code, reads and declared env an eval depends
 * on); version 3 adds `specHash` (the spec's values, `./eval-spec-lock.ts`),
 * with `tracked` optional; version 4 adds `served` (which model served the
 * runs, `./eval-lock-served.ts`). Every lock written now is version 4; all
 * four are read, an older one replaying with a note on what it cannot see. A
 * testbud that knows only an older version refuses a newer lock rather than
 * replay it unchecked.
 */
export const LOCK_VERSION = 1;

/** The version of a lock that carries `EvalLock.tracked`. */
export const TRACKED_LOCK_VERSION = 2;

/** The version of a lock that carries `EvalLock.specHash`. */
export const SPEC_LOCK_VERSION = 3;

/** The version of a lock that carries `EvalLock.served`: every lock written now. */
export const SERVED_LOCK_VERSION = 4;

/** The versions that carry `specHash`, with `tracked` optional. */
const SPEC_VERSIONS: readonly unknown[] = [
  SPEC_LOCK_VERSION,
  SERVED_LOCK_VERSION,
];

/** Whether a lock of `version` carries `tracked`: always on 2, when present on 3 and 4. */
function tracksIn(version: unknown, tracked: unknown): boolean {
  if (SPEC_VERSIONS.includes(version)) return tracked !== undefined;
  return version === TRACKED_LOCK_VERSION;
}

const READ_VERSIONS: readonly unknown[] = [
  LOCK_VERSION,
  TRACKED_LOCK_VERSION,
  ...SPEC_VERSIONS,
];

/** The four lock versions are read; any other throws with the fix. */
export function assertLockVersion(path: string, version: unknown): void {
  if (READ_VERSIONS.includes(version)) return;
  throw new Error(
    `eval lock: ${path} has unsupported version ${String(version)} ` +
      `(expected ${READ_VERSIONS.map(String).join(", ")}) — re-run \`testbud eval --update\``,
  );
}

/** A read lock's parsed versioned fields, each present only when the lock carries it. */
export interface VersionedFields {
  readonly tracked?: TrackedInputs;
  readonly served?: readonly ServedGroup[];
}

/**
 * A read lock's `tracked` and `served`, after every versioned field is
 * parsed: `specHash` is required on versions 3 and 4 and refused before,
 * `tracked` is required on version 2, optional on 3 and 4 and refused on 1,
 * `served` is required on version 4 and refused before. A field out of place
 * throws.
 */
export function versionedFields(
  path: string,
  lock: Readonly<Record<string, unknown>>,
): VersionedFields {
  lockSpecHashOf(path, SPEC_VERSIONS.includes(lock.version), lock.specHash);
  const tracks = tracksIn(lock.version, lock.tracked);
  const tracked = trackedOf(path, tracks, lock.tracked);
  const carries = lock.version === SERVED_LOCK_VERSION;
  const served = servedRecordOf(path, carries, lock.served);
  return {
    ...(tracked === undefined ? {} : { tracked }),
    ...(served === undefined ? {} : { served }),
  };
}
