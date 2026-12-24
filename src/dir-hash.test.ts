/**
 * Tests for the directory digest (src/dir-hash.ts): content- and path-aware,
 * blind to the directories a digest skips.
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { hashDir } from "./dir-hash.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";

test("hashDir digests content, sensitive to edit/add, path-aware, skips junk dirs", () => {
  const dir = makeTmpDir("plugin");
  mkdirSync(join(dir, "skills", "foo"), { recursive: true });
  writeFileSync(join(dir, "skills", "foo", "SKILL.md"), "body");
  const h1 = hashDir(dir);
  assert.equal(hashDir(dir), h1); // stable: same content → same hash

  writeFileSync(join(dir, "skills", "foo", "SKILL.md"), "body changed");
  const h2 = hashDir(dir);
  assert.notEqual(h1, h2); // edit → different

  writeFileSync(join(dir, "skills", "foo", "extra.md"), "x");
  assert.notEqual(h2, hashDir(dir)); // add → different

  // node_modules / .git are skipped — adding one doesn't change the digest
  const h3 = hashDir(dir);
  mkdirSync(join(dir, "node_modules"), { recursive: true });
  writeFileSync(join(dir, "node_modules", "junk.js"), "lots");
  assert.equal(hashDir(dir), h3);

  // path-aware: same content at a different path → different digest
  writeFileSync(join(dir, "skills", "foo", "renamed.md"), "x");
  rmSync(join(dir, "skills", "foo", "extra.md"));
  assert.notEqual(hashDir(dir), h3);
  cleanupTmpDir(dir);
});

test("hashDir of a path that is one file is that file's content", () => {
  const dir = makeTmpDir("one-file");
  const file = join(dir, "a.md");
  writeFileSync(file, "body");
  const before = hashDir(file);
  writeFileSync(join(dir, "b.md"), "body");
  // Guards: the digest is the content alone, not the name.
  assert.equal(hashDir(join(dir, "b.md")), before);
  writeFileSync(file, "body changed");
  // Guards: an edit to the file moves the digest, so a stale lock is seen.
  assert.notEqual(hashDir(file), before);
  cleanupTmpDir(dir);
});
