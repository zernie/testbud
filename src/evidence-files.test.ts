/**
 * What the evidence walk answers for every shape a path can have. The disk
 * cases run on the real reader; a folder the system refuses to open is a fake
 * answer, because a test run as root may open every folder.
 */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { evidenceIn } from "./evidence-files.js";
import { excludedBy, excludeSet, excludesNothing } from "./exclude.js";
import { entry, list } from "./host/disk-reads.io.js";

let root = "";
beforeEach(() => {
  root = makeTmpDir("evidence");
});
afterEach(() => {
  cleanupTmpDir(root);
});

const at = (rel: string): string => join(root, rel);
const folder = (rel: string, ...files: readonly string[]): void => {
  mkdirSync(at(rel), { recursive: true });
  files.forEach((f) => {
    writeFileSync(at(`${rel}/${f}`), "x");
  });
};

/** Shape, how to make it at `a`, whether `a` is there, the files under it. */
const SHAPES: ReadonlyArray<
  readonly [string, () => void, boolean, readonly string[]]
> = [
  ["nothing", () => undefined, false, []],
  [
    "a file",
    () => {
      writeFileSync(at("a"), "x");
    },
    true,
    [],
  ],
  [
    "an empty folder",
    () => {
      folder("a");
    },
    true,
    [],
  ],
  [
    "a folder",
    () => {
      folder("a/b", "2", "1");
    },
    true,
    ["a/b/1", "a/b/2"],
  ],
  [
    "a dead link",
    () => {
      symlinkSync("gone", at("a"));
    },
    false,
    [],
  ],
  [
    "a link to itself",
    () => {
      symlinkSync("a", at("a"));
    },
    false,
    [],
  ],
  [
    "a link to a file",
    () => {
      writeFileSync(at("f"), "x");
      symlinkSync("f", at("a"));
    },
    true,
    [],
  ],
  [
    "a link to a folder",
    () => {
      folder("shared", "1");
      symlinkSync("shared", at("a"));
    },
    true,
    ["a/1"],
  ],
  [
    "a folder of links: live, dead, and back up the tree",
    () => {
      folder("shared", "1");
      folder("a");
      symlinkSync("../shared", at("a/live"));
      symlinkSync("gone", at("a/dead"));
      symlinkSync("..", at("a/up"));
    },
    true,
    ["a/live", "a/up"],
  ],
];

describe("a path on a real disk", () => {
  it.each(
    SHAPES.map(([shape, make, exists, files]) => ({
      shape,
      make,
      exists,
      files,
    })),
  )("$shape", ({ make, exists, files }) => {
    make();
    const { exists: there, listFiles } = evidenceIn(
      { root, entry, list },
      excludesNothing,
    );
    // Guards: one odd path in a repository ending every command.
    expect({ exists: there("a"), files: listFiles("a") }).toEqual({
      exists,
      files,
    });
  });

  it("leaves an excluded folder out", () => {
    folder("a/vendored", "1");
    folder("a", "2");
    const { listFiles } = evidenceIn(
      { root, entry, list },
      excludedBy(excludeSet(root, ["a/vendored"])),
    );
    expect(listFiles("a")).toEqual(["a/2"]);
  });
});

describe("a folder the system refuses to open", () => {
  it.each([
    ["the one asked for", "a", ["a"]],
    ["one inside it", "a/locked", ["a/1", "a/locked"]],
  ])("is evidence itself: %s", (_, locked, files) => {
    folder("a/locked", "hidden");
    folder("a", "1");
    const { listFiles } = evidenceIn(
      {
        root,
        entry,
        list: (dir) =>
          dir === at(locked)
            ? { kind: "unreadable", code: "EACCES" }
            : list(dir),
      },
      excludesNothing,
    );
    // Guards: a crash, and an agent's folder that silently counts for nothing.
    expect(listFiles("a")).toEqual(files);
  });
});
