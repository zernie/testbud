/**
 * The on-disk version of an eval lock, and the fields a lock must hold to be
 * read: `readLock` and `findLock` in `./eval-lock.ts` go through here.
 */
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { servedRecordOf } from "./eval-lock-served.js";
import { trackedOf } from "./eval-lock-tracked.js";
import { lockSpecHashOf } from "./eval-spec-lock.js";
import type { TrackedInputs } from "./core/eval-tracked.js";
import type { ServedGroup } from "./core/served-tally.js";

/**
 * The one lock version this testbud writes and reads. Bump it when a lock
 * recorded before would be misread, or could not say what a `--check` now
 * relies on: every earlier lock then needs `testbud eval --update`. A field
 * that is only added, and may be absent, is not a bump.
 */
export const LOCK_VERSION = 5;

/** A lock's version against this testbud's: the same, or an earlier one. */
export type LockAge =
  | { readonly kind: "current" }
  | { readonly kind: "outdated"; readonly version: number };

const VersionSchema = Schema.Int.check(Schema.isGreaterThan(0));

/** The version `raw` names, or the error that says how to recover. */
export function lockAge(path: string, raw: unknown): LockAge {
  const version = Result.getOrThrowWith(
    Schema.decodeUnknownResult(VersionSchema)(raw),
    () =>
      new Error(
        `eval lock: ${path} names no lock version — delete it and re-run \`testbud eval --update\``,
      ),
  );
  if (version > LOCK_VERSION)
    throw new Error(
      `eval lock: ${path} was recorded by a newer testbud (lock version ${String(version)}, this one reads ${String(LOCK_VERSION)}) — upgrade testbud`,
    );
  return version === LOCK_VERSION
    ? { kind: "current" }
    : { kind: "outdated", version };
}

/** What `--check` says of a lock an earlier testbud recorded. */
export const outdatedText = (what: string, version: number): string =>
  `eval lock ${what} was recorded by an older testbud (lock version ${String(version)}, ` +
  `this one reads ${String(LOCK_VERSION)}), so its results cannot be checked. Run ` +
  `\`testbud eval --update\` locally and commit the updated lock.`;

/** A current lock's fields that are parsed on read. */
export interface ParsedFields {
  readonly specHash: string;
  readonly served: readonly ServedGroup[];
  /** Absent on a lock recorded outside `testbud eval`. */
  readonly tracked?: TrackedInputs;
}

/** A current lock's parsed fields; a missing or malformed one throws with the fix. */
export function parsedFields(
  path: string,
  lock: Readonly<Record<string, unknown>>,
): ParsedFields {
  const tracked = trackedOf(path, lock.tracked);
  return {
    specHash: lockSpecHashOf(path, lock.specHash),
    served: servedRecordOf(path, lock.served),
    ...(tracked === undefined ? {} : { tracked }),
  };
}
