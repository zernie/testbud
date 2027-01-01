/**
 * Where the facts of a repository are read from. The root fills it once per
 * run: what reads the machine or runs the repository's code is a port here, so
 * a fact's test hands it a literal.
 */
import type { LoadedAtStart } from "./always-loaded-lint.js";
import type { HarnessAdapter } from "./core/adapter.js";
import type { ExcludeSet } from "./exclude.js";
import type { EnforceGate } from "./core/enforce-gate.js";
import type { FileView } from "./core/file-view.js";
import type { RepoPath } from "./core/frame.js";
import type { NonEmpty } from "./core/harness-evidence.js";
import type { PluginLayout } from "./core/layout.js";
import type { RepoFacts } from "./core/repo-facts.js";
import type { DiscoveryLayouts } from "./repository-readers.js";
import type { SpecRuns } from "./spec-files.js";
import type { TestCoverageOptions } from "./test-coverage.js";

/** One plugin the run scores, as the harnesses that read it load it. */
export interface PluginSource {
  /** Its directory, absolute. */
  readonly root: string;
  readonly layouts: DiscoveryLayouts;
  /** Files its harnesses read as documentation, relative to {@link root}. */
  readonly notLoaded: () => readonly string[];
  /** Whether a TypeScript test can run there. */
  readonly canRunTypeScript: () => boolean;
  /** `words`, naming the plugin where the run scores several. */
  readonly label: (words: string) => string;
}

/** The kinds of surface some rule asks a test of. */
export type SurfacesAsked = Required<
  Pick<TestCoverageOptions, "skills" | "agents" | "hooks" | "outputStyles">
>;

export interface RepoSource {
  /** The repository, from its root. */
  readonly view: FileView;
  /** The harnesses the run reads it as. */
  readonly harnesses: NonEmpty<HarnessAdapter>;
  /** What the config leaves out. */
  readonly excludes: ExcludeSet;
  /** The folder the run was pointed at; `.` is the whole repository. */
  readonly scope: RepoPath;
  /** The instruction files the run was asked about; null: every one. */
  readonly named: readonly string[] | null;
  /** The instruction files and skills the run checks, each from the root. */
  readonly instructionFiles: readonly string[];
  /** Whether a hand-written instruction file is one `init` writes a spec for. */
  readonly owesSpec: (path: string, text: string) => boolean;
  /** Whether a linter rule exists and is on, as the linter itself says it. */
  readonly linterRule: (name: string) => EnforceGate;
  /** What is loaded at session start, and the baseline it is compared with. */
  readonly loadedAtStart: LoadedAtStart;
  /** The plugins the run scores, the repository itself first. */
  readonly plugins: readonly PluginSource[];
  readonly surfaces: SurfacesAsked;
  /** The harnesses testbud knows, whether or not the run reads the repository as one. */
  readonly known: readonly HarnessAdapter[];
  /** The folders of documents the config names; none: nobody asked. */
  readonly docs: Readonly<{ include?: readonly string[] }> | undefined;
  /** The testbud calls quoted in fenced blocks, checked against the linters. */
  readonly quotedCalls: RepoFacts["quotedCalls"];
  /** The linter rules that are on, and how many of them an instruction file names. */
  readonly linterRules: RepoFacts["linterRules"];
  /** Runs a spec: only the root may execute the repository's code. */
  readonly runs: SpecRuns;
  /** Each folder's own instruction file, path to text. */
  readonly folderFiles: (
    layout: PluginLayout,
  ) => Readonly<Record<string, string>>;
}
