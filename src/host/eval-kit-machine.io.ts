/**
 * The disk side of a six-concept eval run's tree (`KitRunMachine`,
 * `src/eval-kit-tree.ts`): a throwaway directory per run, its files, the
 * project and extension copies, and `run.sh` on the host when the eval allowed it.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { makeTmpDir, removeTrees } from "../core/tmp-root.js";
import type { KitRunMachine, MachineFile } from "../core/eval-kit/machine.js";
import type { SpawnOutcome } from "../core/eval-kit/run.js";
import { snapshotExtension, snapshotProject } from "./snapshot.io.js";
import { linkSkills } from "./link-skills.io.js";
import { kitWorkspaceHost } from "./kit-workspace.io.js";
import { hookDiskOf } from "../core/file-view.js";
import { diskView } from "./disk-view.io.js";
import { runChild } from "./child-run.io.js";
import { textFilesUnder } from "./text-files.io.js";
import type { ChildRun } from "../core/child-run.js";

/** A child that did not end on its own: why, as a spawn error. */
const failed = (stdout: string, code: string, message: string) => ({
  status: null,
  signal: null,
  stdout,
  error: { code, message },
});

/** What a child ended with, as the run's `sh` reads it. */
export function outcomeOf(r: ChildRun): SpawnOutcome {
  if (r.kind === "not-started") return failed("", r.code, r.message);
  const t = r.termination;
  switch (t.kind) {
    case "exited":
      return { status: t.code, signal: null, stdout: r.stdout };
    case "signalled":
      return { status: null, signal: t.signal, stdout: r.stdout };
    case "timed-out":
      return failed(
        r.stdout,
        "ETIMEDOUT",
        `timed out after ${String(t.afterMs)}ms`,
      );
  }
}

/** The host's environment, its unset names dropped. */
const hostEnv = (): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(process.env).filter(
      (e): e is [string, string] => e[1] !== undefined,
    ),
  );

/** No file at the path, as opposed to one that is there and cannot be read. */
const NOT_THERE = new Set(["ENOENT", "ENOTDIR"]);

/** A read's error as a file: absent when nothing is there, else unreadable. */
function failedRead(e: unknown): MachineFile {
  const code: unknown = e instanceof Error ? Reflect.get(e, "code") : null;
  if (typeof code === "string" && NOT_THERE.has(code))
    return { state: "absent" };
  return {
    state: "unreadable",
    why: e instanceof Error ? e.message : String(e),
  };
}

/** `path` as read: its text, absent, or unreadable with the error's message. */
function readFile(path: string): MachineFile {
  try {
    return { state: "present", text: readFileSync(path, "utf8") };
  } catch (e) {
    return failedRead(e);
  }
}

/** The machine itself. */
export const evalKitMachine: KitRunMachine = {
  tree: () => makeTmpDir("kit-run"),
  makeDir: (dir) => {
    mkdirSync(dir, { recursive: true });
  },
  writeFile: (path, text) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  },
  readFile,
  hookReads: (dir) => hookDiskOf(diskView(dir)),
  textFiles: textFilesUnder,
  view: diskView,
  remove: (paths) => {
    removeTrees(paths); // never throws (#626)
  },
  hostSh: async (command, at) =>
    outcomeOf(
      await runChild({
        binary: "sh",
        args: ["-c", command],
        cwd: at.cwd,
        env: hostEnv(),
        timeoutMs: at.timeoutMs,
      }),
    ),
  copyProject: snapshotProject,
  copyExtension: snapshotExtension,
  linkSkills,
  workspace: kitWorkspaceHost,
};
