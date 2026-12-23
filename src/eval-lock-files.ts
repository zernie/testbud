/**
 * Where the locks of an eval FILE live, and which of them no eval claims.
 *
 * A file with one eval keeps one lock, named by the file's slug
 * (`./eval-lock.ts`). A file with named evals keeps one per eval, in a folder
 * that repeats the eval file's path:
 *
 *   evals/skills.eval.ts::tdd → <locks>/evals/skills.eval.ts/tdd.lock.json
 *
 * An eval with `targets` keeps one per target instead, the target's name before
 * the extension:
 *
 *   evals/skills.eval.ts::tdd::claude → <locks>/evals/skills.eval.ts/tdd.claude.lock.json
 *   evals/tdd.eval.ts::claude         → <locks>/evals-tdd-eval-ts.claude.lock.json
 *
 * A key, a target's name (`./core/eval-key.ts`) and a slug hold no dot, so the
 * parts of a lock's file name read back in one way.
 *
 * Pure.
 */
import { basename, posix } from "node:path";
import * as R from "remeda";

import { LOCK_EXTENSION, slugFile, type StoredLock } from "./eval-lock.js";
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

/**
 * The lock of one target of the eval whose lock would be `of` without targets:
 * `file` where that eval's is not the slug of its name. Pure.
 */
export const targetLockId = (
  { name, file = slugFile(name) }: Pick<LockId, "name"> & Partial<LockId>,
  target: string,
): LockId => ({
  name: `${name}${KEY_MARK}${target}`,
  file: `${file.slice(0, -LOCK_EXTENSION.length)}.${target}${LOCK_EXTENSION}`,
});

/** What a lock's file name says of its eval: its key or slug, and its target when it is one's. */
interface NamedBy {
  readonly eval: string;
  readonly target: string | undefined;
}

function namedBy(file: string): NamedBy {
  const [first = "", second] = basename(file, LOCK_EXTENSION).split(".");
  return { eval: first, target: second };
}

const DELETE = "delete it, or restore the eval it was recorded for";

const orphan = (path: string, why: string): string =>
  `eval lock ${path} belongs to no eval: ${why}; ${DELETE}. ` +
  `A renamed eval is recorded again by \`testbud eval --update\`.`;

/** The names of an eval's targets; none for an eval without any. */
type TargetNames = readonly string[];

/** The evals an eval file holds now, as its locks see them: one with no key, or each key's targets. */
export type EvalsNow =
  | {
      readonly kind: "lone";
      /** What its lock is named by: its own `name`, or the file's. */
      readonly name: string;
      readonly targets: TargetNames;
    }
  | {
      readonly kind: "named";
      readonly evals: Readonly<Record<string, TargetNames>>;
    };

/** Why a lock of `target`, or of an eval without targets, belongs to no `targets` of `what` now, or undefined. */
function targetGone(
  target: string | undefined,
  targets: TargetNames,
  what: string,
): string | undefined {
  if (target === undefined)
    return targets.length === 0
      ? undefined
      : `${what} runs on targets now, one lock each`;
  return targets.includes(target)
    ? undefined
    : `${what} has no target "${target}"`;
}

/** Why a lock in the folder of `evalFile`'s named evals belongs to none now, or undefined. */
function nestedWhy(
  lock: StoredLock,
  evalFile: string,
  now: EvalsNow,
): string | undefined {
  if (now.kind === "lone") return `${evalFile} holds one eval, with no key`;
  const { eval: key, target } = namedBy(lock.file);
  const targets = R.entries(now.evals).find(([k]) => k === key)?.[1];
  return targets === undefined
    ? `${evalFile} has no eval "${key}"`
    : targetGone(target, targets, `${evalFile}${KEY_MARK}${key}`);
}

/** Why a lock beside the folders, named by an eval with no key, belongs to none now, or undefined. */
function loneWhy(
  lock: StoredLock,
  evalFile: string,
  now: EvalsNow,
): string | undefined {
  const owner = now.kind === "lone" ? now.name : evalFile;
  const { target } = namedBy(lock.file);
  const mine =
    lock.name ===
    (target === undefined ? owner : `${owner}${KEY_MARK}${target}`);
  if (!mine) return undefined;
  return now.kind === "named"
    ? `${evalFile} names its evals now, one lock each`
    : targetGone(target, now.targets, evalFile);
}

/** Why a lock of `evalFile`'s own belongs to no eval now, or undefined for any other lock. */
function unclaimedWhy(
  lock: StoredLock,
  evalFile: string,
  now: EvalsNow,
): string | undefined {
  return posix.dirname(lock.file) === folderOf(evalFile)
    ? nestedWhy(lock, evalFile, now)
    : loneWhy(lock, evalFile, now);
}

/**
 * One line per lock of `evalFile` that no eval in it claims: a key or a target
 * that is gone, the locks of named evals once the file holds one, the one lock
 * of a file that names its evals now, or that of an eval that has targets now.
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
