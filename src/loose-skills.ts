/**
 * A `skills` extension of a run, checked over its snapshot before the agent
 * starts: one that holds no skill would load nothing, and of two skills with
 * one name only one would load, and in both cases a test would read a run that
 * lacks what it asked for.
 */
import * as R from "remeda";
import { join } from "node:path";

import {
  SESSION_SKILL_FILE,
  sessionSkillDirs,
  skillDiscoveryOf,
  type PluginLayout,
} from "./core/layout.js";
import { hookDiskOf } from "./core/file-view.js";
import type { WorldHost } from "./core/world-host.js";
import type { WorkspaceRefusal } from "./core/world-refusal.js";

/** One folder of loose skills: where the author said it is, and its snapshot. */
export interface SkillsFolder {
  readonly dir: string;
  readonly copy: string;
}

/** The skills in `copy`, by the name of their own directory, as the harness finds them. */
function skillsIn(
  host: WorldHost,
  layout: PluginLayout,
  copy: string,
): readonly string[] {
  const disk = hookDiskOf(host.view(copy));
  const discovery = skillDiscoveryOf(layout);
  return disk
    .list(copy)
    .filter(
      (name) =>
        sessionSkillDirs(`${name}/${SESSION_SKILL_FILE}`, discovery) !== null &&
        disk.exists(join(copy, name, SESSION_SKILL_FILE)),
    );
}

/** Why `folders` cannot be loaded as asked, or undefined when they can. */
export function looseSkillsRefusal(
  host: WorldHost,
  layout: PluginLayout,
  folders: readonly SkillsFolder[],
): WorkspaceRefusal | undefined {
  const found = folders.map(({ dir, copy }) => ({
    dir,
    skills: skillsIn(host, layout, copy),
  }));
  const empty = found.find((f) => f.skills.length === 0);
  if (empty !== undefined)
    return { kind: "no-skills-in-extension", dir: empty.dir };
  const named = found.flatMap(({ dir, skills }) =>
    skills.map((skill) => ({ skill, dir })),
  );
  const twice = Object.values(R.groupBy(named, (n) => n.skill)).find(
    ({ length }) => length > 1,
  );
  if (twice === undefined) return undefined;
  const dirs = twice.map((n) => n.dir);
  return { kind: "skill-in-two-extensions", skill: twice[0].skill, dirs };
}
