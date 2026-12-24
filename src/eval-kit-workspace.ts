/**
 * The live run port's half of `RunRequest.experimental_workspace`: the copy a
 * run starts in, and what the agent changed there, read only when a scorer
 * asks (`run.experimental_changes()`).
 *
 * Each run gets a sealed template of the commit (its stored bytes, the patch
 * applied: `./eval-workspace.ts`), cloned
 * into the run's directory with the installs copied beside it, and the
 * template is removed when the run's scorer is done. Which commit, and the
 * refusals that read the source repository, are decided once per port: a ref
 * resolves to one SHA for every run of an eval.
 *
 * The plan has already refused a harness whose agent does not start in the
 * run's directory (`workspaceRefusal`); a request that reaches here on one
 * anyway is refused again rather than run in another tree.
 */
import { join } from "node:path";

import type { Facts } from "./core/harness-driver.js";
import type { RunDefaults } from "./core/live-driver.js";
import {
  awaitOnly,
  type Run,
  type RunChange,
  type RunRequest,
  type RunWorkspace,
} from "./core/eval-kit/run.js";
import { once } from "./core/once.js";
import {
  changesOf,
  sourceOrThrow,
  type KitWorkspaceHost,
  type Skip,
} from "./core/eval-kit/workspace.js";
import { WorkspaceRefusalError, type RepoTemplate } from "./core/workspace.js";
import {
  refuseForeignTop,
  refuseLowDisk,
  refuseOutsideLinks,
} from "./eval-workspace.js";
import { KIT_CALLER } from "./eval-kit-tree.js";
import { kitLockDir } from "./eval-kit-lock.js";
import type { EvalProcess } from "./eval-process.js";

/** The commit a workspace copies, and the installs copied beside it: read once per port. */
interface Source {
  readonly top: string;
  readonly sha: string;
  readonly installs: readonly string[];
}

/** Where a port's workspaces come from: its harness, what it declares, its machine. */
export interface WorkspaceAt {
  readonly harness: string;
  /** Dirs the source never counts: the eval's own lock dir. */
  readonly skip: Skip;
  readonly defaults: Pick<RunDefaults, "experimental_workspace">;
  readonly host: KitWorkspaceHost | undefined;
  /** The sources this port has read, by workspace. */
  readonly sources: Map<string, Source>;
}

/** A cache: a `Map`, or a `WeakMap` keyed by an object. */
interface Cache<K, V> {
  get(key: K): V | undefined;
  set(key: K, value: V): unknown;
}

/** `cache`'s value at `key`, made and kept on its first read. */
export function kept<K, V>(cache: Cache<K, V>, key: K, make: () => V): V {
  const known = cache.get(key);
  if (known !== undefined) return known;
  const made = make();
  cache.set(key, made);
  return made;
}

/** Each port's sources, by the port's options object. */
const SOURCES = new WeakMap<object, Map<string, Source>>();

/** The port a run's workspace is laid by: its harness, what it declares, its machine. */
export interface WorkspacePort {
  readonly harness: string;
  /** The process the runs start from: its cwd places the eval's lock. */
  readonly proc: Pick<EvalProcess, "cwd">;
  readonly defaults: WorkspaceAt["defaults"];
  readonly machine: {
    readonly workspace: KitWorkspaceHost | undefined;
    readonly makeDir: (dir: string) => void;
  };
}

/** Where `port`'s workspaces come from. */
export const workspaceAtOn = (port: WorkspacePort): WorkspaceAt => ({
  harness: port.harness,
  skip: [kitLockDir(port.proc)],
  defaults: port.defaults,
  host: port.machine.workspace,
  sources: kept(SOURCES, port, () => new Map<string, Source>()),
});

/** A run's workspace before its tree is laid: the template its copy clones. */
export interface PreparedWorkspace {
  readonly host: KitWorkspaceHost;
  readonly template: RepoTemplate;
  readonly source: Source;
  /** What `experimental_changes` does not list: the harness's own paths and the installs. */
  readonly hidden: readonly string[];
}

/** The paths the harness writes in the run's dir, or a throw why it cannot run a workspace. */
function laidPathsOrThrow(at: WorkspaceAt): readonly string[] {
  const how = at.defaults.experimental_workspace;
  const lead = `${KIT_CALLER}: experimental_workspace: the ${at.harness} harness cannot start its agent in a workspace copy here`;
  if (how === undefined)
    throw new Error(`${lead}: its adapter declares no way to`);
  switch (how.kind) {
    case "refused":
      throw new Error(`${lead}: ${how.why}`);
    case "in-cwd":
      return how.laidPaths;
  }
}

/** `run()`, a workspace refusal it throws named for the kit's author. */
function asKit<T>(run: () => T): T {
  try {
    return run();
  } catch (e) {
    if (e instanceof WorkspaceRefusalError)
      throw new WorkspaceRefusalError(e.refusal, KIT_CALLER);
    throw e;
  }
}

/** The source of `ws`, read on its first run and kept for the port's later ones. */
function sourceOf(
  host: KitWorkspaceHost,
  ws: RunWorkspace,
  at: WorkspaceAt,
): Source {
  const key = JSON.stringify([ws.dir, ws.ref ?? null, ws.deps ?? "none"]);
  return kept(at.sources, key, () => {
    const { top, sha } = sourceOrThrow(host, ws, at.skip);
    asKit(() => {
      refuseForeignTop(host, top, { sha, driven: at.harness });
    });
    const installs =
      ws.deps === "node-modules" ? host.findInstalls(top, sha) : [];
    return { top, sha, installs };
  });
}

/** The template of `ws`, refused when a link leaves it or the disk cannot hold a copy. */
function templateOf(
  host: KitWorkspaceHost,
  ws: RunWorkspace,
  source: Source,
): RepoTemplate {
  const { top, sha, installs } = source;
  const patch = ws.patch === undefined ? {} : { patch: ws.patch };
  const template = asKit(() =>
    host.buildTemplate({ dir: top, ref: sha, ...patch }),
  );
  try {
    asKit(() => {
      refuseLowDisk({ host, concurrency: 1 }, template, { top, installs });
      refuseOutsideLinks(host, template, { top, installs });
    });
    return template;
  } catch (e) {
    host.removeDir(template.root);
    throw e;
  }
}

/**
 * `request`'s workspace, ready to clone, or undefined when it names none.
 * Refuses rather than run the agent in another tree.
 */
function preparedWorkspace(
  request: Pick<RunRequest, "experimental_workspace">,
  at: WorkspaceAt,
): PreparedWorkspace | undefined {
  const ws = request.experimental_workspace;
  if (ws === undefined) return undefined;
  const laid = laidPathsOrThrow(at);
  const host = at.host;
  if (host === undefined)
    throw new Error(
      `${KIT_CALLER}: experimental_workspace: this runner has no way to copy a repository: run it with testbud eval`,
    );
  const source = sourceOf(host, ws, at);
  const template = templateOf(host, ws, source);
  return { host, template, source, hidden: [...laid, ...source.installs] };
}

/** Clone the workspace into the empty dir `cwd`, its installs beside it. */
function seedWorkspace(p: PreparedWorkspace, cwd: string): void {
  p.host.cloneTemplate(p.template, cwd);
  p.host.copyInstalls(p.source.top, p.source.installs, cwd);
}

/**
 * `request`'s workspace copied into the dir `cwd`, by the steps a run's own is
 * copied by and with its refusals; nothing when it names none.
 */
export function copyWorkspace(
  port: WorkspacePort,
  request: Pick<RunRequest, "experimental_workspace">,
  cwd: string,
): void {
  const p = preparedWorkspace(request, workspaceAtOn(port));
  if (p === undefined) return;
  try {
    port.machine.makeDir(cwd);
    seedWorkspace(p, cwd);
  } finally {
    p.host.removeDir(p.template.root);
  }
}

const CHANGES = "run.experimental_changes";

/** Where a run's changes are read: its dir, the base's git dir, the files written over the copy. */
interface ChangesAt {
  readonly harness: string;
  readonly cwd: string;
  /** An empty dir beside the run's, never in it: the base record goes there. */
  readonly gitDir: string;
  readonly project: RunRequest["project"];
}

/** The changes of a laid run, read now: what git lists, or why it could not. */
function readChanges(p: PreparedWorkspace, at: ChangesAt): Facts<RunChange> {
  const files = at.project?.files ?? {};
  try {
    const base = p.host.seedTrialBase(p.template, { gitDir: at.gitDir, files });
    const set = p.host.touchedPaths(base, at.cwd);
    return changesOf(set, { hidden: p.hidden, harness: at.harness });
  } catch (e) {
    const said = e instanceof Error ? e.message : String(e);
    return {
      observable: false,
      harness: at.harness,
      why: `git could not read what the agent changed: ${said}`,
    };
  }
}

/**
 * `run.experimental_changes`: read when first called, then kept, so a
 * scorer that never calls it costs no git work and one that calls it twice
 * pays once.
 */
function changesReader(
  p: PreparedWorkspace | undefined,
  at: ChangesAt,
): () => Promise<Facts<RunChange>> {
  if (p === undefined) {
    const none: Facts<RunChange> = {
      observable: false,
      harness: at.harness,
      why: "the request names no experimental_workspace, so there is no copy to compare",
    };
    return () => awaitOnly(Promise.resolve(none), CHANGES);
  }
  const read = once(() => Promise.resolve().then(() => readChanges(p, at)));
  // A fresh promise per call: `awaitOnly` guards the promise it is handed.
  return () =>
    awaitOnly(
      read().then((facts) => facts),
      CHANGES,
    );
}

/** The base record's git dir of a run whose tree is `base`. */
const baseGitDir = (base: string): string => join(base, "workspace-base");

/**
 * Make the run's dir `cwd` (its tree is `base`), the workspace copy in it
 * when the request names one; returns the run's `experimental_changes`.
 */
export type LayWorkspace = (
  cwd: string,
  base: string,
) => Run["experimental_changes"];

/** The {@link LayWorkspace} of `request`, whose workspace is `p`. */
const layOf =
  (
    port: WorkspacePort,
    p: PreparedWorkspace | undefined,
    project: RunRequest["project"],
  ): LayWorkspace =>
  (cwd, base) => {
    port.machine.makeDir(cwd);
    if (p !== undefined) seedWorkspace(p, cwd);
    const gitDir = baseGitDir(base);
    return changesReader(p, { harness: port.harness, cwd, gitDir, project });
  };

/**
 * `use` with `request`'s workspace ready to lay, its template gone when it
 * returns. Refuses (throws) before `use` when the workspace cannot be copied.
 */
export async function withRunWorkspace<T>(
  port: WorkspacePort,
  request: RunRequest,
  use: (lay: LayWorkspace) => Promise<T>,
): Promise<T> {
  const p = preparedWorkspace(request, workspaceAtOn(port));
  try {
    return await use(layOf(port, p, request.project));
  } finally {
    if (p !== undefined) p.host.removeDir(p.template.root);
  }
}
