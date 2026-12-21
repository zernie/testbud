/**
 * A run request's fields as a piece's KEY holds them, for a battery whose
 * options carry request fields (`abTest`'s arms): each directory is marked
 * with `experimental_keyDir`, so the eval lock reads it by content, as it
 * reads the same field of a request, and never as a machine path.
 *
 * Pure.
 */
import { experimental_keyDir } from "./piece.js";
import type { RunRequest } from "./run.js";

/** A directory field's value as a key holds it: a path is a marked directory. */
const dirAsKey = (x: unknown): unknown =>
  typeof x === "string" ? experimental_keyDir(x) : x;

/** Each directory field of a request, and how a key writes it. */
const KEY_DIRS = new Map<string, (x: unknown) => unknown>(
  Object.entries({
    plugin: (x) => (Array.isArray(x) ? x.map(dirAsKey) : dirAsKey(x)),
    skillsDir: dirAsKey,
    // A project dir; literal files stay data.
    project: dirAsKey,
  } satisfies Partial<Record<keyof RunRequest, (x: unknown) => unknown>>),
);

/**
 * Request fields as a piece's key holds them: each directory they name (a
 * plugin, the skills dir, a project dir) marked with
 * {@link experimental_keyDir}, so the lock hashes it by content as it hashes
 * the same field of a request; every other field as it is.
 */
export const requestAsKey = (r: object): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries(r).map(([k, v]: readonly [string, unknown]) => [
      k,
      (KEY_DIRS.get(k) ?? ((x: unknown) => x))(v),
    ]),
  );
