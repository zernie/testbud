/**
 * A run request's `experimental_workspace`, the pure half: which commit a
 * workspace copies (or why it cannot be read, each with its cure), the
 * content the lock hashes, and what a scorer reads of the agent's changes.
 *
 * The machine side is a port (`KitWorkspaceHost`): the git half of the older
 * eval shape's `WorkspaceHost` (`../workspace.ts`), plus the reads a run
 * request needs and the older shape did not. The disk one is
 * `src/host/kit-workspace.io.ts`; the run port's use of it is
 * `src/eval-kit-workspace.ts`.
 */
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { seal } from "../future.js";
import { sha256short } from "../hash.js";
import type { Facts } from "../harness-driver.js";
import type {
  RepoTemplate,
  TouchedRow,
  TouchedSet,
  TrialBase,
  WorkspaceHost,
} from "../workspace.js";
import { agentText } from "./run.js";
import {
  RunWorkspaceSchema,
  type RunChange,
  type RunWorkspace,
} from "./run-workspace.js";

/** The machine side of a run request's workspace. */
export interface KitWorkspaceHost extends Pick<
  WorkspaceHost,
  | "workTreeTop"
  | "resolveCommit"
  | "showFile"
  | "tmpRoot"
  | "buildTemplate"
  | "cloneTemplate"
  | "touchedPaths"
  | "findInstalls"
  | "linksOutside"
  | "copyInstalls"
  | "treeBytes"
  | "freeBytes"
  | "removeDir"
> {
  /** Whether the repository at `top` holds only part of its history. */
  readonly isShallow: (top: string) => boolean;
  /**
   * The work tree's uncommitted changes and untracked files (not ignored
   * ones), none under a `skip` dir (absolute paths).
   */
  readonly dirtyPaths: (top: string, skip: Skip) => readonly string[];
  /**
   * The tree id commit `sha` would have with each `skip` dir (absolute paths)
   * left out: its own tree id when it holds none of them.
   */
  readonly commitTree: (top: string, sha: string, skip: Skip) => string;
  /**
   * A base record in the empty dir `at.gitDir`: the template's tree with
   * `at.files` (paths relative to the run's dir) written over it. Made when a
   * scorer first asks for the changes, never before.
   */
  readonly seedTrialBase: (
    template: RepoTemplate,
    at: {
      readonly gitDir: string;
      readonly files: Readonly<Record<string, string>>;
    },
  ) => TrialBase;
}

/**
 * Dirs in a workspace's repository that are never its content (absolute
 * paths): the eval's own lock dir, which `--update` writes into the repository
 * the workspace reads, so neither writing nor committing a lock moves it.
 */
export type Skip = readonly string[];

/** Why a workspace's commit cannot be read. */
export type SourceRefusal =
  | { readonly kind: "not-a-work-tree"; readonly dir: string }
  | {
      readonly kind: "ref-not-found";
      readonly ref: string;
      readonly top: string;
      readonly shallow: boolean;
    }
  | {
      readonly kind: "uncommitted";
      readonly top: string;
      readonly paths: readonly string[];
    };

/** The commit a workspace copies: its repository's top, its SHA and its tree. */
export interface WorkspaceSource {
  readonly top: string;
  readonly sha: string;
  readonly tree: string;
}

type SourceHost = Pick<
  KitWorkspaceHost,
  "workTreeTop" | "resolveCommit" | "isShallow" | "dirtyPaths" | "commitTree"
>;

/**
 * The commit `ref` names, or why it is not in this clone; with no ref, the
 * checked-out commit, refused when the work tree holds what it lacks.
 */
function commitOf(
  host: SourceHost,
  top: string,
  at: { readonly ref: string | undefined; readonly skip: Skip },
): Readonly<Result.Result<string, SourceRefusal>> {
  const { ref } = at;
  const sha = host.resolveCommit(top, ref ?? "HEAD");
  if (sha === undefined) {
    const shallow = host.isShallow(top);
    return Result.fail({
      kind: "ref-not-found",
      ref: ref ?? "HEAD",
      top,
      shallow,
    });
  }
  const paths = ref === undefined ? host.dirtyPaths(top, at.skip) : [];
  return paths.length > 0
    ? Result.fail({ kind: "uncommitted", top, paths })
    : Result.succeed(sha);
}

/**
 * The commit `ws` copies, or why it cannot be read: a dir in no work tree, a
 * ref this clone does not hold, or (with no ref) a work tree whose
 * uncommitted changes the copy would silently leave out. Nothing under a
 * `skip` dir counts, as a change or as content.
 */
export function workspaceSource(
  host: SourceHost,
  ws: Pick<RunWorkspace, "dir" | "ref">,
  skip: Skip,
): Readonly<Result.Result<WorkspaceSource, SourceRefusal>> {
  const top = host.workTreeTop(ws.dir);
  if (top === undefined)
    return Result.fail({ kind: "not-a-work-tree", dir: ws.dir });
  return Result.map(commitOf(host, top, { ref: ws.ref, skip }), (sha) => ({
    top,
    sha,
    tree: host.commitTree(top, sha, skip),
  }));
}

const shown = (paths: readonly string[]): string =>
  paths.length > 5
    ? `${paths.slice(0, 5).join(", ")} and ${String(paths.length - 5)} more`
    : paths.join(", ");

/** The cure for a ref this clone does not hold. */
const fetchCure = (r: { readonly ref: string; readonly shallow: boolean }) =>
  r.shallow
    ? "this clone is shallow (a CI checkout fetches one commit by default): fetch the history (actions/checkout `fetch-depth: 0`, or `git fetch --unshallow`), or drop ref to copy the checked-out commit"
    : `fetch it (\`git fetch origin ${r.ref}\`) or fix the name`;

/** One line per refusal, naming what to change. */
export function describeSourceRefusal(r: SourceRefusal): string {
  switch (r.kind) {
    case "not-a-work-tree":
      return `experimental_workspace.dir ${r.dir} is not in a git work tree: a workspace copies a commit; use project: "<dir>" for a folder git does not track`;
    case "ref-not-found":
      return `experimental_workspace.ref ${r.ref} is not a commit in ${r.top}: ${fetchCure(r)}`;
    case "uncommitted":
      return `experimental_workspace.dir ${r.top} has uncommitted changes (${shown(r.paths)}), and with no ref the run copies the last commit without them: commit them, or name a ref`;
  }
}

/** A workspace that cannot be read, thrown: `refusal` says why, the message how to fix it. */
export class WorkspaceSourceError extends Error {
  override readonly name = "WorkspaceSourceError";
  constructor(readonly refusal: SourceRefusal) {
    super(describeSourceRefusal(refusal));
  }
}

/** `ws`'s source, or a thrown {@link WorkspaceSourceError}. */
export function sourceOrThrow(
  host: SourceHost,
  ws: Pick<RunWorkspace, "dir" | "ref">,
  skip: Skip,
): WorkspaceSource {
  return Result.getOrThrowWith(
    workspaceSource(host, ws, skip),
    (r) => new WorkspaceSourceError(r),
  );
}

/**
 * What a lock hashes of `ws`: the content it copies (the commit's tree, the
 * patch, the deps kind), never the name of its ref or the path of its dir.
 */
export const workspaceDigest = (
  source: Pick<WorkspaceSource, "tree">,
  ws: Pick<RunWorkspace, "patch" | "deps">,
): string =>
  sha256short(JSON.stringify([source.tree, ws.patch ?? "", ws.deps ?? "none"]));

/**
 * The lock's hash of a request's `experimental_workspace`, read off `host`
 * with the lock's own dir in `skip`; throws why its commit cannot be read (a
 * shallow clone without it, uncommitted changes with no ref), with the fix.
 */
export function workspaceHashOn(
  host: SourceHost,
  raw: unknown,
  skip: Skip,
): string {
  const ws = Schema.decodeUnknownSync(RunWorkspaceSchema)(raw);
  return workspaceDigest(sourceOrThrow(host, ws, skip), ws);
}

const KIND: Readonly<Record<TouchedRow["status"], RunChange["kind"]>> = {
  A: "added",
  M: "modified",
  D: "deleted",
  T: "modified",
};

/** Whether `path` is `root` or under it. */
const under = (path: string, roots: readonly string[]): boolean =>
  roots.some((r) => path === r || path.startsWith(`${r}/`));

/**
 * What a scorer reads of a touched set: each changed path the agent made,
 * the ones `.gitignore` hides included and marked, none under `hidden` (what
 * the harness and the installs put there), or no list when git could not
 * stage it whole.
 */
export function changesOf(
  set: TouchedSet,
  at: { readonly hidden: readonly string[]; readonly harness: string },
): Facts<RunChange> {
  if (set.unstaged.kind !== "none")
    return {
      observable: false,
      harness: at.harness,
      why: `git could not list every change the agent made (${set.unstaged.kind === "paths" ? shown(set.unstaged.paths) : set.unstaged.detail}): a nested repository left without a commit`,
    };
  const change = (path: string, kind: RunChange["kind"], ignored: boolean) =>
    seal<RunChange>({ path: agentText(path), kind, ignored });
  const items = [
    ...set.rows.map((row) => change(row.path, KIND[row.status], false)),
    ...set.ignoredNew.map((path) => change(path, "added", true)),
  ].filter((c) => !under(c.path, at.hidden));
  return { observable: true, items };
}
