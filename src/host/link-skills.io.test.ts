/** A project's skills gathered into a plugin's one folder, on disk. */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { afterEach, expect, it } from "vitest";

import { cleanupTmpDir, makeTmpDir } from "../core/test-utils.js";
import { linkSkills } from "./link-skills.io.js";

const HOMES = [".one/abilities", ".two/abilities"];

const made: string[] = [];
afterEach(() => {
  made.splice(0).forEach((dir) => {
    cleanupTmpDir(dir);
  });
});

/** A project with a skill at each of `skills`. */
function project(...skills: readonly string[]): string {
  const root = makeTmpDir("link-skills");
  made.push(root);
  skills.forEach((path) => {
    mkdirSync(join(root, path), { recursive: true });
    writeFileSync(join(root, path, "SKILL.md"), path);
  });
  return root;
}

const linked = (root: string): readonly string[] => {
  linkSkills({ root, into: "abilities", homes: HOMES });
  const dir = join(root, "abilities");
  return existsSync(dir) ? readdirSync(dir) : [];
};

it.each([
  ["the first folder", [".one/abilities/a"], ["a"]],
  ["the second folder", [".two/abilities/b"], ["b"]],
  ["both folders", [".one/abilities/a", ".two/abilities/b"], ["a", "b"]],
  ["neither", [], []],
])("takes a project's skills from %s", (_, skills, names) => {
  // Guards: a run without half the project's skills.
  expect(linked(project(...skills))).toEqual(names);
});

it.each([
  ["one folder is a link to the other", ".two/abilities", "../.one/abilities"],
  ["one skill is", ".two/abilities/a", "../../.one/abilities/a"],
])("takes a skill once where %s", (_, at, target) => {
  const root = project(".one/abilities/a");
  mkdirSync(dirname(join(root, at)), { recursive: true });
  symlinkSync(target, join(root, at));
  expect(linked(root)).toEqual(["a"]);
});

it("refuses two different skills of one name, naming both folders", () => {
  const root = project(".one/abilities/a", ".two/abilities/a");
  // Guards (P0): one of the two dropped, and the run measured the other.
  expect(() => linked(root)).toThrow(/\.one\/abilities and \.two\/abilities/);
});

it("leaves a plugin that has its own skills folder alone", () => {
  const root = project("abilities/own", ".one/abilities/a");
  expect(linked(root)).toEqual(["own"]);
});
