/**
 * The machine side of the eval lock's tracked inputs (`src/core/eval-tracked.ts`):
 * what the preloaded recorder saw, the bytes of each file, each resolution
 * made again at `--check` (`src/core/eval-imports.ts`), and the value of each
 * declared env variable. Built once per eval file by `src/eval-program.ts`.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { sha256short } from "../core/hash.js";
import { RECORDER_SLOT } from "../core/eval-recorder-slot.js";
import {
  importsOf,
  resolvedNow,
  unresolvedOf,
  type ResolvedNow,
  type Resolver,
} from "../core/eval-imports.js";
import { withoutHooks } from "../core/eval-hook-cut.js";
import {
  byText,
  closureOf,
  driftOf,
  enumeratesEnv,
  envText,
  packageAt,
  unlockedEnv,
  type Current,
  type CurrentInputs,
  type LockTracking,
  type RecordedRun,
  type TrackedInputs,
  type TrackingReadiness,
} from "../core/eval-tracked.js";
import {
  keyOfUrl,
  nodeResolver,
  projectRoot,
  specifierKey,
} from "./eval-code-files.io.js";
import { hashRead, trackedReads, type Reads } from "./eval-reads.io.js";

/** testbud's own built files: the walk over the eval's code stops at them. */
const SELF_DIST = pathToFileURL(resolve(import.meta.dirname, "..")).href + "/";

/** Whether `url` is a file of testbud itself. */
export const isOwnCode = (url: string): boolean => url.startsWith(SELF_DIST);

/** A run with nothing recorded: the recorder was not loaded. */
const EMPTY_RUN: RecordedRun = {
  hooks: false,
  edges: [],
  unresolved: [],
  reads: new Map(),
  env: new Map(),
  envEnumerated: new Set(),
  startFrom: () => undefined,
};

function isRecordedRun(v: unknown): v is RecordedRun {
  return typeof v === "object" && v !== null && "edges" in v && "reads" in v;
}

/** What the recorder has seen so far, or undefined where none was loaded. */
export function recorded(): RecordedRun | undefined {
  const slot: unknown = Reflect.get(globalThis, RECORDER_SLOT);
  return isRecordedRun(slot) ? slot : undefined;
}

/** How `--check` finds the resolutions again: Node's own resolver by default. */
export type ResolverFor = (root: string) => Resolver | undefined;

/** The lock tracking of one eval file. */
export function lockTrackingFor(
  evalFile: string,
  resolverFor: ResolverFor = nodeResolver,
): LockTracking {
  const entry = realpathSync(resolve(evalFile));
  const root = projectRoot(dirname(entry));
  const hashFile = (path: string): string =>
    path === entry
      ? sha256short(withoutHooks(entry, readFileSync(path, "utf8")))
      : sha256short(readFileSync(path));
  const at = { entry, root, hashFile, own: (r: RecordedRun) => r, notes: [] };
  return trackingAt(at, () => resolverFor(root));
}

/** The lock tracking of the eval at `at`. */
export const trackingAt = (
  at: Place,
  resolver: () => Resolver | undefined,
): LockTracking => ({
  readiness: () => readinessOf(recorded()),
  record: (declaredEnv) =>
    recordRun(recorded() ?? EMPTY_RUN, { ...at, declaredEnv }),
  drift: (tracked, declaredEnv) =>
    driftOf(
      tracked,
      currentInputs(tracked, { ...at, declaredEnv }, resolver()),
    ),
});

function readinessOf(run: RecordedRun | undefined): TrackingReadiness {
  if (run === undefined)
    return {
      kind: "refused",
      why:
        "this process did not start under `testbud eval`, which preloads the " +
        "recorder that names the code an eval runs, so this lock cannot track " +
        "it. Record the lock with `testbud eval --update`.",
    };
  // A Node inside the engines range but below 22.15 has no resolve hook: the
  // lock is still written, tracking nothing, and says how to make it track.
  return run.hooks
    ? { kind: "ready" }
    : {
        kind: "untracked",
        why:
          `recorded WITHOUT tracking the eval's code: recording the code an ` +
          `eval imports needs Node 22.15 or newer (module.registerHooks), and ` +
          `this is Node ${process.versions.node}, so an edit to the eval's code ` +
          `or a file it reads replays this result. Upgrade to Node 22.15+ and ` +
          `run \`testbud eval --update\` again to track it.`,
      };
}

/** One eval's place: its file, the root its lock's keys start from, and how it is tracked. */
export interface Place {
  readonly entry: string;
  readonly root: string;
  readonly hashFile: (path: string) => string;
  /** The part of a recorded run that is this eval's. */
  readonly own: (run: RecordedRun) => RecordedRun;
  /** What `--update` says about how the eval is tracked. */
  readonly notes: readonly string[];
}

interface At extends Place {
  readonly declaredEnv: readonly string[];
}

const ENUMERATED_NOTE =
  "the eval's code enumerates process.env (a spread, or a child process's env): " +
  "a change to a variable it passes on replays the old result; only lock.env is locked";

/** The modules `entry` loads, however far, stopping at testbud. */
const closureFrom = (r: RecordedRun, entry: string): readonly string[] =>
  closureOf(
    r.edges.map(([from, , to]) => [from, to] as const),
    pathToFileURL(entry).href,
    isOwnCode,
  );

function recordRun(
  all: RecordedRun,
  at: At,
): ReturnType<LockTracking["record"]> {
  const r = at.own(all);
  const closure = closureFrom(r, at.entry);
  const inClosure = new Set(closure);
  const reads = trackedReads(r, at.root, inClosure);
  const projectCode = new Set(
    closure.filter((u) => packageAt(fileURLToPath(u)) === undefined),
  );
  const envUnlocked = unlockedEnv(r.env, projectCode, at.declaredEnv);
  const envEnumerated = enumeratesEnv(r.envEnumerated, projectCode);
  const notes = [
    ...at.notes,
    ...reads.notes,
    ...envNotes(envUnlocked),
    ...(envEnumerated ? [ENUMERATED_NOTE] : []),
  ];
  const env = { envUnlocked, envEnumerated };
  return { tracked: trackedOf({ r, closure, reads, env }, at), notes };
}

interface Recorded {
  readonly r: RecordedRun;
  readonly closure: readonly string[];
  readonly reads: Reads;
  readonly env: Pick<TrackedInputs, "envUnlocked" | "envEnumerated">;
}

function trackedOf(
  { r, closure, reads, env }: Recorded,
  at: At,
): TrackedInputs {
  const keyOf = (u: string): string => keyOfUrl(u, at.root);
  return {
    code: sortedRecord(
      closure.map((u) => [keyOf(u), at.hashFile(fileURLToPath(u))] as const),
    ),
    ...resolutionsOf(r, new Set(closure), at.root),
    reads: sortedRecord(Object.entries(reads.tracked)),
    absent: reads.absent,
    env: envHashes(at.declaredEnv),
    ...env,
  };
}

/** The closure's resolutions and failed ones, each specifier kept from `root`. */
function resolutionsOf(
  r: RecordedRun,
  closure: ReadonlySet<string>,
  root: string,
): Pick<TrackedInputs, "imports" | "unresolved"> {
  const keyOf = (u: string): string => keyOfUrl(u, root);
  const spec = (s: string): string => specifierKey(s, root);
  const edges = r.edges.map(([f, s, t, k]) => [f, spec(s), t, k] as const);
  const failures = r.unresolved.map(([f, s, k]) => [f, spec(s), k] as const);
  return {
    imports: importsOf(edges, closure, keyOf),
    unresolved: unresolvedOf({ failures, edges }, closure, keyOf),
  };
}

function envNotes(names: readonly string[]): readonly string[] {
  return names.map(
    (n) =>
      `the eval's code reads ${n} outside lock.env: a change to it replays the old result (declare it in lock.env to lock it)`,
  );
}

function envHashes(names: readonly string[]): Readonly<Record<string, string>> {
  return sortedRecord(
    names.map((n) => [n, sha256short(envText(process.env[n]))] as const),
  );
}

/** A record with its keys in code-point order, so the lock diffs the same everywhere. */
function sortedRecord(
  entries: readonly (readonly [string, string])[],
): Readonly<Record<string, string>> {
  return Object.fromEntries([...entries].sort(([a], [b]) => byText(a, b)));
}

const NO_RESOLVER =
  "imports: this process cannot resolve the eval's imports again; check it " +
  "with `testbud eval --check`, which can";

function currentInputs(
  tracked: TrackedInputs,
  at: At,
  resolver: Resolver | undefined,
): CurrentInputs {
  const now = resolutionsNow(tracked, at, resolver);
  const hashOf = (path: string | undefined): Current =>
    path !== undefined && existsSync(path)
      ? { kind: "hash", hash: at.hashFile(path) }
      : { kind: "missing" };
  const fileOf = (url: string | undefined): string | undefined =>
    url?.startsWith("file:") === true ? fileURLToPath(url) : undefined;
  return {
    resolutions: now.moved,
    code: (key) => hashOf(fileOf(now.urls.get(key))),
    read: (key) => {
      const path = resolve(at.root, key);
      return existsSync(path)
        ? { kind: "hash", hash: hashRead(path) }
        : { kind: "missing" };
    },
    env: (name) => sha256short(envText(process.env[name])),
    declaredEnv: at.declaredEnv,
  };
}

function resolutionsNow(
  tracked: TrackedInputs,
  at: At,
  resolver: Resolver | undefined,
): ResolvedNow {
  if (resolver === undefined) return { urls: new Map(), moved: [NO_RESOLVER] };
  const url = pathToFileURL(at.entry).href;
  const entry = { key: keyOfUrl(url, at.root), url };
  return resolvedNow(tracked, entry, resolver);
}
