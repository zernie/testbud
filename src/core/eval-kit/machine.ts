/**
 * The port one six-concept eval run's tree lives on: a throwaway directory,
 * its files, a project and extensions copied in, and `run.sh` on the host where the eval
 * allowed it. The disk one is `src/host/eval-kit-machine.io.ts`; the setup
 * laid on it is `src/eval-kit-lay.ts`, a run's files and `run.sh`
 * `src/eval-kit-tree.ts`.
 */
import type { ViewOf } from "../file-view.js";
import type { WorldHost } from "../world-host.js";
import type { SpawnOutcome } from "./run.js";
import type { KitWorkspaceHost } from "./workspace.js";

/**
 * A file as the machine read it: its text, no file there, or a file it could
 * not read and why.
 */
export type MachineFile =
  | { readonly state: "present"; readonly text: string }
  | { readonly state: "absent" }
  | { readonly state: "unreadable"; readonly why: string };

/** The copy of a project named as a plugin, and where its skills are and go. */
export interface ProjectSkills {
  readonly root: string;
  /** The folder a plugin keeps its skills in, relative to `root`. */
  readonly into: string;
  /** Every folder the harness reads a project's skills from, relative to `root`. */
  readonly homes: readonly string[];
}

/** The machine one run's tree lives on. */
export interface KitRunMachine {
  /** A fresh, empty directory for one run. */
  readonly tree: () => string;
  /** Create `dir` and its parents. */
  readonly makeDir: (dir: string) => void;
  /** Write `text` at `path`, creating its parent directories. */
  readonly writeFile: (path: string, text: string) => void;
  /** `path` as read: its text, absent, or unreadable with the reason. */
  readonly readFile: (path: string) => MachineFile;
  /** Remove these trees; never throws. */
  readonly remove: (paths: readonly (string | undefined)[]) => void;
  /** Run `command` with `sh -c` on the host, in `at.cwd`, with no sandbox. */
  readonly hostSh: (
    command: string,
    at: { readonly cwd: string; readonly timeoutMs: number },
  ) => Promise<SpawnOutcome>;
  /** Copy a project directory into a run's tree; absent, a request naming one is refused. */
  readonly copyProject: WorldHost["copyProject"] | undefined;
  /** Copy an extension that lives outside the project; absent, a request naming one is refused. */
  readonly copyExtension: WorldHost["copyExtension"] | undefined;
  /** Give a project named as a plugin the skills folder a plugin has, where it has none. */
  readonly linkSkills: (at: ProjectSkills) => void;
  /** Copy a git repository's commit into a run's tree; absent, a request naming a workspace is refused. */
  readonly workspace: KitWorkspaceHost | undefined;
  /** The reads the hook scan makes of a laid project: which hooks it registers. */
  readonly hookReads: WorldHost["hookReads"];
  /** A laid directory: which skills it holds, and whether a copy holds anything. */
  readonly view: ViewOf;
  /** A laid project's files as text: what the context check expects to reach the model. */
  readonly textFiles: WorldHost["textFiles"];
}
