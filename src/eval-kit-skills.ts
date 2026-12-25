/**
 * The skills an eval's run installs, FOUND in a copy laid as the run's own is
 * (`./eval-kit-lay.ts`): each plugin and loose dir of `extensions`, and the
 * project's own skills folder, read as the harness reads it. Never read from
 * the dirs the author named: a copy leaves out what git ignores, and holds a
 * commit's files where the setup names one. How they are then named is
 * `./core/eval-kit/loaded-skills.ts`; the input reader and the run port both
 * ask here, so the names a scorer is checked against are the names its runs'
 * fires get.
 */

import type { FoundSkill } from "./core/eval-kit/loaded-skills.js";
import type { KitRunMachine } from "./core/eval-kit/machine.js";
import type { SkillsSetup } from "./core/eval-kit/samples.js";
import { projectHome } from "./core/layout-lists.js";
import type { PluginLayout } from "./core/layout.js";
import type { HarnessLiveDriver } from "./core/live-driver.js";
import {
  LOOSE_SKILLS_NAMESPACE,
  skillNamesIn,
  type PluginSkills,
  installedSkillsDir,
  pluginName,
} from "./eval-skill-install.js";
import {
  extensionNamed,
  laySetup,
  type LaidExtension,
  type LaidSetup,
} from "./eval-kit-lay.js";
import { copyWorkspace, type WorkspacePort } from "./eval-kit-workspace.js";
import { sessionSkills } from "./read-surfaces.js";
import { alwaysLoadedFiles } from "./surface-discovery-fs.js";

/** What finding a run's skills asks of its harness, and the port its copies are laid by. */
export interface SkillPlaces {
  readonly live: Pick<HarnessLiveDriver, "skillId">;
  readonly layout: PluginLayout;
  readonly port: WorkspacePort & { readonly machine: KitRunMachine };
}

/** `read` over `setup` laid in a dir of its own, which is gone when it returns or throws. */
function withLaid<T>(
  setup: SkillsSetup,
  { layout, port }: SkillPlaces,
  read: (laid: LaidSetup<void>) => T,
): T {
  const { machine } = port;
  const base = machine.tree();
  const workspace = (cwd: string): void => {
    copyWorkspace(port, setup, cwd);
  };
  try {
    return read(
      laySetup(machine, setup, {
        base,
        workspace,
        skillsHome: projectHome(layout, "skill") ?? undefined,
      }),
    );
  } finally {
    machine.remove([base]);
  }
}

const NOTHING: PluginSkills = { namespace: "", skills: [] };

/** The skills `ext` carries; a kind only a harness knows is refused by the plan, by its name. */
function carriedBy(ext: LaidExtension): PluginSkills {
  switch (ext.kind) {
    case "plugin":
      return {
        namespace: pluginName(ext.copy) ?? LOOSE_SKILLS_NAMESPACE,
        skills: skillNamesIn(installedSkillsDir(ext.copy)),
      };
    case "skills":
      return {
        namespace: LOOSE_SKILLS_NAMESPACE,
        skills: skillNamesIn(ext.copy),
      };
    default:
      return NOTHING;
  }
}

const ofExtension =
  (at: SkillPlaces) =>
  (ext: LaidExtension): readonly FoundSkill[] => {
    const { namespace, skills } = carriedBy(ext);
    return skills.map((name) => ({
      name,
      plugin: namespace,
      firesAs: at.live.skillId?.(name, { name: namespace }) ?? name,
      from: extensionNamed(ext),
    }));
  };

/** The skills the project laid at `cwd` holds as its own. */
function ofProject(at: SkillPlaces, cwd: string): readonly FoundSkill[] {
  const { layout, port, live } = at;
  const view = port.machine.view(cwd);
  return sessionSkills(alwaysLoadedFiles(view, layout), {
    view,
    layout,
    dialect: {},
  }).map(({ dirName: name }) => ({
    name,
    firesAs: live.skillId?.(name, { name: null }) ?? name,
    from: "the project",
  }));
}

/** Every skill a run with `setup` loads, its project's own first. */
export const foundSkills = (
  setup: SkillsSetup,
  at: SkillPlaces,
): readonly FoundSkill[] =>
  withLaid(setup, at, ({ cwd, extensions }) => [
    ...ofProject(at, cwd),
    ...extensions.flatMap(ofExtension(at)),
  ]);

/** What the plugin at `dir` installs in a run that names it. */
export const pluginSkillsAt = (dir: string, at: SkillPlaces): PluginSkills =>
  withLaid({ extensions: [{ kind: "plugin", dir }] }, at, ({ extensions }) =>
    // One extension was laid, so this is what it carries.
    extensions.map(carriedBy).reduce((_none, one) => one, NOTHING),
  );
