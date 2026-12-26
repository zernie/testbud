/**
 * One six-concept eval run's TREE as the scorer reads it afterwards
 * (`run.file`, `run.sh`); `./eval-kit-lay.ts` lays it out from the request.
 * The machine is a port (`KitRunMachine`); the disk
 * one is `src/host/eval-kit-machine.io.ts`.
 *
 * Every path a scorer names resolves inside the run's tree, and
 * `run.sh` runs where the agent ran: the run's sandbox, the host only with the
 * eval's `unconfinedSh`, otherwise not at all (`not-started`, with the cure).
 */
import { randomUUID } from "node:crypto";
import { isAbsolute, relative, resolve, sep } from "node:path";

import {
  agentText,
  awaitOnly,
  shResultOfConfined,
  shResultOfSpawn,
  type RunFile,
  type ShResult,
} from "./core/eval-kit/run.js";
import { hostShRefusal } from "./core/sandbox-texts.js";
import type { KitRunMachine, MachineFile } from "./core/eval-kit/machine.js";
import type { HookReads } from "./core/file-view.js";
import { mapView } from "./core/map-view.js";
import type { TrialExecution } from "./eval-container.js";
import { confinedShellRequest } from "./eval-confined-attempt.js";

/** Names the eval in a refusal: the author wrote `defineEval`. */
export const KIT_CALLER = "defineEval";

export type { KitRunMachine } from "./core/eval-kit/machine.js";

/** `path` inside `root`, or a throw: a run's tree is all a scorer may read. */
function inside(root: string, path: string, what: string): string {
  const full = resolve(root, path);
  const rel = relative(root, full);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel))
    throw new Error(
      `${KIT_CALLER}: ${what} ${JSON.stringify(path)} is outside the run's tree`,
    );
  return full;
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
 * A machine whose trees are files in memory: a run that writes nothing to
 * disk and runs nothing on the host, for a conformance check and a test.
 */
export function memoryMachine(): KitRunMachine {
  const files = new Map<string, string>();
  return {
    tree: () => `/memory/${randomUUID()}`,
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
    copyExtension: undefined,
    // It copies no extension, so there is none to link skills for.
    linkSkills: () => undefined,
    workspace: undefined,
    hookReads: () => memoryHookReads(files),
    textFiles: (dir) => memoryTextFiles(files, dir),
    view: (dir) => mapView(memoryTextFiles(files, dir), dir),
  };
}
