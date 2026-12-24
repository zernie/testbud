/** `textOrAbsent`: null is "nothing there", and a path it cannot read is not null. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

import { cleanupTmpDir, makeTmpDir } from "./test-utils.js";
import { textOrAbsent } from "./tree-file.js";

it("tells a file, nothing and an unreadable path apart, by the disk's own errors", () => {
  const cwd = makeTmpDir("tree-file");
  writeFileSync(join(cwd, "a.txt"), "body");
  mkdirSync(join(cwd, "dir"));
  const read = (path: string) =>
    textOrAbsent(() => readFileSync(join(cwd, path), "utf-8"));
  expect(read("a.txt")).toBe("body");
  expect(read("missing.txt")).toBeNull();
  // Below a file there is nothing either.
  expect(read("a.txt/below")).toBeNull();
  // Guards (P0): "there, but not readable" as null would read as "absent",
  // and `check.writes({ none: ["dir"] })` would pass on a path that exists.
  expect(() => read("dir")).toThrow(/EISDIR/);
  cleanupTmpDir(cwd);
});
