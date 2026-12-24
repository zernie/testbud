/** Which paths count as one file (vitest, unit tier, a temp folder on disk). */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pipe, reverse, unique } from "remeda";
import { afterEach, beforeEach, expect, it } from "vitest";

import { skillsHome } from "./core/layout.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { diskView } from "./host/disk-view.io.js";
import { realFilesOf } from "./same-file.js";
import { THREE } from "./third-harness.test-support.js";

const LAYOUTS = THREE.map((h) => h.layout);
const [A = "", B = "", ...REST] = unique(
  LAYOUTS.flatMap((l) => skillsHome(l) ?? []),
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
  const only = LAYOUTS.filter((l) => skillsHome(l) === A);
  expect(
    filesIn([write(`${A}/ship/SKILL.md`), write(`${B}/ship/SKILL.md`)], only),
  ).toBe(2);
});

it("a file that is not there stands for itself", () => {
  expect(filesIn([`${A}/ship/SKILL.md`, `${B}/ship/SKILL.md`])).toBe(2);
});
