/**
 * The lock tracking of each eval of one file (`./eval-tracked.io.ts` tracks a
 * lone one). A named eval, and a lone one with `targets`, is tracked by the part of the file it reaches
 * (`src/core/eval-reach.ts`) and by what the file read while it loaded or
 * while that eval ran, so its neighbours' code and reads are not its inputs.
 * Where that part cannot be decided, the whole file and every read so far are.
 */
import { readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { evalReach, type EvalReach } from "../core/eval-reach.js";
import {
  bothReads,
  copyReads,
  type ReadsSoFar,
} from "../core/eval-reads-so-far.js";
import type {
  LockTracking,
  RecordedRun,
  TrackedEval,
} from "../core/eval-tracked.js";
import { withoutHooks } from "../core/eval-hook-cut.js";
import { sha256short } from "../core/hash.js";
import { nodeResolver, projectRoot } from "./eval-code-files.io.js";
import { modulesOf } from "./eval-modules.io.js";
import {
  isOwnCode,
  lockTrackingFor,
  recorded,
  trackingAt,
  type ResolverFor,
} from "./eval-tracked.io.js";

/**
 * Called once the file is imported; what it answers is called as each eval
 * starts. All targets of one eval share that answer: they are planned before
 * the first runs, so what one read is not told apart from what another did.
 */
export function evalFileTracking(
  evalFile: string,
  resolverFor: ResolverFor = nodeResolver,
): (of: TrackedEval) => LockTracking {
  const run = recorded();
  const loaded = run && copyReads(run);
  return ({ key, onTargets }) => {
    if (key === undefined && !onTargets)
      return lockTrackingFor(evalFile, resolverFor);
    const { kind, tracking } = partTracking(evalFile, key, resolverFor);
    if (run !== undefined && loaded !== undefined)
      startReads(run, loaded, kind);
    return tracking;
  };
}

function partTracking(
  evalFile: string,
  key: string | undefined,
  resolverFor: ResolverFor,
): { readonly kind: EvalReach["kind"]; readonly tracking: LockTracking } {
  const entry = realpathSync(resolve(evalFile));
  const root = projectRoot(dirname(entry));
  const resolver = resolverFor(root);
  const url = pathToFileURL(entry).href;
  const modules = modulesOf(url, { resolver, isTestbud: isOwnCode });
  const file = { name: entry, text: readFileSync(entry, "utf8") };
  const reach = evalReach(file, key, modules);
  const part = partHash(reach, entry, key);
  const at = {
    entry,
    root,
    hashFile: (path: string): string =>
      path === entry ? part : sha256short(readFileSync(path)),
    own: (r: RecordedRun) => reachedOnly(r, reach, url),
    notes: reach.kind === "whole" ? [wholeNote(reach.why, key)] : [],
  };
  return { kind: reach.kind, tracking: trackingAt(at, () => resolver) };
}

/** The hash that stands for the eval file at `entry`: of what its eval reaches, and how. */
const partHash = (
  reach: EvalReach,
  entry: string,
  key: string | undefined,
): string => sha256short(`${reach.kind}\u0000${hashedText(reach, entry, key)}`);

/** The text of `reach` its lock hashes: a file hashed whole for its one eval leaves out the hooks, as one without targets does. */
const hashedText = (
  { kind, text }: EvalReach,
  entry: string,
  key: string | undefined,
): string =>
  kind === "whole" && key === undefined ? withoutHooks(entry, text) : text;

const wholeNote = (why: string, key: string | undefined): string =>
  `tracks the whole eval file, so an edit to ${key === undefined ? "one target asks for every target" : "another eval in it asks for this one"} again: ${why}`;

/** The run without the modules only the eval's neighbours name in the file at `url`. */
function reachedOnly(
  r: RecordedRun,
  reach: EvalReach,
  url: string,
): RecordedRun {
  if (reach.kind === "whole") return r;
  const isReached = (from: string, specifier: string): boolean =>
    from !== url || !reach.unreached.has(specifier);
  return {
    ...r,
    edges: r.edges.filter(([from, spec]) => isReached(from, spec)),
    unresolved: r.unresolved.filter(([from, spec]) => isReached(from, spec)),
  };
}

/** What each recording had seen before its reads were last put back. */
const SEEN = new WeakMap<RecordedRun, ReadsSoFar>();

/**
 * Start one eval of a file: from here `r` holds what the file read while it
 * loaded (`loaded`) and what this eval reads, or, for an eval tracked by its
 * whole file, also what every eval before it read.
 */
function startReads(
  r: RecordedRun,
  loaded: ReadsSoFar,
  kind: EvalReach["kind"],
): void {
  const seen = bothReads(SEEN.get(r) ?? loaded, r);
  SEEN.set(r, seen);
  r.startFrom(kind === "part" ? loaded : seen);
}
