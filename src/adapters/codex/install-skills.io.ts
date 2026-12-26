/**
 * The skills of a run's plugins and skill folders, installed where Codex
 * discovers a project's skills: the Codex counterpart of Claude's
 * `--plugin-dir`, for an eval and a scripted test alike. A skill is its whole
 * folder, since its steps may run a script or read a reference that sits in it.
 *
 * NOTHING IS OVERWRITTEN: Codex has no `plugin:name`, so two skills of one
 * name cannot both be there, and a run that kept the last one copied would
 * measure a skill nobody named. Every source is planned first, and a name that
 * is taken refuses the install by that name with nothing copied.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs";
import { join } from "node:path";

import { uniqueBy } from "remeda";

import { codexLayout } from "./layout.js";
import { codexDroppedParts } from "./plugin-parts.io.js";

/** Every folder Codex reads a project's skills from. */
const SKILL_ROOTS = (codexLayout.surfaces.skill ?? []).map((f) => f.dir);

/** The one of them a new skill goes to: the layout lists it first. */
function skillHome(): string {
  const home = SKILL_ROOTS.at(0);
  if (home === undefined)
    throw new Error("the Codex layout names no skills folder");
  return home;
}

/** One thing a run loads skills from. */
export interface CodexSkillSource {
  /** `plugin`: a dir that holds a skills folder. `skills`: that folder itself. */
  readonly kind: string;
  readonly dir: string;
}

/** What became of an install: every skill is there, or none was copied. */
export type CodexInstall =
  | { readonly kind: "installed"; readonly skills: readonly string[] }
  | { readonly kind: "refused"; readonly why: string; readonly cure: string };

interface PlannedSkill {
  readonly name: string;
  readonly from: string;
  readonly source: string;
}

/**
 * Copy the folder `from` to `to`, a link as the content it points at: its
 * target may be outside the run. `cpSync`'s `dereference` follows only the
 * path it is given, never a link inside it. A link to a folder being copied
 * is left out, or the copy would never end.
 */
function copyFollowed(
  from: string,
  to: string,
  inside: readonly string[] = [],
): void {
  const real = realpathSync(from);
  if (inside.includes(real)) return;
  mkdirSync(to, { recursive: true });
  readdirSync(from).forEach((name) => {
    const [src, dest] = [join(from, name), join(to, name)];
    if (statSync(src).isDirectory()) copyFollowed(src, dest, [...inside, real]);
    else copyFileSync(src, dest);
  });
}

/** The folders that hold the source's skills: a plugin's own, or a Codex project's. */
function skillsRoots({ kind, dir }: CodexSkillSource): readonly string[] {
  const own = kind === "skills" ? dir : join(dir, "skills");
  return existsSync(own)
    ? [own]
    : SKILL_ROOTS.map((root) => join(dir, root)).filter((r) => existsSync(r));
}

/**
 * The source's skills, each once: a folder may link to the other folder, or one
 * skill in it to its twin there, and either way it is one skill, not two.
 */
const skillsOf = (source: CodexSkillSource): readonly PlannedSkill[] =>
  uniqueBy(
    skillsRoots(source).flatMap((root) =>
      readdirSync(root)
        .filter((name) => existsSync(join(root, name, "SKILL.md")))
        .map((name) => ({ name, from: join(root, name), source: source.dir })),
    ),
    ({ name, from }) => JSON.stringify([name, realpathSync(from)]),
  );

const refused = (why: string, cure: string): CodexInstall => ({
  kind: "refused",
  why,
  cure,
});

/** The refusal of a source Codex could load only in part, or not at all. */
function sourceRefusal(source: CodexSkillSource): CodexInstall | undefined {
  const dir = JSON.stringify(source.dir);
  const dropped = source.kind === "skills" ? [] : codexDroppedParts(source.dir);
  if (dropped.length > 0)
    return refused(
      `plugin ${dir} holds ${dropped.join(", ")}, which a Codex run has nowhere to install: it gets only a plugin's skills, so the run would not be the plugin that was named`,
      "run it on a harness that loads the whole plugin, or name the folder of its skills instead",
    );
  return skillsOf(source).length > 0
    ? undefined
    : refused(
        `${source.kind} ${dir} holds no skill Codex can load: there is no <name>/SKILL.md in its skills folder`,
        "name a folder with a skill in it, or drop it from the run",
      );
}

/** The refusal of the first skill whose name is taken already. */
function takenRefusal(
  skills: readonly PlannedSkill[],
  cwd: string,
): CodexInstall | undefined {
  const inProject = ({ name }: PlannedSkill): readonly string[] =>
    SKILL_ROOTS.filter((root) => existsSync(join(cwd, root, name))).map(
      (root) => `the project itself (${root}/${name})`,
    );
  const clashes = skills.flatMap((s, i) =>
    [
      ...inProject(s),
      ...skills.slice(0, i).flatMap((o) => (o.name === s.name ? o.source : [])),
    ].map(
      (by) =>
        `the skill ${JSON.stringify(s.name)} comes from both ${by} and ${s.source}, and Codex keeps one skill per name`,
    ),
  );
  const why = clashes.at(0);
  return why === undefined
    ? undefined
    : refused(why, "rename one of the two, or leave one out of the run");
}

/**
 * Install every skill of `sources` where a new one goes in `cwd`, or
 * refuse with nothing copied: a source Codex cannot load whole, or a name the
 * project or another source has.
 */
export function installCodexSkills(
  sources: readonly CodexSkillSource[],
  cwd: string,
): CodexInstall {
  const unloadable = sources.flatMap((s) => sourceRefusal(s) ?? []);
  if (unloadable[0] !== undefined) return unloadable[0];
  const skills = sources.flatMap(skillsOf);
  const taken = takenRefusal(skills, cwd);
  if (taken !== undefined) return taken;
  const home = skillHome();
  skills.forEach(({ name, from }) => {
    copyFollowed(from, join(cwd, home, name));
  });
  return { kind: "installed", skills: skills.map((s) => s.name) };
}
