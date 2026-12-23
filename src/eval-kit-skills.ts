/**
 * The skills an eval's run installs, FOUND where its setup keeps them: each
 * plugin and loose dir of `extensions`, and the project's own skills folder,
 * read as the harness reads it. How they are then named is
 * `./core/eval-kit/loaded-skills.ts`; the input reader and the run port both
 * ask here, so the names a scorer is checked against are the names its runs'
 * fires get.
 */
import { join, relative, resolve } from "node:path";

import { sessionSkills } from "./core/always-loaded.js";
import type { FoundSkill } from "./core/eval-kit/loaded-skills.js";
import type { SkillsSetup } from "./core/eval-kit/samples.js";
import type { HarnessLiveDriver } from "./core/live-driver.js";
import type { Project } from "./core/project.js";
import type { Extension } from "./core/run-setup.js";
import {
  firstMissing,
  LOOSE_SKILLS_NAMESPACE,
  pluginSkills,
  skillNamesIn,
} from "./eval-skill-install.js";
import { KIT_CALLER } from "./eval-kit-tree.js";

/** What finding a run's skills asks of its harness and its machine. */
export interface SkillPlaces {
  readonly live: Pick<HarnessLiveDriver, "skillId">;
  readonly layout: Parameters<typeof sessionSkills>[0];
  /** The files of `dir` a session there loads, skills included, as path to text. */
  readonly loadedFiles: (dir: string) => Readonly<Record<string, string>>;
  /** The top of the git work tree `dir` is in, or undefined. */
  readonly workTreeTop: (dir: string) => string | undefined;
}

/** Refuse an extension whose dir, or an ignored path it names, is not there. */
function refuseMissing(ext: Extension): void {
  const said = `${KIT_CALLER}: the ${ext.kind} extension ${JSON.stringify(ext.dir)}`;
  const dir = resolve(ext.dir);
  if (firstMissing([dir]) !== undefined)
    throw new Error(`${said} does not exist (${dir})`);
  const missing = firstMissing(
    (ext.includeIgnored ?? []).map((path) => join(dir, path)),
  );
  if (missing !== undefined)
    throw new Error(
      `${said} has no ${JSON.stringify(relative(dir, missing))}, which includeIgnored names: build it first, or drop the entry`,
    );
}

interface Carried {
  readonly namespace: string;
  readonly skills: readonly string[];
}

/** A loose dir's skills; one that holds none is refused, as installing it is. */
function looseSkills(ext: Extension): Carried {
  const skills = skillNamesIn(resolve(ext.dir));
  if (skills.length === 0)
    throw new Error(
      `${KIT_CALLER}: the skills extension ${JSON.stringify(ext.dir)} holds no skill folder`,
    );
  return { namespace: LOOSE_SKILLS_NAMESPACE, skills };
}

/** The skills `ext` carries; a kind only a harness knows is refused by the plan, by its name. */
function carriedBy(ext: Extension): Carried {
  switch (ext.kind) {
    case "plugin":
      return pluginSkills(resolve(ext.dir));
    case "skills":
      return looseSkills(ext);
    default:
      return { namespace: "", skills: [] };
  }
}

const ofExtension =
  (at: SkillPlaces) =>
  (ext: Extension): readonly FoundSkill[] => {
    refuseMissing(ext);
    const { namespace, skills } = carriedBy(ext);
    return skills.map((name) => ({
      name,
      plugin: namespace,
      firesAs: at.live.skillId?.(name, { name: namespace }) ?? name,
      from: `the ${ext.kind} extension ${JSON.stringify(ext.dir)}`,
    }));
  };

/** The files of a run's project that a session loads, as path to text. */
function projectFiles(
  project: Project | undefined,
  at: SkillPlaces,
): Readonly<Record<string, string>> {
  if (project === undefined) return {};
  if (project.files !== undefined) return project.files;
  return { ...at.loadedFiles(resolve(project.dir)), ...project.overlay };
}

/** The files the setup's workspace copy starts with. */
function workspaceFiles(
  workspace: SkillsSetup["experimental_workspace"],
  at: SkillPlaces,
): Readonly<Record<string, string>> {
  if (workspace === undefined) return {};
  const dir = resolve(workspace.dir);
  return at.loadedFiles(at.workTreeTop(dir) ?? dir);
}

/** Every skill a run with `setup` loads, its project's own first. */
export function foundSkills(
  setup: SkillsSetup,
  at: SkillPlaces,
): readonly FoundSkill[] {
  const files = {
    ...workspaceFiles(setup.experimental_workspace, at),
    ...projectFiles(setup.project, at),
  };
  const own = sessionSkills(at.layout, files).map(({ dirName: name }) => ({
    name,
    firesAs: at.live.skillId?.(name, { name: null }) ?? name,
    from: "the project",
  }));
  return [...own, ...(setup.extensions ?? []).flatMap(ofExtension(at))];
}
