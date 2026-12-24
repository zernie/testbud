/**
 * A run request's fields as a piece's KEY holds them, for a battery whose
 * options carry request fields (`abTest`'s arms): each directory is marked
 * with `experimental_keyDir`, so the eval lock reads it by content, as it
 * reads the same field of a request, and never as a machine path; a harness
 * value is its name and its options.
 *
 * Pure.
 */
import { harnessParts, isHarness } from "../harness-value.js";
import { experimental_keyDir } from "./piece.js";
import type { RunRequest } from "./run.js";

/** `x` with its `dir` marked, where it names one; literal files stay data. */
const dirAsKey = (x: unknown): unknown => {
  if (typeof x !== "object" || x === null || !("dir" in x)) return x;
  return typeof x.dir === "string"
    ? { ...x, dir: experimental_keyDir(x.dir) }
    : x;
};

function harnessAsKey(x: unknown): unknown {
  if (!isHarness(x)) return x;
  const { adapter, options } = harnessParts(x);
  return { name: adapter.name, options };
}

/** Each field of a request a key writes in another form. */
const AS_KEY = new Map<string, (x: unknown) => unknown>(
  Object.entries({
    extensions: (x) => (Array.isArray(x) ? x.map(dirAsKey) : x),
    project: dirAsKey,
    harness: harnessAsKey,
  } satisfies Partial<Record<keyof RunRequest, (x: unknown) => unknown>>),
);

/**
 * Request fields as a piece's key holds them: each directory they name (an
 * extension's, a project's) marked with {@link experimental_keyDir}, so the
 * lock hashes it by content as it hashes the same field of a request, a
 * harness value by its name and options, and every other field as it is.
 */
export const requestAsKey = (r: object): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries(r).map(([k, v]: readonly [string, unknown]) => [
      k,
      (AS_KEY.get(k) ?? ((x: unknown) => x))(v),
    ]),
  );
