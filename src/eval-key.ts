/**
 * What may name an eval inside its file: the keys of the default export. A key
 * is typed on a command line (`file::key`), read in a report and is the name
 * of a lock file, so one that could not be all three on every disk is refused.
 *
 * No dot: a lock file's name keeps the part after the key's first dot for
 * itself.
 *
 * Pure.
 */

/** The longest key: with its extension it fits every file system's name limit. */
const MAX_KEY = 100;

const SAFE = /^\w[\w-]*$/;

const isSafe = (key: string): boolean =>
  key.length <= MAX_KEY && SAFE.test(key);

/** Why one key cannot name an eval, or undefined. */
export function keyRefusal(key: string): string | undefined {
  if (key === "default")
    return 'the key "default" names no eval: call it by what it measures';
  return isSafe(key)
    ? undefined
    : `the key ${JSON.stringify(key)} cannot name a lock file: use letters, digits, "_" and "-", not starting with "-", at most ${String(MAX_KEY)} characters`;
}

/** Two keys one disk would keep as one file, or undefined. */
function sameButForCase(
  keys: readonly string[],
): readonly [string, string] | undefined {
  const second = keys.find((k, i) =>
    keys.slice(0, i).some((o) => o.toLowerCase() === k.toLowerCase()),
  );
  const first = keys.find((k) => k.toLowerCase() === second?.toLowerCase());
  return first === undefined || second === undefined
    ? undefined
    : [first, second];
}

/** Why `keys` cannot name a file's evals together, or undefined. */
export function keysRefusal(keys: readonly string[]): string | undefined {
  const bad = keys.map(keyRefusal).find((w) => w !== undefined);
  if (bad !== undefined) return bad;
  const pair = sameButForCase(keys);
  return pair === undefined
    ? undefined
    : `the keys "${pair[0]}" and "${pair[1]}" differ only in case, and some disks keep them as one file: rename one`;
}
