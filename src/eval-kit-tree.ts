/**
 * One six-concept eval run's TREE: the directory the agent starts in, laid
 * out from the request, and what the scorer reads of it afterwards
 * (`run.file`, `run.sh`). The machine is a port (`KitRunMachine`); the disk
 * one is `src/host/eval-kit-machine.io.ts`.
 *
 * Every path a request or a scorer names resolves inside the run's tree, and
 * `run.sh` runs where the agent ran: the run's sandbox, the host only with the
 * eval's `unconfinedSh`, otherwise not at all (`not-started`, with the cure).
 */
import { isAbsolute, relative, resolve, sep } from "node:path";
import * as Result from "effect/Result";

import {
  agentText,
  awaitOnly,
  shResultOfConfined,
  shResultOfSpawn,
  type RunFile,
  type RunRequest,
  type ShResult,
} from "./core/eval-kit/run.js";
import type { DirProject } from "./core/project.js";
import { planProject } from "./core/harness-world.js";
import { hostShRefusal } from "./core/sandbox-texts.js";
import type { KitRunMachine, MachineFile } from "./core/eval-kit/machine.js";
import type { HookReads } from "./core/file-view.js";
import { mapView } from "./core/map-view.js";
import { describeWorkspaceRefusal } from "./core/world-refusal.js";
import type { TrialExecution } from "./eval-container.js";
import { confinedShellRequest } from "./eval-confined-attempt.js";
import {
  resolveSkillInstall,
  type ResolvedInstall,
  type SkillSource,
} from "./eval-skill-install.js";

/** Names the eval in a refusal: the author wrote `defineEval`. */
export const KIT_CALLER = "defineEval";

export type { KitRunMachine } from "./core/eval-kit/machine.js";

/** One install: its source, and the loose dirs merged into it. */
interface Installed {
  readonly source: SkillSource;
  readonly installSet: readonly string[];
}

/** Each of `sources` installed; one built before a later one is refused is removed first. */
function installAll(
  m: KitRunMachine,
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
 * The request's extensions, installed as the harness installs them: each
 * plugin dir, and its loose skill dirs together as one, so no two installs
 * share a name. The plan has refused every other kind.
 */
export function installsOf(
  m: KitRunMachine,
  request: Pick<RunRequest, "extensions" | "stubSkillBodies">,
): readonly ResolvedInstall[] {
  const dirsOf = (kind: "plugin" | "skills"): readonly string[] =>
    (request.extensions ?? []).flatMap((e) => (e.kind === kind ? e.dir : []));
  const plugins = dirsOf("plugin").map((pluginDir) => ({
    source: { pluginDir },
    installSet: [],
  }));
  const looseDirs = dirsOf("skills");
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

/** The plugin dirs `installs` hand the runner. */
export const installedDirs = (
  installs: readonly ResolvedInstall[],
): readonly string[] =>
  installs.flatMap((i) => (i.pluginDir === undefined ? [] : [i.pluginDir]));

/** `path` inside `root`, or a throw: a run's tree is all a request may write or read. */
export function inside(root: string, path: string, what: string): string {
  const full = resolve(root, path);
  const rel = relative(root, full);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel))
    throw new Error(
      `${KIT_CALLER}: ${what} ${JSON.stringify(path)} is outside the run's tree`,
    );
  return full;
}

/** Copy the project `project` names into `cwd`, its overlay written over it, or throw why it cannot be. */
function copyDir(m: KitRunMachine, project: DirProject, cwd: string): void {
  const { dir } = project;
  if (m.copyProject === undefined)
    throw new Error(
      `${KIT_CALLER}: the request names the project ${JSON.stringify(dir)}, and this runner has no way to copy one: run it with testbud eval`,
    );
  const copied = m.copyProject(planProject(project, resolve(".")), cwd);
  if (Result.isFailure(copied))
    throw new Error(
      `${KIT_CALLER}: the project ${JSON.stringify(dir)} could not be copied: ${describeWorkspaceRefusal(copied.failure)}`,
    );
}

/** Lay the request's project out in `cwd`: nothing, literal files, or a copied dir. */
export function layProject(
  m: KitRunMachine,
  project: RunRequest["project"],
  cwd: string,
): void {
  m.makeDir(cwd);
  if (project === undefined) return;
  if (project.files === undefined) {
    copyDir(m, project, cwd);
    return;
  }
  Object.entries(project.files).forEach(([path, text]) => {
    m.writeFile(inside(cwd, path, "the project file"), text);
  });
}

/** What the scorer reads of a file in the run's tree. */
export function fileIn(
  m: KitRunMachine,
  cwd: string,
): (path: string) => Promise<RunFile> {
  const read = (path: string): RunFile => {
    const got = m.readFile(inside(cwd, path, RUN_FILE));
    return got.state === "present"
      ? { state: "present", text: agentText(got.text) }
      : got;
  };
  // A path outside the tree rejects the promise rather than throwing at the call.
  return (path) =>
    awaitOnly(
      Promise.resolve(path).then((p) => read(p)),
      RUN_FILE,
    );
}

const RUN_FILE = "run.file";
const RUN_SH = "run.sh";

const notStarted = (why: string) => (): Promise<ShResult> =>
  awaitOnly(Promise.resolve({ state: "not-started", why }), RUN_SH);

/** Where `run.sh` runs: the run's tree, its time limit, and whether the host is allowed. */
export interface ShPlace {
  readonly cwd: string;
  readonly timeoutMs: number;
  readonly hostAllowed: boolean;
}

/** `run.sh` inside the trial's sandbox. */
function confinedSh(
  ex: TrialExecution & { readonly kind: "confined" },
  at: ShPlace,
): (command: string) => Promise<ShResult> {
  return (command) => {
    const request = confinedShellRequest(command, {
      ex,
      mounts: [{ path: at.cwd, mode: "rw" }],
      cwd: at.cwd,
      env: undefined,
      timeoutMs: at.timeoutMs,
    });
    return awaitOnly(
      ex.confiner.run(request).then((r) => shResultOfConfined(r, at.timeoutMs)),
      RUN_SH,
    );
  };
}

/** `run.sh` on the host, which the eval allowed. */
const hostShOf =
  (m: KitRunMachine, at: ShPlace) =>
  (command: string): Promise<ShResult> =>
    awaitOnly(
      m.hostSh(command, at).then((r) => shResultOfSpawn(r, at.timeoutMs)),
      RUN_SH,
    );

/** `run.sh` where the agent ran: its sandbox, the host when allowed, or nowhere. */
export function shOf(
  m: KitRunMachine,
  ex: TrialExecution,
  at: ShPlace,
): (command: string) => Promise<ShResult> {
  switch (ex.kind) {
    case "confined":
      return confinedSh(ex, at);
    case "host":
      return at.hostAllowed
        ? hostShOf(m, at)
        : notStarted(hostShRefusal("this trial ran without a sandbox"));
    /* v8 ignore next 2 -- probePlan refuses every docker env, so no run is placed in a container */
    case "container":
      return notStarted("a container run's check would run outside it");
  }
}

/** Remove every file under one of `roots` from `files`. */
function removeUnder(
  // eslint-disable-next-line functional/prefer-immutable-types -- the memory machine's own store, removed from in place.
  files: Map<string, string>,
  roots: readonly (string | undefined)[],
): void {
  const under = (f: string) =>
    roots.some((r) => r !== undefined && (f === r || f.startsWith(`${r}/`)));
  // eslint-disable-next-line functional/immutable-data -- the memory machine's store is its disk.
  [...files.keys()].filter(under).forEach((f) => files.delete(f));
}

/** A file in memory as the machine reads it. */
const fileOf = (text: string | undefined): MachineFile =>
  text === undefined ? { state: "absent" } : { state: "present", text };

/** The memory store as the hook scan reads a disk: a path, its text, a directory's names. */
function memoryHookReads(files: ReadonlyMap<string, string>): HookReads {
  const under = (dir: string): readonly string[] =>
    [...files.keys()]
      .filter((f) => f.startsWith(`${dir}/`))
      .map((f) => f.slice(dir.length + 1));
  return {
    exists: (path) => files.has(path) || under(path).length > 0,
    read: (path) => files.get(path) ?? "",
    list: (dir) => [
      ...new Set(under(dir).map((rel) => rel.split("/").at(0) ?? rel)),
    ],
  };
}

/** The memory store's files under `dir`, by their path relative to it. */
const memoryTextFiles = (
  files: ReadonlyMap<string, string>,
  dir: string,
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    [...files]
      .filter(([f]) => f.startsWith(`${dir}/`))
      .map(([f, text]) => [f.slice(dir.length + 1), text]),
  );

const RUNS_NOTHING = {
  status: null,
  signal: null,
  stdout: "",
  error: { message: "a memory machine runs nothing" },
} as const;

/**
 * A machine whose one tree is files in memory: a run that writes nothing to
 * disk and runs nothing on the host, for a conformance check and a test.
 */
export function memoryMachine(): KitRunMachine {
  const files = new Map<string, string>();
  return {
    tree: () => "/memory/run",
    makeDir: () => undefined,
    writeFile: (path, text) => {
      // eslint-disable-next-line functional/immutable-data -- the memory machine's store is its disk.
      files.set(path, text);
    },
    readFile: (path) => fileOf(files.get(path)),
    remove: (paths) => {
      removeUnder(files, paths);
    },
    hostSh: () => Promise.resolve(RUNS_NOTHING),
    copyProject: undefined,
    workspace: undefined,
    hookReads: () => memoryHookReads(files),
    textFiles: (dir) => memoryTextFiles(files, dir),
    view: (dir) => mapView(memoryTextFiles(files, dir), dir),
  };
}
