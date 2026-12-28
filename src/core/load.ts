/**
 * What a harness loads in one repository, as its adapter answers it:
 * `PluginLayout.experimental_load`.
 *
 * WHY A FUNCTION. Which file a harness loads often depends on the repository:
 * a root `hooks/hooks.json` runs in a plugin and is an ordinary file anywhere
 * else. A list of paths cannot say that, so core used to conclude it from the
 * list, and concluded wrong.
 *
 * TODO(#957): MCP servers are still read through the layout's list.
 */
import type {
  RepositoryInput,
  SurfaceEntry,
  SurfaceRecords,
} from "./surface-source.js";

/**
 * A kind of file a harness loads. A minor release may add one.
 *
 * @beta
 */
export type LoadKind = keyof SurfaceRecords | "hook";

/**
 * One file that registers hooks, and what it registers, as written.
 *
 * @beta
 */
export interface HookConfig {
  /** Repo-relative. */
  readonly file: string;
  readonly hooks: unknown;
}

/**
 * What one session has. A minor release may add a field.
 *
 * @beta
 */
export interface SessionLoad {
  /** Every file whose hooks run, together, each file once. */
  readonly hooks: readonly HookConfig[];
  readonly skills: readonly SurfaceEntry[];
  readonly agents: readonly SurfaceEntry[];
  readonly commands: readonly SurfaceEntry[];
}

/**
 * A file the harness could be thought to load and does not.
 *
 * @beta
 */
export interface NotLoadedFile {
  readonly surface: LoadKind;
  readonly entry: SurfaceEntry;
  /** Why the harness leaves it, as one clause. */
  readonly why: string;
}

/**
 * Two people have two sessions: `project` is the one who works in the
 * repository, `plugin` the one who installed it. Neither hides the other's.
 *
 * @beta
 */
export interface LoadAnswer {
  readonly project: SessionLoad;
  /** Absent: the repository is no plugin of this harness. */
  readonly plugin?: SessionLoad;
  /** What neither session has. */
  readonly notLoaded: readonly NotLoadedFile[];
}

/**
 * What {@link Load} is given. A minor release may add a field.
 *
 * @beta
 */
export interface LoadInput extends RepositoryInput {
  /**
   * The kinds asked about: a run that needs only the hooks asks for no skills.
   * The other fields of `listed` are empty, and of your answer not read.
   */
  readonly kinds: readonly LoadKind[];
  /**
   * The default answer: what the layout's files, its folders and the manifest
   * list. An entry you return in no session and not in `notLoaded` is dropped
   * without a word.
   */
  readonly listed: LoadAnswer;
}

/**
 * What the harness loads in a repository. Synchronous, and called more than
 * once in a run. One that throws stops the run: a guess in its place would
 * be a grade for something that may never run.
 *
 * @beta
 */
export type Load = (input: LoadInput) => LoadAnswer;
