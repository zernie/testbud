/**
 * What git says changed, read from a real repository built here. The P0 is a
 * changed file dropped in silence: its tests would be skipped and the run green.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as Result from "effect/Result";
import { afterEach, describe, expect, it } from "vitest";
import { makeTmpDir } from "../core/tmp-root.js";
import { changedSince } from "./changed-files.io.js";
import { IDENTITY } from "./git-env.io.js";

const cleanup: string[] = [];
afterEach(() => {
  for (const dir of cleanup.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf-8",
    env: { ...process.env, ...IDENTITY },
  });
}

/** A repository with one commit; its real path and that commit. */
function repo(): { readonly root: string; readonly base: string } {
  const root = realpathSync(makeTmpDir("changed-files"));
  cleanup.push(root);
  git(root, "init", "-q");
  writeFileSync(join(root, "seed.txt"), "seed\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "base");
  return { root, base: git(root, "rev-parse", "HEAD").trim() };
}

const NODE_DEFAULT_BUFFER = 1024 * 1024;

/** Empty files whose NUL-separated path list is over Node's default buffer. */
function addManyFiles(root: string): readonly string[] {
  const dir = `data/${"d".repeat(200)}`;
  mkdirSync(join(root, dir), { recursive: true });
  const paths = Array.from(
    { length: 2600 },
    (_, i) => `${dir}/${"f".repeat(200)}-${String(i).padStart(5, "0")}`,
  );
  for (const path of paths) writeFileSync(join(root, path), "");
  expect(paths.join("\0").length).toBeGreaterThan(NODE_DEFAULT_BUFFER);
  return paths;
}

describe("changedSince", () => {
  // Guards: a diff over Node's 1 MiB default failed the run with ENOBUFS (#1339).
  it("returns every path of a committed diff over 1 MiB", () => {
    const { root, base } = repo();
    const paths = addManyFiles(root);
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "many");
    const changed = Result.getOrThrow(changedSince(root, base));
    expect(changed.files).toEqual(paths);
  });

  // Guards: an untracked listing over 1 MiB became an empty one, in silence.
  it("returns every path of an untracked listing over 1 MiB", () => {
    const { root, base } = repo();
    const paths = addManyFiles(root);
    const changed = Result.getOrThrow(changedSince(root, base));
    expect(changed.files).toEqual(paths);
  });

  // Guards: the message said only "failed", with git's own reason dropped.
  it("says why git failed", () => {
    const { root, base } = repo();
    writeFileSync(join(root, ".git", "index"), "not an index");
    const changed = changedSince(root, base);
    expect(Result.isFailure(changed) && changed.failure).toMatch(
      /git diff .*failed: exit 128: .*index/,
    );
  });

  // Guards: any git failure here read as "not inside a git repository".
  it("says why the repository could not be read", () => {
    const root = realpathSync(makeTmpDir("changed-files-none"));
    cleanup.push(root);
    const changed = changedSince(root, "HEAD");
    expect(Result.isFailure(changed) && changed.failure).toMatch(
      /exit 128: fatal: not a git repository/,
    );
  });

  // Guards: git that never started has no stderr; its error code is the reason.
  it("names the error code when git could not start", () => {
    const { root } = repo();
    const changed = changedSince(join(root, "gone"), "HEAD");
    expect(Result.isFailure(changed) && changed.failure).toMatch(/: ENOENT$/);
  });
});
