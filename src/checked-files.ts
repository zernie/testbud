/**
 * What a run checked and what it skipped, with the reason: the one line `audit`
 * and `lint` both end on, so a clean result says how much it covers.
 *
 * Read off the scan every check already reads, never a walk of its own. The
 * agent files of a tool testbud does not support are found in
 * `./unread-surfaces.ts`, against the one list in `./unsupported-tools.ts`.
 */
import { map, pipe, sumBy, unique, uniqueBy } from "remeda";

import type { FileView } from "./core/file-view.js";
import type {
  InstructionChain,
  InstructionViews,
} from "./core/instruction-chain.js";
import type { PluginLayout } from "./core/layout.js";
import { hookFilePaths, hookSourceOf } from "./hook-blocks.js";
import { join, relative } from "./posix-path.js";
import type { LoadedPlugin } from "./plugin-loader.js";
import { reportedSurfacePath, type SurfaceClassifier } from "./scan-core.js";
import { realFilesOf } from "./same-file.js";
import type { CountedLists } from "./scan-counts.js";
import type { ScanReport } from "./scan-report.js";

/** One agent file the scan read and checked. */
export interface CheckedFile {
  /** Relative to the scanned directory. */
  readonly path: string;
}

/** One agent file nothing was checked in, and why. */
export type SkippedFile =
  | {
      readonly path: string;
      readonly reason: "unsupported-tool";
      /** The tool that reads it, by name. */
      readonly tool: string;
    }
  /** The system refused to open it; it may be a folder. */
  | { readonly path: string; readonly reason: "unreadable" }
  /** It is in a folder no harness of the run reads. */
  | { readonly path: string; readonly reason: "unread-folder" };

/** How much of a repository's agent files a run covered. */
export interface CheckedCoverage {
  /** How many agent files were checked. */
  readonly checked: number;
  /** Each file that was not. */
  readonly skipped: readonly SkippedFile[];
}

/** What one harness's scan read, which {@link checkedFilesIn} lists by kind. */
interface ScanRead {
  readonly view: FileView;
  readonly loaded: Pick<LoadedPlugin, "files" | "sources" | "hooksFile">;
  readonly cls: SurfaceClassifier;
  readonly layout: PluginLayout;
  /** The instruction files the harness loads, imports and local ones included. */
  readonly instructions: InstructionViews;
  /** Each folder's own instruction file, loaded when the agent works there. */
  readonly folderFiles: readonly string[];
  /** Every file a hook line was read from. */
  readonly hookFiles: readonly string[];
  /** The scripts those lines run, where the scan knows them. */
  readonly hookScripts: readonly string[];
  readonly outputStyles: CountedLists["outputStyles"];
  /** Every file the scan looked for MCP servers in and found there. */
  readonly mcpFiles: readonly string[];
}

type FilesOf = (read: ScanRead) => readonly string[];

/** A layout field that names no file of its own the scan checks, and why. */
const noFiles =
  (_why: string): FilesOf =>
  () => [];

/** The files one layout field names that the repository has. */
const present =
  (
    paths: (layout: PluginLayout, view: FileView) => readonly string[],
  ): FilesOf =>
  ({ view, layout }) =>
    paths(layout, view).filter(
      (p) => view.read(join(view.root, p)).kind === "text",
    );

/** A field a list above replaced; it goes with its last reader. */
const oldField = noFiles("a list replaced it");

/** The loaded files of the kinds `is` picks, as the repository names them. */
const loadedAs =
  (is: (cls: SurfaceClassifier, key: string) => boolean): FilesOf =>
  ({ loaded: { files, sources }, cls, view }) =>
    Object.keys(files)
      .filter((key) => is(cls, key))
      .map((key) => reportedSurfacePath(key, sources[key], view.root));

/**
 * The checked files each layout field stands for. A `Record` over every field,
 * so a kind of file an adapter can newly declare does not compile until it is
 * counted here or says why there is nothing to count.
 */
const CHECKED_BY_FIELD: Readonly<Record<keyof PluginLayout, FilesOf>> = {
  name: noFiles("an identifier"),
  // Kept while the field is there: it fixes the order the files are listed in
  // for a harness whose settings were its "manifest" too.
  manifestPath: present((l) => [l.manifestPath]),
  manifests: present((l) => l.manifests.map((f) => f.path)),
  marketplaces: noFiles("nothing in it is checked"),
  hookFiles: present((l, view) =>
    (l.hookFiles ?? []).flatMap((entry) =>
      hookFilePaths(hookSourceOf(view), entry),
    ),
  ),
  settings: present((l) => l.settings?.repo.map((f) => f.path) ?? []),
  instructionFile: (read) =>
    loadedAs((_cls, key) => key === read.layout.instructionFile)(read),
  instructionChain: ({ instructions }) =>
    Object.values(instructions).flatMap(loadedPaths),
  owns: noFiles("which files say a repository is this harness's"),
  folderInstructionFiles: ({ folderFiles }) => folderFiles,
  surfaces: loadedAs((cls, key) =>
    [cls.isSkill, cls.isAgent, cls.isCommand].some((is) => is(key)),
  ),
  manifestSurfaces: noFiles("another place `surfaces` are listed"),
  lspServers: noFiles("nothing in it is checked"),
  rules: loadedAs((cls, key) => cls.isRule(key)),
  outputStyles: ({ outputStyles }) =>
    outputStyles === "not-supported" ? [] : outputStyles,
  skillDiscovery: noFiles("how skills are found"),
  experimental_redirectTargets: noFiles("how a file points at another"),
  hookScriptsDir: ({ loaded, hookFiles, hookScripts }) => [
    ...(loaded.hooksFile === undefined ? [] : [loaded.hooksFile]),
    ...hookFiles,
    ...hookScripts,
  ],
  pluginRootTokens: noFiles("path tokens"),
  projectRootTokens: noFiles("path tokens"),
  hookFailureWiring: noFiles("how a hook's failure is wired"),
  initRows: noFiles("what init writes"),
  mcpFiles: ({ mcpFiles }) => mcpFiles,
  marketplacePath: oldField,
  hooksConventionPath: oldField,
  settingsPath: oldField,
  legacySettings: oldField,
  legacySurfaces: oldField,
  userSurfaceRoot: oldField,
  rulesDir: oldField,
  settingsLocalInfix: oldField,
  pluginRootToken: oldField,
  mcpConfigFile: oldField,
  mcpFileSyntax: oldField,
  mcpManifestKey: oldField,
};

const loadedPaths = (chain: InstructionChain): readonly string[] =>
  chain.loaded.map((f) => f.path);

/** Every agent file a scan read and checked, once however many paths lead to it. */
export const checkedFilesIn = (read: ScanRead): readonly CheckedFile[] =>
  pipe(
    Object.values(CHECKED_BY_FIELD).flatMap((filesOf) => filesOf(read)),
    unique(),
    uniqueBy(realFilesOf(read.view, [read.layout]).real),
    map((path) => ({ path })),
  );

/** The files and folders of a harness the system would not open. */
export const unreadableFiles = (
  view: FileView,
  { owns }: Pick<PluginLayout, "owns">,
  { notLoaded }: Pick<LoadedPlugin, "notLoaded">,
): readonly SkippedFile[] =>
  pipe(
    [
      // The loader never gets to what is inside a folder it may not open.
      ...owns.dirs
        .map((dir) => join(view.root, dir))
        .filter((dir) => view.list(dir).kind === "unreadable"),
      ...notLoaded
        .filter((n) => n.reason.kind === "unreadable")
        .map((n) => n.path),
    ],
    unique(),
    map((path) => ({
      path: relative(view.root, path) || ".",
      reason: "unreadable",
    })),
  );

/** What of a merged report says how much it covers. */
type Covered = Pick<
  ScanReport,
  "checkedFiles" | "skippedFiles" | "unclaimedSurfaces"
>;

/** What the report covers: no harness's file counted twice, nor on both sides. */
export function checkedCoverage(r: Covered): CheckedCoverage {
  const checked = r.checkedFiles.map((f) => f.path);
  const skipped = [
    ...r.skippedFiles.map(withoutHarnesses),
    ...r.unclaimedSurfaces.flatMap((u) =>
      u.files.map((path) => ({ path, reason: "unread-folder" }) as const),
    ),
  ];
  return {
    checked: checked.length,
    skipped: skipped.filter((s) => !checked.includes(s.path)),
  };
}

/** One scanned bundle of a run, and what its paths are to the run. */
export interface BundleReport {
  readonly report: Covered;
  /** The one real path of a file the bundle names. */
  readonly real: (path: string) => string;
  /** The path the run prints for it. */
  readonly shown: (path: string) => string;
}

/**
 * What a run over several bundles covers, with the real paths of the files it
 * checked itself. Each file counts once however many paths lead to it, and one
 * on both sides was checked.
 */
export function runCoverage(
  files: readonly string[],
  bundles: readonly BundleReport[],
): CheckedCoverage {
  const checked = unique([
    ...files,
    ...bundles.flatMap(({ report, real }) =>
      report.checkedFiles.map((f) => real(f.path)),
    ),
  ]);
  const skipped = bundles.flatMap(({ report, real, shown }) =>
    checkedCoverage(report)
      .skipped.filter((s) => !checked.includes(real(s.path)))
      .map((s) => ({ ...s, path: shown(s.path) })),
  );
  return { checked: checked.length, skipped: uniqueBy(skipped, (s) => s.path) };
}

/** A skipped file as a reader of the JSON gets it. */
function withoutHarnesses(f: SkippedFile): SkippedFile {
  switch (f.reason) {
    case "unsupported-tool":
      return { path: f.path, reason: f.reason, tool: f.tool };
    case "unreadable":
    case "unread-folder":
      return { path: f.path, reason: f.reason };
  }
}

const files = (n: number): string =>
  `${String(n)} ${n === 1 ? "file" : "files"}`;

/** One reason's line: how many files, and why. */
function reasonLines(skipped: readonly SkippedFile[]): readonly string[] {
  const tools = unique(
    skipped.flatMap((s) => (s.reason === "unsupported-tool" ? [s.tool] : [])),
  );
  const count = (is: (s: SkippedFile) => boolean): number =>
    sumBy(skipped, (s) => (is(s) ? 1 : 0));
  const unreadable = count((s) => s.reason === "unreadable");
  const unread = count((s) => s.reason === "unread-folder");
  return [
    ...tools.map((tool) => {
      const n = count(
        (s) => s.reason === "unsupported-tool" && s.tool === tool,
      );
      return `  ${String(n)} ${tool} ${n === 1 ? "file" : "files"}: not supported yet`;
    }),
    ...(unreadable > 0 ? [`  ${String(unreadable)} could not be opened`] : []),
    ...(unread > 0
      ? [`  ${files(unread)}: in folders none of your agents reads`]
      : []),
  ];
}

/** `ℹ checked 3 files, skipped 5:` and a line per reason. */
export function coverageLines({
  checked,
  skipped,
}: CheckedCoverage): readonly string[] {
  const end = skipped.length > 0 ? ":" : "";
  return [
    `ℹ checked ${files(checked)}, skipped ${String(skipped.length)}${end}`,
    ...reasonLines(skipped),
  ];
}

/** The same as one markdown paragraph; nothing when every file was checked. */
export const skippedMarkdown = (
  coverage: CheckedCoverage | undefined,
): readonly string[] =>
  coverage === undefined || coverage.skipped.length === 0
    ? []
    : [
        coverageLines(coverage)
          .map((l) => l.trim())
          .join("<br>"),
        "",
      ];
