/**
 * Where the facts of a repository are read from. The root fills it once per
 * run: what reads the machine or runs the repository's code is a port here, so
 * a fact's test hands it a literal.
 */
import type { HarnessAdapter } from "./core/adapter.js";
import type { ExcludeSet } from "./exclude.js";
import type { FileView } from "./core/file-view.js";
import type { RepoPath } from "./core/frame.js";
import type { NonEmpty } from "./core/harness-evidence.js";
import type { PluginLayout } from "./core/layout.js";

export interface RepoSource {
  /** The repository, from its root. */
  readonly view: FileView;
  /** The harnesses the run reads it as. */
  readonly harnesses: NonEmpty<HarnessAdapter>;
  /** What the config leaves out. */
  readonly excludes: ExcludeSet;
  /** The folder the run was pointed at; `.` is the whole repository. */
  readonly scope: RepoPath;
  /** Each folder's own instruction file, path to text. */
  readonly folderFiles: (
    layout: PluginLayout,
  ) => Readonly<Record<string, string>>;
}
