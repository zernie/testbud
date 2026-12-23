/**
 * Where the locks of an eval FILE live, and which of them no eval claims.
 *
 * A file with one eval keeps one lock, named by the file's slug
 * (`./eval-lock.ts`). A file with named evals keeps one per eval, in a folder
 * that repeats the eval file's path:
 *
 *   evals/skills.eval.ts::tdd → <locks>/evals/skills.eval.ts/tdd.lock.json
 *
 * A key holds no dot (`./eval-key.ts`), so what follows a key's first dot in a
 * lock's file name is never part of the key.
 *
 * Pure.
 */
import { basename, posix } from "node:path";

import { LOCK_EXTENSION, type StoredLock } from "./eval-lock.js";
import { isEvalScript } from "./source-kinds.js";

/** What joins an eval file to the key of one of its evals: on the command line, in a lock and in a report. */
export const KEY_MARK = "::";

/** Which lock an eval keeps: the name stored in it, and its file under the lock directory. */
export interface LockId {
  readonly name: string;
  readonly file: string;
}

/** The folder that holds the locks of `evalFile`'s named evals. A file above the working folder stays inside it. */
const folderOf = (evalFile: string): string =>
  evalFile
    .split(posix.sep)
    .map((part) => (part === ".." ? "_parent" : part))
    .join(posix.sep);

/** The lock of `evalFile`'s eval named `key`. `evalFile` is the file's own lock name (`evalLockName`). Pure. */
export const namedLockId = (evalFile: string, key: string): LockId => ({
  name: `${evalFile}${KEY_MARK}${key}`,
  file: `${folderOf(evalFile)}/${key}${LOCK_EXTENSION}`,
});

/** The key in a named eval's lock file name: everything before its first dot. */
const keyIn = (file: string): string => basename(file).split(".")[0] ?? "";

const DELETE = "delete it, or restore the eval it was recorded for";

const orphan = (path: string, why: string): string =>
  `eval lock ${path} belongs to no eval: ${why}; ${DELETE}. ` +
  `A renamed eval is recorded again by \`testbud eval --update\`.`;

/** The evals an eval file holds now, as its locks see them: one with no key, or the keys. */
export type EvalsNow =
  | { readonly kind: "lone" }
  | { readonly kind: "named"; readonly keys: readonly string[] };

/** Why a lock in the folder of `evalFile`'s named evals belongs to none now, or undefined. */
function nestedWhy(
  lock: StoredLock,
  evalFile: string,
  now: EvalsNow,
): string | undefined {
  if (now.kind === "lone") return `${evalFile} holds one eval, with no key`;
  const key = keyIn(lock.file);
  return now.keys.includes(key)
    ? undefined
    : `${evalFile} has no eval "${key}"`;
}

/** Why a lock of `evalFile`'s own belongs to no eval now, or undefined for any other lock. */
function unclaimedWhy(
  lock: StoredLock,
  evalFile: string,
  now: EvalsNow,
): string | undefined {
  if (posix.dirname(lock.file) === folderOf(evalFile))
    return nestedWhy(lock, evalFile, now);
  return now.kind === "named" && lock.name === evalFile
    ? `${evalFile} names its evals now, one lock each`
    : undefined;
}

/**
 * One line per lock of `evalFile` that no eval in it claims: a key that is
 * gone, the locks of named evals once the file holds one, or the one lock of a
 * file that names its evals now.
 */
export const orphansOfFile = (
  locks: readonly StoredLock[],
  evalFile: string,
  now: EvalsNow,
): readonly string[] =>
  locks.flatMap((lock) => {
    const why = unclaimedWhy(lock, evalFile, now);
    return why === undefined ? [] : [orphan(lock.path, why)];
  });

/** The eval file a lock's name points at, or undefined for an eval that named itself. */
function evalFileIn(name: string): string | undefined {
  const file = name.split(KEY_MARK)[0] ?? name;
  return isEvalScript(basename(file)) ? file : undefined;
}

/** One line per lock whose eval file is not there, as `exists` answers. */
export const orphansOfGoneFiles = (
  locks: readonly StoredLock[],
  exists: (evalFile: string) => boolean,
): readonly string[] =>
  locks.flatMap(({ path, name }) => {
    const file = evalFileIn(name);
    return file === undefined || exists(file)
      ? []
      : [orphan(path, `there is no ${file}`)];
  });
