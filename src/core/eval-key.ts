/**
 * What may name an eval inside its file (the keys of the default export) and a
 * target inside its eval (the keys of `targets`). A name is typed on a command
 * line (`file::key::target`), read in a report and part of a lock file's name,
 * so one that could not be all three on every disk is refused.
 *
 * No dot: a lock file's name parts the key from the target with one.
 *
 * Pure.
 */

/** The longest key: with its extension it fits every file system's name limit. */
const MAX_KEY = 100;

const SAFE = /^\w[\w-]*$/;

const isSafe = (key: string): boolean =>
  key.length <= MAX_KEY && SAFE.test(key);

/** What a name names, in the words of its refusal. */
interface Named {
  readonly noun: string;
  /** Why `default` is no such name, and what to write instead. */
  readonly notDefault: string;
}

const NAMED = {
  key: {
    noun: "key",
    notDefault: "names no eval: call it by what it measures",
  },
  target: {
    noun: "target name",
    notDefault: "names no target: call it by the agent it runs on",
  },
} as const satisfies Readonly<Record<string, Named>>;

/** Which names a refusal is about: an eval's keys, or its targets' names. */
export type NameKind = keyof typeof NAMED;

/** Why one name cannot name an eval or a target, or undefined. */
export function keyRefusal(
  key: string,
  kind: NameKind = "key",
): string | undefined {
  const { noun, notDefault } = NAMED[kind];
  if (key === "default") return `the ${noun} "default" ${notDefault}`;
  return isSafe(key)
    ? undefined
    : `the ${noun} ${JSON.stringify(key)} cannot name a lock file: use letters, digits, "_" and "-", not starting with "-", at most ${String(MAX_KEY)} characters`;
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

/** Why `keys` cannot name a file's evals, or an eval's targets, together, or undefined. */
export function keysRefusal(
  keys: readonly string[],
  kind: NameKind = "key",
): string | undefined {
  const bad = keys.map((k) => keyRefusal(k, kind)).find((w) => w !== undefined);
  if (bad !== undefined) return bad;
  const pair = sameButForCase(keys);
  return pair === undefined
    ? undefined
    : `the ${NAMED[kind].noun}s "${pair[0]}" and "${pair[1]}" differ only in case, and some disks keep them as one file: rename one`;
}
