/**
 * A throwaway git repository for the tests of a run request's
 * `experimental_workspace` (`./eval-kit-workspace.test.ts` and its confined
 * twin): one commit of the given files, removed by `drop`.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { makeTmpDir } from "./core/tmp-root.js";

/** `git` in `cwd`, with a fixed identity; its stdout, trimmed. */
export function git(cwd: string, ...args: readonly string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@t",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@t",
    },
  }).trim();
}

/** A repository whose one commit holds `files` and, as symlinks, `links` (path → target). */
export function committedRepo(
  files: Readonly<Record<string, string>>,
  links: Readonly<Record<string, string>> = {},
): { readonly dir: string; readonly drop: () => void } {
  const dir = makeTmpDir("kit-ws-repo");
  git(dir, "init", "-q");
  Object.entries(files).forEach(([path, text]) => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  });
  Object.entries(links).forEach(([path, target]) => {
    symlinkSync(target, join(dir, path));
  });
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  const drop = (): void => {
    rmSync(dir, { recursive: true, force: true });
  };
  return { dir, drop };
}
