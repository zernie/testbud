/** Which paths count as one file (vitest, unit tier, a temp folder on disk). */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pipe, reverse, unique } from "remeda";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { projectHome } from "./core/layout-lists.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { diskView } from "./host/disk-view.io.js";
import { realFilesOf } from "./same-file.js";
import { THREE } from "./third-harness.test-support.js";

const LAYOUTS = THREE.map((h) => h.layout);
const [A = "", B = "", ...REST] = unique(
  LAYOUTS.flatMap((l) => projectHome(l, "skill") ?? []),
);

let dir = "";
const write = (rel: string, text = "Ship.\n"): string => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
  return rel;
};
const link = (from: string, to: string): string => {
  mkdirSync(dirname(join(dir, from)), { recursive: true });
  symlinkSync(join(dir, to), join(dir, from));
  return from;
};
/** How many files `paths` stand for. */
const filesIn = (
  paths: readonly string[],
  layouts: typeof LAYOUTS = LAYOUTS,
): number => unique(paths.map(realFilesOf(diskView(dir), layouts).real)).length;

beforeEach(() => {
  dir = makeTmpDir("same-file");
});
afterEach(() => {
  cleanupTmpDir(dir);
});

it("the same place in every harness's folder, with the same bytes, is one file", () => {
  const paths = [A, B, ...REST].map((home) => write(`${home}/ship/SKILL.md`));
  expect(filesIn(paths)).toBe(1);
  // Guards: an answer that depends on which harness was read first.
  expect(filesIn(paths, pipe(LAYOUTS, reverse()))).toBe(1);
});

it("a folder linked elsewhere and a copy of it are one file", () => {
  // Guards: a link that leaves both folders hiding that its target was copied.
  write("shared/ship/SKILL.md");
  link(`${A}/ship`, "shared/ship");
  expect(filesIn([`${A}/ship/SKILL.md`, write(`${B}/ship/SKILL.md`)])).toBe(1);
});

it("one package's skill is not another package's", () => {
  // Guards: two plugins that ship one skill, one of them untested.
  expect(
    filesIn([
      write(`packages/a/${A}/ship/SKILL.md`),
      write(`packages/b/${B}/ship/SKILL.md`),
    ]),
  ).toBe(2);
});

it("two skills of one harness with one text are two", () => {
  // Guards: every skill made from one template taken for one skill.
  expect(
    filesIn([write(`${A}/ship/SKILL.md`), write(`${A}/deploy/SKILL.md`)]),
  ).toBe(2);
});

it("a folder no harness of the run keeps skills in has no copies", () => {
  // Guards: a file being merged away because of a folder nobody reads.
  const only = LAYOUTS.filter((l) => projectHome(l, "skill") === A);
  expect(
    filesIn([write(`${A}/ship/SKILL.md`), write(`${B}/ship/SKILL.md`)], only),
  ).toBe(2);
});

it("a file that is not there stands for itself", () => {
  expect(filesIn([`${A}/ship/SKILL.md`, `${B}/ship/SKILL.md`])).toBe(2);
});

describe("a skill is its whole folder", () => {
  const both = (): readonly string[] =>
    [A, B].map((home) => write(`${home}/ship/SKILL.md`));

  it("a script that differs, or is missing from one copy, makes two skills", () => {
    const paths = both();
    write(`${A}/ship/scripts/run.sh`, "one\n");
    // Guards: a copy that lost its script taken for the healthy one.
    expect(filesIn(paths)).toBe(2);
    write(`${B}/ship/scripts/run.sh`, "two\n");
    // Guards: a test of one script counted as a test of another.
    expect(filesIn(paths)).toBe(2);
    write(`${B}/ship/scripts/run.sh`, "one\n");
    expect(filesIn(paths)).toBe(1);
  });

  it("a test beside one copy does not make it another skill", () => {
    const paths = both();
    write(`${A}/ship/ship.eval.mjs`, "export default {};\n");
    // Guards: the test a finding asks for splitting the skill in two.
    expect(filesIn(paths)).toBe(1);
  });
});

it("lists every path of a file, itself first, and one path for a file with no copy", () => {
  const { paths } = realFilesOf(diskView(dir), LAYOUTS);
  const [a, b] = [A, B].map((home) => write(`${home}/ship/SKILL.md`));
  const alone = write(`${A}/alone/SKILL.md`);
  // Guards: an override written for one copy deciding for the other.
  expect(paths(b ?? "")).toEqual([b, a]);
  expect(paths(alone)).toEqual([alone]);
  expect(paths("README.md")).toEqual(["README.md"]);
});
