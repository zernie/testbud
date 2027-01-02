/**
 * The one writer of compiled files: a person's text is on disk somewhere after
 * every write, and a copy that cannot be made leaves the file as it was.
 */
import { afterEach, beforeEach, test } from "vitest";
import assert from "node:assert/strict";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { compiledFiles } from "./compiled-file.io.js";
import { addHash } from "../core/compile.js";
import { sealStamped } from "../core/sealed-text.js";
import { cleanupTmpDir, makeTmpDir } from "../core/test-utils.js";

const TEXT = addHash("# Rules\n\nFrom the spec.\n", "RULES.md.spec.ts");
const ARTIFACT = sealStamped(TEXT);
const files = compiledFiles({
  dir: "state/replaced",
  ignored: (at) => {
    writeFileSync(join(at, "state", ".gitignore"), "*\n");
    return true;
  },
});

let root: string;
beforeEach(() => {
  root = makeTmpDir();
});
afterEach(() => {
  cleanupTmpDir(root);
});

const read = (path: string) => readFileSync(join(root, path), "utf-8");
const write = (path: string, text: string) => {
  writeFileSync(join(root, path), text);
};
const at = (path: string) => ({ root, path });

test("writes a new file, in a folder that does not exist yet", () => {
  // Guards: nothing was there, so nothing is said.
  assert.deepEqual(files.write(at("a/b/RULES.md"), ARTIFACT), {
    kind: "written",
  });
  assert.equal(read("a/b/RULES.md"), TEXT);
  assert.equal(existsSync(join(root, "state")), false);
});

test("keeps every text it replaces, each under its own name", () => {
  const copies = ["# Mine\n", "# Mine, again\n", "# Mine\n"].map((mine) => {
    write("RULES.md", mine);
    const done = files.write(at("RULES.md"), ARTIFACT);
    assert.equal(done.kind, "written-over-copy");
    assert.equal(read("RULES.md"), TEXT);
    // Guards: the copy it names holds the text that was there.
    assert.equal(read(done.copy), mine);
    return done.copy;
  });
  // Guards: a later copy never replaces an earlier, different one.
  assert.equal(new Set(copies).size, 2);
  assert.equal(read(copies[1]), "# Mine, again\n");
});

test("files of one name in two folders keep two copies", () => {
  mkdirSync(join(root, "docs"));
  const copies = ["RULES.md", "docs/RULES.md"].map((path) => {
    write(path, "# Mine\n");
    const done = files.write(at(path), ARTIFACT);
    return done.kind === "written-over-copy" ? done.copy : undefined;
  });
  // Guards: the copy says which file it came from.
  assert.equal(new Set(copies).size, 2);
});

test("the folder is ignored before the copy is in it", () => {
  const seen: (readonly string[])[] = [];
  const watched = compiledFiles({
    dir: "kept",
    ignored: (at) => {
      seen.push(readdirSync(join(at, "kept")));
      return true;
    },
  });
  write("RULES.md", "# Mine\n");
  watched.write(at("RULES.md"), ARTIFACT);
  // Guards: there is no moment when `git add -A` would publish the text.
  assert.deepEqual(seen, [[]]);
});

test("leaves the file as it was when the copy cannot be made", () => {
  write("RULES.md", "# Mine\n");
  write("state", "a file where the folder goes");
  // Guards: no copy, no write.
  assert.throws(() => files.write(at("RULES.md"), ARTIFACT));
  assert.equal(read("RULES.md"), "# Mine\n");
});

test("writes through a link instead of replacing it", () => {
  write("REAL.md", "# Mine\n");
  symlinkSync("REAL.md", join(root, "RULES.md"));
  const done = files.write(at("RULES.md"), ARTIFACT);
  // Guards: a linked instruction file stays one file, and its text is kept.
  assert.equal(lstatSync(join(root, "RULES.md")).isSymbolicLink(), true);
  assert.equal(read("REAL.md"), TEXT);
  assert.equal(done.kind, "written-over-copy");
});

test("a mirror never touches a file a person wrote", () => {
  write("OTHER.md", "# Mine\n");
  // Guards: nobody asked testbud to manage this file.
  assert.deepEqual(files.mirror(at("OTHER.md"), ARTIFACT), {
    kind: "left-alone",
  });
  assert.equal(read("OTHER.md"), "# Mine\n");
  assert.deepEqual(readdirSync(root), ["OTHER.md"]);
});

test("a mirror is created, left when equal, and repaired with a copy", () => {
  assert.equal(files.mirror(at("OTHER.md"), ARTIFACT).kind, "written");
  assert.equal(files.mirror(at("OTHER.md"), ARTIFACT).kind, "already-there");
  write("OTHER.md", `${TEXT}Mine.\n`);
  const done = files.mirror(at("OTHER.md"), ARTIFACT);
  // Guards: an edited mirror is ours to rewrite, the edit is not ours to lose.
  assert.equal(done.kind, "written-over-copy");
  assert.equal(read(done.copy), `${TEXT}Mine.\n`);
  assert.equal(read("OTHER.md"), TEXT);
});

test("no copy that git would pick up: the file stays as it was", () => {
  write("RULES.md", "# Mine\n");
  const seen = compiledFiles({ dir: "state/replaced", ignored: () => false });
  // Guards: a person's text in a folder git commits.
  assert.throws(() => seen.write(at("RULES.md"), ARTIFACT), /ignore/);
  assert.equal(read("RULES.md"), "# Mine\n");
  assert.deepEqual(readdirSync(join(root, "state/replaced")), []);
});

test("a deep path still gets a copy", () => {
  const deep = ["a", "b", "c"].map((c) => c.repeat(100)).join("/");
  mkdirSync(join(root, deep), { recursive: true });
  write(`${deep}/RULES.md`, "# Mine\n");
  const done = files.write(at(`${deep}/RULES.md`), ARTIFACT);
  // Guards: the copy's name never outgrows what a file name holds.
  assert.equal(done.kind, "written-over-copy");
  assert.equal(read(done.copy), "# Mine\n");
});
