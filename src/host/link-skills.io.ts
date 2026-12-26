/**
 * A project named as a plugin in an eval: its skills, gathered from every
 * folder its harness reads them from into the one folder a plugin has.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  symlinkSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";

import type { ProjectSkills } from "../core/eval-kit/machine.js";
import { SESSION_SKILL_FILE } from "../core/layout.js";

interface FoundFolder {
  readonly name: string;
  /** The folder it is in, relative to the project. */
  readonly home: string;
  readonly path: string;
}

/** The `<name>/SKILL.md` folders of `home`. */
const skillsIn = (root: string, home: string): readonly FoundFolder[] =>
  readdirSync(join(root, home))
    .map((name) => ({ name, home, path: join(root, home, name) }))
    .filter(({ path }) => existsSync(join(path, SESSION_SKILL_FILE)));

/** Whether `one` is already in `earlier`, or a throw when another skill has its name. */
function isTwin(one: FoundFolder, earlier: readonly FoundFolder[]): boolean {
  const first = earlier.find(({ name }) => name === one.name);
  if (first === undefined) return false;
  if (realpathSync(first.path) === realpathSync(one.path)) return true;
  throw new Error(
    `the skill ${JSON.stringify(one.name)} is in both ${first.home} and ${one.home}, and a run installs one skill per name: rename one of the two, or leave one out`,
  );
}

/** Link `path` as `at`, by a path that holds wherever the copy is moved. */
function linkAs(at: string, path: string): void {
  mkdirSync(dirname(at), { recursive: true });
  symlinkSync(relative(dirname(at), path), at);
}

/**
 * Give the copy at `root` the skills folder `into` where it has none: a link to
 * the one of `homes` that is there, or a folder with a link to each skill of
 * several, one linked from another home once.
 */
export function linkSkills({ root, into, homes }: ProjectSkills): void {
  const dir = join(root, into);
  if (existsSync(dir)) return;
  const there = homes.filter((home) => existsSync(join(root, home)));
  if (there.length === 1) {
    linkAs(dir, join(root, ...there));
    return;
  }
  const found = there.flatMap((home) => skillsIn(root, home));
  found
    .filter((one, at) => !isTwin(one, found.slice(0, at)))
    .forEach(({ name, path }) => {
      linkAs(join(dir, name), path);
    });
}
