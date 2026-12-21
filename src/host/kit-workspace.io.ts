/**
 * The disk side of a run request's `experimental_workspace`
 * (`KitWorkspaceHost`, `src/core/eval-kit/workspace.ts`): the older eval
 * shape's template, install and link machinery (`./workspace-host.io.ts`),
 * plus the reads a run request adds.
 *
 * - `dirtyPaths` reads the user's own repository as they see it (with their
 *   config, so their global ignore file applies), never writing its index. Every other git call here runs with the user's config off
 *   (`./git-env.io.ts`), as the older shape's do.
 * - `seedTrialBase` writes the base a run's changes are read against only
 *   when a scorer asks: the template's tree with the request's files written
 *   over it, into a bare git dir beside the run that borrows the template's
 *   objects. Nothing the agent does in its own `.git` can move it.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";

import type { KitWorkspaceHost } from "../core/eval-kit/workspace.js";
import type { RepoTemplate, TrialBase } from "../core/workspace.js";
import { gitEnv } from "./git-env.io.js";
import { repoCopyHost } from "./workspace-host.io.js";

/** Stdout of a git call; throws on a non-zero exit. */
function git(
  cwd: string,
  args: readonly string[],
  o: { readonly input?: string; readonly env?: NodeJS.ProcessEnv } = {},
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

/** Each tracked path that differs from HEAD, and each untracked one git does not ignore. */
export function dirtyPaths(top: string): readonly string[] {
  const env = userGitEnv();
  const changed = git(
    top,
    ["diff", "HEAD", "--name-only", "-z", "--no-renames"],
    { env },
  );
  const untracked = git(
    top,
    ["ls-files", "-z", "--others", "--exclude-standard"],
    { env },
  );
  return [...nulList(changed), ...nulList(untracked)];
}

/** Whether the repository at `top` is a shallow clone. */
export const isShallow = (top: string): boolean =>
  git(top, ["rev-parse", "--is-shallow-repository"]).trim() === "true";

/** The tree id of commit `sha`. */
export const commitTree = (top: string, sha: string): string =>
  git(top, ["rev-parse", "--verify", `${sha}^{tree}`]).trim();

/** The mode `path` has in `tree`, or a plain file's when it is not there. */
function modeIn(gitDir: string, tree: string, path: string): string {
  const row = git(gitDir, ["ls-tree", tree, "--", path]);
  return row === "" ? "100644" : (row.split(" ")[0] ?? "100644");
}

/** Write `text` over `path` in the index of `gitDir`, keeping the mode `tree` gave it. */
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
  const mode = modeIn(gitDir, tree, path);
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
