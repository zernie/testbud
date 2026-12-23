/**
 * A run request's `experimental_workspace` and what a run reports of it, as
 * types and as the schema a request is decoded with: the data half, apart
 * from `./run.ts` so a request's file holds its own fields. The pure reads
 * over a repository are `./workspace.ts`.
 */
import * as Schema from "effect/Schema";

import type { AgentText } from "./run.js";

const notBlank = (field: string) =>
  Schema.String.check(
    Schema.makeFilter((t) =>
      t.trim().length > 0 ? undefined : `${field} is blank`,
    ),
  );

/** A git work tree the run starts in a copy of: `RunWorkspace`, as data. */
export const RunWorkspaceSchema = Schema.Struct({
  dir: notBlank("experimental_workspace.dir"),
  ref: Schema.optional(notBlank("experimental_workspace.ref")),
  patch: Schema.optional(Schema.String),
  deps: Schema.optional(Schema.Literals(["node-modules", "none"])),
});

/** Why a workspace cannot stand beside the request's `project`, or undefined. */
export const workspaceClash = (r: {
  readonly project?: unknown;
  readonly experimental_workspace?: unknown;
}): string | undefined =>
  r.experimental_workspace !== undefined &&
  typeof r.project === "object" &&
  r.project !== null &&
  "dir" in r.project
    ? "experimental_workspace and a project dir are both set: the run starts in the workspace's copy, so give project as { files } to write over it, or drop one"
    : undefined;

/**
 * A git repository a run starts in a copy of (`RunRequest.experimental_workspace`).
 * The lock hashes what is copied, by its content (the commit's tree, the
 * patch and `deps`), never the name of `ref`, so `testbud eval --check` reads
 * the same hash in any clone that holds the commit.
 *
 * @experimental The shape may change.
 * @public
 */
export interface RunWorkspace {
  /** A directory inside a git work tree: the whole repository at its top is copied. */
  readonly dir: string;
  /**
   * The commit to copy (a SHA, a tag, a branch), resolved once per eval.
   * Absent: the checked-out commit, and the work tree must have no
   * uncommitted change, since only the commit is copied. A shallow clone (a
   * CI checkout fetches one commit) may not hold it: the run is refused with
   * the fetch to make.
   */
  readonly ref?: string;
  /** A binary diff (`git diff --binary`) applied to the copy before the agent starts. */
  readonly patch?: string;
  /**
   * `node-modules`: each `node_modules` directory of the checkout whose
   * parent is in the commit is copied too (byte for byte, never hashed by
   * the lock). Absent or `none`: nothing is installed.
   */
  readonly deps?: "node-modules" | "none";
}

/**
 * What happened to a path the agent changed. `modified` covers a content, mode
 * or type change (a file that became a link). A minor release may add one, which `"~future"` stands for: keep a `default`.
 *
 * @experimental The shape may change.
 * @public
 */
export type RunChangeKind =
  | "added"
  | "modified"
  | "deleted"
  | ("~future" & { readonly "~unconstructible": never });

/**
 * One path the agent changed in its workspace copy
 * (`run.experimental_changes()`), against the tree it started in: the
 * commit, the patch and the request's `project` files.
 *
 * @experimental The shape may change.
 * @public
 */
export interface RunChange {
  /** The path, relative to the run's directory: the agent named it. */
  readonly path: AgentText;
  readonly kind: RunChangeKind;
  /**
   * Whether the start tree's `.gitignore` matches the path, so git does not
   * track it (always an `added` item). A new directory ignored whole is one
   * item whose path ends in `/`, never a walk of what is inside it.
   */
  readonly ignored: boolean;
  /** testbud builds every change, so a later release may add a field. */
  readonly "~unconstructible": never;
}
