/**
 * Which reads of the eval's own code a lock keeps: a file inside the root is
 * hashed, an absent one is kept as absent, and every other read is named in
 * a note — one git ignores, a dotfile outside git, one outside the root.
 */
import { it } from "vitest";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { trackedReads } from "./eval-reads.io.js";
import type { RecordedRun } from "../core/eval-tracked.js";

const temp = (): string =>
  realpathSync(mkdtempSync(join(tmpdir(), "testbud-reads-")));

/** A run whose eval file read each of `paths`. */
function runReading(own: string, paths: readonly string[]): RecordedRun {
  return {
    hooks: true,
    edges: [["", own, own, "import"]],
    unresolved: [],
    reads: new Map(paths.map((p) => [p, new Set([own])] as const)),
    env: new Map(),
    envEnumerated: new Set(),
    startFrom: () => undefined,
  };
}

function readsIn(root: string, paths: readonly string[]) {
  const own = pathToFileURL(join(root, "x.eval.mjs")).href;
  return trackedReads(runReading(own, paths), root, new Set([own]));
}

it("hashes a present read, keeps an absent one, and names each one it drops", () => {
  const ws = temp();
  try {
    const root = join(ws, "repo");
    mkdirSync(root);
    spawnSync("git", ["init", "-q"], { cwd: root });
    writeFileSync(join(root, ".gitignore"), "secret.json\n");
    writeFileSync(join(root, "data.json"), "{}\n");
    writeFileSync(join(root, "secret.json"), "{}\n");
    writeFileSync(join(ws, "elsewhere.json"), "{}\n");
    const r = readsIn(root, [
      join(root, "data.json"),
      join(root, "secret.json"),
      join(root, "override.json"),
      join(ws, "elsewhere.json"),
    ]);
    assert.deepEqual(Object.keys(r.tracked), ["data.json"]);
    assert.deepEqual(r.absent, ["override.json"]);
    // Guards: a gitignored file never reaches a committed lock, and is still named.
    assert.ok(
      r.notes.some(
        (n) => n.includes("secret.json") && n.includes("git ignores"),
      ),
    );
    // Guards: a read outside the root is never dropped silently.
    assert.ok(
      r.notes.some(
        (n) => n.includes("elsewhere.json") && n.includes("outside"),
      ),
    );
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});

it("outside a git work tree, a dotfile read is treated as ignored", () => {
  const root = temp();
  try {
    writeFileSync(join(root, "data.json"), "{}\n");
    writeFileSync(join(root, ".env"), "SECRET=1\n");
    const r = readsIn(root, [join(root, "data.json"), join(root, ".env")]);
    assert.deepEqual(Object.keys(r.tracked), ["data.json"]);
    assert.ok(r.notes.some((n) => n.includes(".env")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("a read behind a symlink never lets a gitignored file into the lock", () => {
  const root = temp();
  try {
    spawnSync("git", ["init", "-q"], { cwd: root });
    writeFileSync(join(root, ".gitignore"), "secret.json\n");
    writeFileSync(join(root, "secret.json"), "{}\n");
    mkdirSync(join(root, "real"));
    writeFileSync(join(root, "real", "a.json"), "{}\n");
    symlinkSync("real", join(root, "link"));
    // `git check-ignore` exits 128 on a path beyond a symlink, for the whole batch.
    const r = readsIn(root, [
      join(root, "secret.json"),
      join(root, "link", "a.json"),
    ]);
    // Guards: the P1 — one unanswerable path must not switch the filter off.
    assert.ok(!("secret.json" in r.tracked), JSON.stringify(r.tracked));
    assert.ok(r.notes.some((n) => n.includes("secret.json")));
    // A file behind the link is judged where it really is, and tracked.
    assert.deepEqual(Object.keys(r.tracked), ["link/a.json"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("a read of a directory is tracked as a directory, never thrown on", () => {
  const root = temp();
  try {
    mkdirSync(join(root, "fixtures"));
    // Guards: a `stat` or `open` of a directory must not throw after the paid
    // run, before the lock is written.
    const r = readsIn(root, [join(root, "fixtures")]);
    assert.deepEqual(Object.keys(r.tracked), ["fixtures"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
