/**
 * The disk side of a run request's `experimental_workspace`
 * (`KitWorkspaceHost`, `src/core/eval-kit/workspace.ts`): the
 * template, install and link machinery (`./workspace-host.io.ts`),
 * plus the reads a run request adds.
 *
 * - `dirtyPaths` reads the user's own repository as they see it (with their
 *   config, so their global ignore file applies), never writing its index.
 * - `commitTree` leaves the eval's own lock dir out of a commit's tree id by
 *   computing the id of the tree without it (`git hash-object`, no `-w`):
 *   nothing is written to the repository. Every other git call here runs with the user's config off
 *   (`./git-env.io.ts`), as the template's do.
 * - `seedTrialBase` writes the base a run's changes are read against only
 *   when a scorer asks: the template's tree with the request's files written
 *   over it, into a bare git dir beside the run that borrows the template's
 *   objects. Nothing the agent does in its own `.git` can move it.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  posix,
  relative,
  sep,
} from "node:path";

import type { KitWorkspaceHost, Skip } from "../core/eval-kit/workspace.js";
import type { RepoTemplate, TrialBase } from "../core/workspace.js";
import { gitEnv } from "./git-env.io.js";
import { repoCopyHost } from "./workspace-host.io.js";
import { isScript } from "./write-text.io.js";

/** Stdout of a git call; throws on a non-zero exit. */
function git(
  cwd: string,
  args: readonly string[],
  o: {
    readonly input?: string | Buffer;
    readonly env?: NodeJS.ProcessEnv;
  } = {},
): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf-8",
    env: o.env ?? gitEnv(),
    input: o.input,
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 256 * 1024 * 1024,
  });
}

/** The user's own git: their config, no inherited `GIT_*`, no index write, no hook, no fsmonitor program. */
function userGitEnv(): Readonly<NodeJS.ProcessEnv> {
  return {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
    ),
    GIT_OPTIONAL_LOCKS: "0",
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: "core.hooksPath",
    GIT_CONFIG_VALUE_0: "/dev/null",
    GIT_CONFIG_KEY_1: "core.fsmonitor",
    GIT_CONFIG_VALUE_1: "false",
    GIT_TERMINAL_PROMPT: "0",
  };
}

/** A NUL-separated path list from git, as paths. */
const nulList = (z: string): readonly string[] =>
  z.split("\0").filter((p) => p !== "");

/** `path` with its deepest existing ancestor resolved through links: a lock dir need not exist yet. */
const realOf = (path: string): string =>
  existsSync(path)
    ? realpathSync(path)
    : join(realOf(dirname(path)), basename(path));

/** `path` as git names it in the work tree `top` (through links), or undefined when it is not under it. */
function inTree(top: string, path: string): string | undefined {
  const rel = relative(realpathSync(top), realOf(path));
  const outside = rel === "" || rel === ".." || rel.startsWith(`..${sep}`);
  return outside || isAbsolute(rel) ? undefined : rel.split(sep).join("/");
}

/** The work tree's paths under `skip`, as git names them. */
const skipped = (top: string, skip: Skip): readonly string[] =>
  skip.flatMap((dir) => inTree(top, dir) ?? []);

/** The whole work tree, but nothing under `skip`, as a pathspec. */
const allBut = (top: string, skip: Skip): readonly string[] => [
  "--",
  ".",
  ...skipped(top, skip).map((rel) => `:(exclude,literal)${rel}`),
];

/** Each tracked path that differs from HEAD, and each untracked one git does not ignore, none under `skip`. */
export function dirtyPaths(top: string, skip: Skip): readonly string[] {
  const env = userGitEnv();
  const paths = allBut(top, skip);
  const changed = git(
    top,
    ["diff", "HEAD", "--name-only", "-z", "--no-renames", ...paths],
    { env },
  );
  const untracked = git(
    top,
    ["ls-files", "-z", "--others", "--exclude-standard", ...paths],
    { env },
  );
  return [...nulList(changed), ...nulList(untracked)];
}

/** Whether the repository at `top` is a shallow clone. */
export const isShallow = (top: string): boolean =>
  git(top, ["rev-parse", "--is-shallow-repository"]).trim() === "true";

/** One entry of a git tree, as `git ls-tree -z` lists it. */
interface TreeEntry {
  readonly mode: string;
  readonly type: string;
  readonly oid: string;
  readonly name: string;
}

/** A `git ls-tree -z` row as its fields: `<mode> <type> <oid>\t<name>`. */
function entryOf(row: string): TreeEntry {
  const tab = row.indexOf("\t");
  const [mode = "", type = "", oid = ""] = row.slice(0, tab).split(" ");
  return { mode, type, oid, name: row.slice(tab + 1) };
}

const entriesOf = (top: string, tree: string): readonly TreeEntry[] =>
  nulList(git(top, ["ls-tree", "-z", tree])).map(entryOf);

/**
 * The id of a tree holding `entries`, computed and never written: git's raw
 * tree format, each entry `<mode> <name>\0` and its binary id, the mode
 * without the leading zero `ls-tree` prints.
 */
function treeIdOf(top: string, entries: readonly TreeEntry[]): string {
  const raw = Buffer.concat(
    entries.flatMap((e) => [
      Buffer.from(`${Number.parseInt(e.mode, 8).toString(8)} ${e.name}\0`),
      Buffer.from(e.oid, "hex"),
    ]),
  );
  return git(top, ["hash-object", "-t", "tree", "--stdin"], {
    input: raw,
  }).trim();
}

/** `hit`'s id once `rest` is left out of it; undefined when nothing is left. */
function innerWithout(
  top: string,
  hit: TreeEntry,
  rest: readonly string[],
): string | undefined {
  if (rest.length === 0) return undefined;
  return hit.type === "tree" ? treeWithout(top, hit.oid, rest) : hit.oid;
}

/**
 * The id `tree` would have without the path `segs`, its own id when it does
 * not hold it; undefined when nothing is left (git keeps no empty dir).
 */
function treeWithout(
  top: string,
  tree: string,
  segs: readonly string[],
): string | undefined {
  const [head, ...rest] = segs;
  const entries = entriesOf(top, tree);
  const hit = entries.find((e) => e.name === head);
  if (hit === undefined) return tree;
  const inner = innerWithout(top, hit, rest);
  if (inner === hit.oid) return tree;
  const replaced = inner === undefined ? [] : [{ ...hit, oid: inner }];
  const kept = entries.flatMap((e) => (e === hit ? replaced : [e]));
  return kept.length === 0 ? undefined : treeIdOf(top, kept);
}

/** The tree id of commit `sha` with each `skip` dir left out: its own when it holds none. */
export const commitTree = (top: string, sha: string, skip: Skip): string =>
  skipped(top, skip).reduce(
    (tree, rel) => treeWithout(top, tree, rel.split("/")) ?? treeIdOf(top, []),
    git(top, ["rev-parse", "--verify", `${sha}^{tree}`]).trim(),
  );

/** The mode `path` has in `tree`, or undefined when it is not there. */
const modeIn = (
  gitDir: string,
  tree: string,
  path: string,
): string | undefined =>
  git(gitDir, ["ls-tree", tree, "--", path]).split(" ")[0] || undefined;

/** The mode git gives a file `writeText` creates with `text`. */
const newMode = (text: string): string =>
  isScript(text) ? "100755" : "100644";

/** Write `text` over `path` in the index of `gitDir`, with the mode it has on disk: its own in `tree`, or a new file's. */
function stageText(
  gitDir: string,
  tree: string,
  file: readonly [string, string],
): void {
  // `a/./b` and `./a` as git stores them: relative to the root, normalized.
  const path = posix.relative("/", posix.join("/", file[0]));
  const blob = git(gitDir, ["hash-object", "-w", "--stdin"], {
    input: file[1],
  }).trim();
  const mode = modeIn(gitDir, tree, path) ?? newMode(file[1]);
  git(gitDir, [
    "update-index",
    "--add",
    "--cacheinfo",
    `${mode},${blob},${path}`,
  ]);
}

/**
 * The base a run's changes are read against, made in the empty dir `gitDir`:
 * the template's tree, with `files` written over it.
 */
export function seedTrialBase(
  template: RepoTemplate,
  at: {
    readonly gitDir: string;
    readonly files: Readonly<Record<string, string>>;
  },
): TrialBase {
  mkdirSync(join(at.gitDir, "objects", "info"), { recursive: true });
  git(at.gitDir, ["init", "-q", "--bare", "."]);
  writeFileSync(
    join(at.gitDir, "objects", "info", "alternates"),
    `${join(template.root, ".git", "objects")}\n`,
  );
  git(at.gitDir, ["read-tree", template.tree]);
  Object.entries(at.files).forEach((f) => {
    stageText(at.gitDir, template.tree, f);
  });
  const baseTree = git(at.gitDir, ["write-tree"]).trim();
  return { gitDir: at.gitDir, baseTree };
}

/** The machine itself. */
export const kitWorkspaceHost: KitWorkspaceHost = {
  ...repoCopyHost,
  isShallow,
  dirtyPaths,
  commitTree,
  seedTrialBase,
};
