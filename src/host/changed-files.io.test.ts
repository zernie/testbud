/**
 * What git says changed, read from a real repository built here. The P0 is a
 * changed file dropped in silence: its tests would be skipped and the run green.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as Result from "effect/Result";
import { afterEach, describe, expect, it } from "vitest";
import type { ChangedPath } from "../core/changed-path.js";
import { makeTmpDir } from "../core/tmp-root.js";
import { changedSince, parseRaw } from "./changed-files.io.js";
import { IDENTITY } from "./git-env.io.js";

const file = (path: string): ChangedPath => ({ kind: "file", path });
const tree = (path: string): ChangedPath => ({ kind: "tree", path });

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

interface Repo {
  readonly root: string;
  readonly base: string;
}

/** A repository with one commit; its real path and that commit. */
function repo(): Repo {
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
    expect(changed.changed).toEqual(paths.map(file));
  });

  // Guards: an untracked listing over 1 MiB became an empty one, in silence.
  it("returns every path of an untracked listing over 1 MiB", () => {
    const { root, base } = repo();
    const paths = addManyFiles(root);
    const changed = Result.getOrThrow(changedSince(root, base));
    expect(changed.changed).toEqual(paths.map(file));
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

/** `git submodule add` of a local path, which git refuses unless told otherwise. */
const ADD = ["-c", "protocol.file.allow=always", "submodule", "add", "-q"];

/** A repository whose base commit holds a submodule at `sub`. */
function withSubmodule(): Repo {
  const lib = repo();
  const { root } = repo();
  git(root, ...ADD, lib.root, "sub");
  git(root, "commit", "-q", "-m", "sub");
  return { root, base: git(root, "rev-parse", "HEAD").trim() };
}

function commitFile(root: string, name: string): void {
  writeFileSync(join(root, name), "changed\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", name);
}

const changedIn = ({ root, base }: Repo): readonly ChangedPath[] =>
  Result.getOrThrow(changedSince(root, base)).changed;

const CHANGES: Readonly<Record<string, (root: string) => void>> = {
  "bumped and committed": (root) => {
    commitFile(join(root, "sub"), "lib.mjs");
    git(root, "commit", "-q", "-a", "-m", "bump");
  },
  "with an uncommitted edit": (root) => {
    writeFileSync(join(root, "sub", "seed.txt"), "edited\n");
  },
  "with a new untracked file": (root) => {
    writeFileSync(join(root, "sub", "new.mjs"), "");
  },
};

// Guards: git names a submodule as one path, which matched no file in it, so
// every test that depends on it was skipped and the run passed (#1357).
describe("changedSince — a repository inside the repository is a tree", () => {
  for (const [how, change] of Object.entries(CHANGES)) {
    it(`a submodule ${how}`, () => {
      const r = withSubmodule();
      change(r.root);
      expect(changedIn(r)).toEqual([tree("sub")]);
    });
    it(`a submodule ${how}, hidden by the user's git config`, () => {
      const r = withSubmodule();
      change(r.root);
      git(r.root, "config", "diff.ignoreSubmodules", "all");
      git(r.root, "config", "submodule.sub.ignore", "all");
      expect(changedIn(r)).toEqual([tree("sub")]);
    });
  }
});

describe("changedSince — a repository that comes or goes", () => {
  it("an unchanged submodule is not listed", () => {
    expect(changedIn(withSubmodule())).toEqual([]);
  });

  it("an added submodule", () => {
    const { root, base } = repo();
    git(root, ...ADD, repo().root, "sub");
    git(root, "commit", "-q", "-m", "sub");
    expect(changedIn({ root, base })).toEqual([
      file(".gitmodules"),
      tree("sub"),
    ]);
  });

  it("a removed submodule, and one replaced by plain files", () => {
    const r = withSubmodule();
    git(r.root, "rm", "-q", "-f", "sub");
    git(r.root, "commit", "-q", "-m", "rm");
    expect(changedIn(r)).toContainEqual(tree("sub"));
    mkdirSync(join(r.root, "sub"));
    commitFile(r.root, "sub/lib.mjs");
    expect(changedIn(r)).toEqual(
      expect.arrayContaining([tree("sub"), file("sub/lib.mjs")]),
    );
    // The cwd is inside what was the submodule: the tree covers it whole.
    const inside = Result.getOrThrow(
      changedSince(join(r.root, "sub"), r.base),
    ).changed;
    expect(inside).toEqual(expect.arrayContaining([tree(""), file("lib.mjs")]));
  });

  it("an untracked nested repository", () => {
    const { root, base } = repo();
    mkdirSync(join(root, "nested"));
    git(join(root, "nested"), "init", "-q");
    commitFile(join(root, "nested"), "n.mjs");
    expect(changedIn({ root, base })).toEqual([tree("nested")]);
  });
});

// Guards: a listing read as "nothing changed" because its shape was not the
// expected one would skip every test in silence.
describe("parseRaw", () => {
  it.each([["sub\0"], [":100644 100644 a b M\0"], ["a\0b\0"]])(
    "refuses %j",
    (out) => {
      expect(Result.isFailure(parseRaw(out))).toBe(true);
    },
  );
});

// Guards: a file untracked with `git rm --cached` is in both listings.
it("a path in both listings is counted once", () => {
  const r = repo();
  git(r.root, "rm", "-q", "--cached", "seed.txt");
  expect(changedIn(r)).toEqual([file("seed.txt")]);
});
