/**
 * The disk side of a run request's workspace, against real git: which commit
 * the lock hashes and the run copies, in a full clone and in the depth-1
 * clone a CI checkout makes, and what a scorer reads of the agent's changes.
 *
 * What it proves: (a) the lock hashes CONTENT, so a SHA, a branch and the
 * checked-out commit that hold the same tree hash alike, in any clone that
 * holds the commit; (b) a ref a shallow clone lacks is refused with the
 * fetch that cures it, never read as some other commit; (c) with no ref, an
 * uncommitted change is refused, since only the commit is copied; (d) the
 * changes are read against the commit plus the request's files, so a file
 * the request wrote is not the agent's change unless the agent edited it.
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { makeTmpDir } from "../core/tmp-root.js";
import {
  changesOf,
  workspaceHashOn,
  WorkspaceSourceError,
  type SourceRefusal,
} from "../core/eval-kit/workspace.js";
import { kitWorkspaceHost as host } from "./kit-workspace.io.js";

const cleanup: string[] = [];
afterEach(() => {
  for (const dir of cleanup.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

const tmp = (what: string): string => {
  const dir = makeTmpDir(what);
  cleanup.push(dir);
  return dir;
};

function git(cwd: string, ...args: string[]): string {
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

function write(root: string, path: string, text: string): void {
  const full = join(root, path);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, text);
}

/** A repo with two commits (`old`, then `new`), a branch at `old`; its SHAs. */
function twoCommits(): { dir: string; old: string; head: string } {
  const dir = tmp("ws-src");
  git(dir, "init", "-q");
  write(dir, ".gitignore", "ignored/\n");
  write(dir, "a.txt", "one\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "old");
  const old = git(dir, "rev-parse", "HEAD");
  git(dir, "branch", "at-old");
  write(dir, "a.txt", "two\n");
  write(dir, "b.txt", "bee\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "new");
  return { dir, old, head: git(dir, "rev-parse", "HEAD") };
}

/** A depth-1 clone of `dir`, as actions/checkout makes by default. */
function shallowClone(dir: string): string {
  const dst = join(tmp("ws-shallow"), "repo");
  git(dir, "clone", "-q", "--depth", "1", `file://${dir}`, dst);
  return dst;
}

/** The refusal a hash throws, or undefined when it hashed. */
function refusalOf(raw: unknown): SourceRefusal | undefined {
  try {
    workspaceHashOn(host, raw, []);
    return undefined;
  } catch (e) {
    if (e instanceof WorkspaceSourceError) return e.refusal;
    throw e;
  }
}

describe("the lock's hash of a workspace", () => {
  it("is the content: a SHA and a branch naming one commit hash alike", () => {
    const { dir, old } = twoCommits();
    // Guards: the hash names what is copied, never the spelling of ref.
    expect(workspaceHashOn(host, { dir, ref: old }, [])).toBe(
      workspaceHashOn(host, { dir, ref: "at-old" }, []),
    );
    // Guards: a different commit is a different hash.
    expect(workspaceHashOn(host, { dir, ref: old }, [])).not.toBe(
      workspaceHashOn(host, { dir }, []),
    );
  });

  it("reads the same in a depth-1 clone as in the full repository", () => {
    const { dir, head } = twoCommits();
    const shallow = shallowClone(dir);
    const full = workspaceHashOn(host, { dir, ref: head }, []);
    // Guards (P1): `--check` in a default CI checkout reads the hash `--update` wrote.
    expect(workspaceHashOn(host, { dir: shallow }, [])).toBe(full);
    expect(workspaceHashOn(host, { dir: shallow, ref: "HEAD" }, [])).toBe(full);
    expect(workspaceHashOn(host, { dir: shallow, ref: head }, [])).toBe(full);
  });

  it("moves with the patch and the deps kind", () => {
    const { dir } = twoCommits();
    const hashes = [
      workspaceHashOn(host, { dir }, []),
      workspaceHashOn(host, { dir, patch: "x" }, []),
      workspaceHashOn(host, { dir, deps: "node-modules" }, []),
    ];
    // Guards: each part of what is copied moves the lock.
    expect(new Set(hashes).size).toBe(hashes.length);
  });
});

describe("a workspace the lock cannot read", () => {
  it("refuses a ref the shallow clone does not hold, naming the fetch", () => {
    const { dir, old } = twoCommits();
    const shallow = shallowClone(dir);
    // Guards (P1): a missing object is refused, never hashed as another commit.
    expect(refusalOf({ dir: shallow, ref: old })).toMatchObject({
      kind: "ref-not-found",
      shallow: true,
    });
    // Guards: the message carries the cure a CI author applies (that setting
    // is the contract: it is what the user types into their workflow).
    expect(() => workspaceHashOn(host, { dir: shallow, ref: old }, [])).toThrow(
      "fetch-depth: 0",
    );
  });

  it("refuses a missing ref in a full clone with a fetch of that ref", () => {
    const { dir } = twoCommits();
    // Guards: a typo is not called a shallow clone.
    expect(refusalOf({ dir, ref: "no-such-ref" })).toMatchObject({
      kind: "ref-not-found",
      shallow: false,
    });
  });

  it("refuses uncommitted work with no ref, and not with one", () => {
    const { dir, head } = twoCommits();
    write(dir, "ignored/x.txt", "git ignores me\n");
    // Guards: an ignored file is not an uncommitted change.
    expect(refusalOf({ dir })).toBeUndefined();
    write(dir, "c.txt", "untracked\n");
    // Guards (P1): the run would copy the commit without it, so it is refused.
    expect(refusalOf({ dir })).toMatchObject({
      kind: "uncommitted",
      paths: ["c.txt"],
    });
    // Guards: a named ref copies that commit, whatever the work tree holds.
    expect(refusalOf({ dir, ref: head })).toBeUndefined();
  });

  it("reads the work tree without starting the repository's fsmonitor program", () => {
    const { dir } = twoCommits();
    const marker = join(tmp("ws-marker"), "ran");
    const program = join(tmp("ws-fsmonitor"), "fsmonitor.sh");
    writeFileSync(program, `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
    git(dir, "config", "core.fsmonitor", program);
    expect(refusalOf({ dir })).toBeUndefined();
    // Guards: a repository's config names a program git would run on status.
    expect(existsSync(marker)).toBe(false);
  });

  it("refuses a dir in no work tree", () => {
    // Guards: a plain folder is not hashed as an empty commit.
    expect(refusalOf({ dir: tmp("ws-plain") })).toMatchObject({
      kind: "not-a-work-tree",
    });
  });
});

describe("a workspace whose repository holds the eval's own lock", () => {
  it("reads alike before the lock is written, while it is uncommitted, and once it is committed", () => {
    const { dir } = twoCommits();
    const locks = join(dir, ".testbud", "eval-locks");
    const hash = () => workspaceHashOn(host, { dir }, [locks]);
    const recorded = hash();
    write(dir, ".testbud/eval-locks/e.lock.json", "{}\n");
    // Guards (P1): `--update` writes the lock into the repository it reads;
    // that write is not an uncommitted change of the workspace.
    expect(hash()).toBe(recorded);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "lock");
    // Guards (P1): committing the lock leaves the workspace's content as it
    // was, so `--check` reads the recorded hash, never a stale one.
    expect(hash()).toBe(recorded);
    expect(workspaceHashOn(host, { dir, ref: "HEAD" }, [locks])).toBe(recorded);
  });

  it("still counts every other file, the lock's neighbours included", () => {
    const { dir } = twoCommits();
    const locks = join(dir, ".testbud", "eval-locks");
    const hash = () => workspaceHashOn(host, { dir }, [locks]);
    write(dir, ".testbud/hooks/h.ts", "x\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "hook");
    const withHook = hash();
    write(dir, ".testbud/eval-locks/e.lock.json", "{}\n");
    write(dir, ".testbud/hooks/g.ts", "y\n");
    // Guards: only the lock dir is left out; a file beside it is uncommitted work.
    expect(() => hash()).toThrow(/\.testbud\/hooks\/g\.ts/);
    unlinkSync(join(dir, ".testbud/hooks/g.ts"));
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "lock");
    // Guards: the commit's tree without the lock dir is the tree before it,
    // with the dir that holds both kept.
    expect(hash()).toBe(withHook);
    write(dir, "a.txt", "three\n");
    git(dir, "commit", "-q", "-am", "edit");
    // Guards: the workspace's own content still moves the hash.
    expect(hash()).not.toBe(withHook);
  });
});

describe("the changes a scorer reads", () => {
  it("are the agent's, against the commit plus the request's files", () => {
    const { dir, head } = twoCommits();
    const template = host.buildTemplate({ dir, ref: head });
    cleanup.push(template.root);
    const cwd = tmp("ws-run");
    host.cloneTemplate(template, cwd);
    write(cwd, "laid.txt", "the request wrote me\n");
    write(cwd, ".harness/own.txt", "the harness wrote me\n");
    // The agent's turn: one edit, one new file, one delete.
    write(cwd, "a.txt", "agent\n");
    write(cwd, "new.txt", "agent\n");
    unlinkSync(join(cwd, "b.txt"));
    const base = host.seedTrialBase(template, {
      gitDir: join(tmp("ws-base"), "base"),
      files: { "./laid.txt": "the request wrote me\n" },
    });
    const facts = changesOf(host.touchedPaths(base, cwd), {
      hidden: [".harness"],
      harness: "acme",
    });
    // Guards: each change is listed by kind; the request's own file and the
    // harness's hidden path are not the agent's.
    expect(facts).toEqual({
      observable: true,
      items: [
        { path: "a.txt", kind: "modified", ignored: false },
        { path: "b.txt", kind: "deleted", ignored: false },
        { path: "new.txt", kind: "added", ignored: false },
      ],
    });
  });
});

describe("the changes a scorer reads, where .gitignore hides them", () => {
  it("list what the agent added there, marked as ignored", () => {
    const dir = tmp("ws-ignoring");
    git(dir, "init", "-q");
    write(dir, ".gitignore", "dist/\n.env\n*.log\nnode_modules/\n");
    write(dir, "a.ts", "one\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "base");
    const template = host.buildTemplate({ dir, ref: "HEAD" });
    cleanup.push(template.root);
    const cwd = tmp("ws-run");
    host.cloneTemplate(template, cwd);
    // An install copied in before the agent: hidden, never the agent's.
    write(cwd, "node_modules/pkg/index.js", "install\n");
    // The agent's turn: one tracked edit, three files the .gitignore hides.
    write(cwd, "a.ts", "agent\n");
    write(cwd, ".env", "SECRET=1\n");
    write(cwd, "dist/bundle.js", "agent\n");
    write(cwd, "debug.log", "agent\n");
    const base = host.seedTrialBase(template, {
      gitDir: join(tmp("ws-base"), "base"),
      files: {},
    });
    const facts = changesOf(host.touchedPaths(base, cwd), {
      hidden: ["node_modules"],
      harness: "acme",
    });
    // Guards (P0): a file the agent created is listed even when .gitignore
    // hides it, marked as such (a whole new directory is one `dir/` item), so
    // a scorer like "touched only src/" cannot pass on a list that left it out.
    expect(facts).toEqual({
      observable: true,
      items: [
        { path: "a.ts", kind: "modified", ignored: false },
        { path: ".env", kind: "added", ignored: true },
        { path: "debug.log", kind: "added", ignored: true },
        { path: "dist/", kind: "added", ignored: true },
      ],
    });
  });
});
