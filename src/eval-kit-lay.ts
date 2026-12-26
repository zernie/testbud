/**
 * What a six-concept eval's setup puts in a directory: its workspace commit,
 * its project over it, and a copy of each extension beside them, planned and
 * copied by the code a scripted harness test uses (`./core/harness-world.ts`,
 * the machine's `copyProject` and `copyExtension`).
 *
 * ONE CODE PATH FOR TWO READERS: a run loads what {@link laySetup} laid, and
 * the list of its skills (`./eval-kit-skills.ts`) is read from what
 * `laySetup` laid, so a skill is never listed and absent, or loaded and
 * unlisted, whatever field decides it.
 */
import { join, resolve } from "node:path";
import * as Result from "effect/Result";
import * as R from "remeda";

import {
  planHarnessWorld,
  type PlannedExtension,
  type PlannedProject,
  type WorldPlan,
} from "./core/harness-world.js";
import type { KitRunMachine } from "./core/eval-kit/machine.js";
import type { RunRequest } from "./core/eval-kit/run.js";
import { EMPTY_PROJECT, type Extension } from "./core/run-setup.js";
import type { CopyResult } from "./core/world-host.js";
import {
  describeWorkspaceRefusal,
  WorkspaceRefusalError,
} from "./core/world-refusal.js";
import { KIT_CALLER } from "./eval-kit-tree.js";
import { pluginFormats, writtenFormat } from "./plugin-format.js";
import {
  firstMissing,
  resolveSkillInstall,
  skillNamesIn,
  type ResolvedInstall,
  type SkillSource,
} from "./eval-skill-install.js";

/** An extension as laid: its kind, the dir its author named, and the copy a run loads. */
export interface LaidExtension extends Pick<Extension, "kind" | "dir"> {
  readonly copy: string;
}

/** A setup laid out: where the agent starts, what laying the workspace returned, the extensions. */
export interface LaidSetup<W> {
  readonly cwd: string;
  readonly workspace: W;
  readonly extensions: readonly LaidExtension[];
}

/** Where a setup is laid: a fresh dir, and what lays its workspace in the project's dir. */
export interface LayAt<W> {
  readonly base: string;
  readonly workspace: (cwd: string) => W;
  /** Every folder the harness reads a project's skills from; absent where no harness reads the copies. */
  readonly skillsHomes?: readonly string[];
}

/** The layout of a setup under `base`, or a throw naming the path that leaves it. */
function planOf(
  { project, extensions }: Pick<RunRequest, "project" | "extensions">,
  base: string,
): WorldPlan {
  const planned = planHarnessWorld(
    {
      project: project ?? EMPTY_PROJECT,
      extensions: extensions ?? [],
      runDir: base,
    },
    resolve("."),
  );
  if (planned.kind === "refused")
    throw new WorkspaceRefusalError(planned.refusal, KIT_CALLER);
  return planned.plan;
}

/** One of the machine's copiers, bound to what it copies; none on a machine that has no such copier. */
// eslint-disable-next-line functional/prefer-immutable-types -- effect/Result is a library class instance; its shape is not ours to freeze.
type Copier = (() => CopyResult) | undefined;

/** Make the copy of `what` with the machine's `copy`, or throw why there is none. */
function copyOrThrow(what: string, copy: Copier): void {
  if (copy === undefined)
    throw new Error(
      `${KIT_CALLER}: the request names ${what}, and this runner has no way to copy one: run it with testbud eval`,
    );
  const copied = copy();
  if (Result.isFailure(copied))
    throw new Error(
      `${KIT_CALLER}: ${what} could not be copied: ${describeWorkspaceRefusal(copied.failure)}`,
    );
}

/** Lay `project` out in `cwd`: its literal files, or a copy of its dir. */
function layProject(
  m: KitRunMachine,
  project: PlannedProject,
  cwd: string,
): void {
  if (project.kind === "fixture") {
    project.files.forEach(([path, text]) => {
      m.writeFile(join(cwd, path), text);
    });
    return;
  }
  const { copyProject } = m;
  copyOrThrow(
    `the project ${JSON.stringify(project.dir)}`,
    copyProject && (() => copyProject(project, cwd)),
  );
}

/** Names the extension `ext` in a refusal. */
export const extensionNamed = (ext: Pick<Extension, "kind" | "dir">): string =>
  `the ${ext.kind} extension ${JSON.stringify(ext.dir)}`;

const HOW_TO_CARRY =
  "a run loads a copy, which leaves out what git ignores: name an ignored path the run needs in includeIgnored";

/** Whether the copy at `dir` holds nothing but the record git made of it. */
function isEmptyCopy(m: KitRunMachine, dir: string): boolean {
  const listed = m.view(dir).list(dir);
  return (
    listed.kind !== "entries" || listed.entries.every((e) => e.name === ".git")
  );
}

/** What the copy of `ext` lacks to be loaded at all, or undefined. */
function lacks(m: KitRunMachine, ext: LaidExtension): string | undefined {
  switch (ext.kind) {
    case "plugin":
      return isEmptyCopy(m, ext.copy) ? "holds no file" : undefined;
    case "skills":
      return skillNamesIn(ext.copy).length === 0
        ? "holds no skill folder"
        : undefined;
    // A kind only a harness knows: the plan checked that this one loads it.
    default:
      return undefined;
  }
}

/** Copy `ext` where `planned` puts it: apart, or nothing more when the project's copy carries it. */
function copyExtension(
  m: KitRunMachine,
  ext: Extension,
  planned: PlannedExtension,
): void {
  if (planned.placement === "in-project") return;
  const what = extensionNamed(ext);
  if (firstMissing([planned.source]) !== undefined)
    throw new Error(
      `${KIT_CALLER}: ${what} does not exist (${planned.source})`,
    );
  const copy = m.copyExtension;
  copyOrThrow(what, copy && (() => copy(planned)));
}

/** `ext` laid as `planned`, refused when its copy holds nothing to load. */
function layExtension(
  m: KitRunMachine,
  ext: Extension,
  planned: PlannedExtension,
): LaidExtension {
  copyExtension(m, ext, planned);
  const laid = { kind: ext.kind, dir: ext.dir, copy: planned.loadDir };
  const why = lacks(m, laid);
  if (why !== undefined)
    throw new Error(
      `${KIT_CALLER}: ${extensionNamed(ext)} ${why}: ${HOW_TO_CARRY}`,
    );
  return laid;
}

/** Link the skills of each plugin copied apart; one in the project's copy is the agent's own tree, left as it is. */
function linkPlugins(
  m: KitRunMachine,
  planned: readonly PlannedExtension[],
  homes: readonly string[],
): void {
  const into = writtenFormat(pluginFormats()).skills;
  planned
    .filter((p) => p.kind === "plugin" && p.placement !== "in-project")
    .forEach((p) => {
      m.linkSkills({ root: p.loadDir, into, homes });
    });
}

/**
 * Lay `setup` out under the fresh dir `at.base`: the workspace, the project
 * over it, and each extension's copy. Throws the first refusal; the caller
 * removes `at.base` either way.
 */
export function laySetup<W>(
  m: KitRunMachine,
  setup: Pick<RunRequest, "project" | "extensions">,
  at: LayAt<W>,
): LaidSetup<W> {
  const plan = planOf(setup, at.base);
  const cwd = plan.layout.projectDir;
  const workspace = at.workspace(cwd);
  m.makeDir(cwd);
  layProject(m, plan.project, cwd);
  const extensions = R.zip(setup.extensions ?? [], plan.extensions).map(
    ([ext, planned]) => layExtension(m, ext, planned),
  );
  linkPlugins(m, plan.extensions, at.skillsHomes ?? []);
  return { cwd, workspace, extensions };
}

/** What a run installs: its laid extensions, their skill bodies stubbed or not. */
interface Installs {
  readonly extensions: readonly LaidExtension[];
  readonly stubSkillBodies?: boolean;
}

/** One install: its source, and the loose dirs merged into it. */
interface Installed {
  readonly source: SkillSource;
  readonly installSet: readonly string[];
}

/** Each of `sources` installed; one built before a later one is refused is removed first. */
function installAll(
  m: Pick<KitRunMachine, "remove">,
  sources: readonly Installed[],
  stub: boolean,
): readonly ResolvedInstall[] {
  const first = sources.at(0);
  if (first === undefined) return [];
  const rest = sources.slice(1);
  const { source, installSet } = first;
  const opts = { caller: KIT_CALLER, stub, installSet };
  const one = resolveSkillInstall(source, opts);
  try {
    return [one, ...installAll(m, rest, stub)];
  } catch (e) {
    m.remove([one.packaged]);
    throw e;
  }
}

/**
 * The laid extensions, installed as the harness installs them: each plugin
 * copy, and the loose skill copies together as one, so no two installs share
 * a name. The plan has refused every other kind.
 */
export function installsOf(
  m: Pick<KitRunMachine, "remove">,
  request: Installs,
): readonly ResolvedInstall[] {
  const copiesOf = (kind: "plugin" | "skills"): readonly string[] =>
    request.extensions.flatMap((e) => (e.kind === kind ? e.copy : []));
  const plugins = copiesOf("plugin").map((pluginDir) => ({
    source: { pluginDir },
    installSet: [],
  }));
  const looseDirs = copiesOf("skills");
  const skillsDir = looseDirs.at(0);
  const installSet = looseDirs.slice(1);
  const loose =
    skillsDir === undefined ? [] : [{ source: { skillsDir }, installSet }];
  return installAll(
    m,
    [...plugins, ...loose],
    request.stubSkillBodies ?? false,
  );
}

/** `use` with the plugin dirs `request` hands the runner; what was built for them is gone when it returns. */
export async function withInstalls<T>(
  m: Pick<KitRunMachine, "remove">,
  request: Installs,
  use: (pluginDirs: readonly string[]) => Promise<T>,
): Promise<T> {
  const installs = installsOf(m, request);
  try {
    return await use(
      installs.flatMap((i) => (i.pluginDir === undefined ? [] : [i.pluginDir])),
    );
  } finally {
    m.remove(installs.map((i) => i.packaged));
  }
}
