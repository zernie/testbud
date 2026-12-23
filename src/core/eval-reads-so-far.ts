/**
 * What a recorded run has read so far. A file's evals run one after another in
 * one recording, so each starts from a copy of what the file read while it
 * loaded (`src/host/eval-file-tracking.io.ts`).
 */

/** Each thing read, with the `file:` URLs on the stack when it was. */
type ReadBy = ReadonlyMap<string, ReadonlySet<string>>;

/** The files and env variables a run read, up to one moment. */
export interface ReadsSoFar {
  readonly reads: ReadBy;
  readonly env: ReadBy;
  readonly envEnumerated: ReadonlySet<string>;
}

const joined = (a: ReadBy, b: ReadBy): ReadBy =>
  new Map(
    [...a.keys(), ...b.keys()].map((key) => [
      key,
      new Set([...(a.get(key) ?? []), ...(b.get(key) ?? [])]),
    ]),
  );

/** Every read of `a` and of `b`, in a copy that later reads leave alone. */
export const bothReads = (a: ReadsSoFar, b: ReadsSoFar): ReadsSoFar => ({
  reads: joined(a.reads, b.reads),
  env: joined(a.env, b.env),
  envEnumerated: new Set([...a.envEnumerated, ...b.envEnumerated]),
});

/** What `seen` holds now, in a copy that later reads leave alone. */
export const copyReads = (seen: ReadsSoFar): ReadsSoFar =>
  bothReads(seen, seen);
