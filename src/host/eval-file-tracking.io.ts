/**
 * The lock tracking of each eval of one file (`./eval-tracked.io.ts` tracks a
 * lone one). A named eval is tracked by the part of the file it reaches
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
import type { LockTracking, RecordedRun } from "../core/eval-tracked.js";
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
 * starts, with its key, or with none for a lone eval.
 */
export function evalFileTracking(
  evalFile: string,
  resolverFor: ResolverFor = nodeResolver,
): (key?: string) => LockTracking {
  const run = recorded();
  const loaded = run && copyReads(run);
  return (key) => {
    if (key === undefined) return lockTrackingFor(evalFile, resolverFor);
    const { kind, tracking } = namedTracking(evalFile, key, resolverFor);
    if (run !== undefined && loaded !== undefined)
      startReads(run, loaded, kind);
    return tracking;
  };
}

function namedTracking(
  evalFile: string,
  key: string,
  resolverFor: ResolverFor,
): { readonly kind: EvalReach["kind"]; readonly tracking: LockTracking } {
  const entry = realpathSync(resolve(evalFile));
  const root = projectRoot(dirname(entry));
  const resolver = resolverFor(root);
  const url = pathToFileURL(entry).href;
  const reach = evalReach(
    { name: entry, text: readFileSync(entry, "utf8") },
    key,
    modulesOf(url, { resolver, isTestbud: isOwnCode }),
  );
  const part = sha256short(`${reach.kind}\u0000${reach.text}`);
  const at = {
    entry,
    root,
    hashFile: (path: string): string =>
      path === entry ? part : sha256short(readFileSync(path)),
    own: (r: RecordedRun) => reachedOnly(r, reach, url),
    notes: reach.kind === "whole" ? [wholeNote(reach.why)] : [],
  };
  return { kind: reach.kind, tracking: trackingAt(at, () => resolver) };
}

const wholeNote = (why: string): string =>
  `tracks the whole eval file, so an edit to another eval in it asks for this one again: ${why}`;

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
