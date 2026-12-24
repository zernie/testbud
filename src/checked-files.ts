/**
 * What a run checked and what it skipped, with the reason: the one line `audit`
 * and `lint` both end on, so a clean result says how much it covers.
 *
 * Read off the scan every check already reads, never a walk of its own. The
 * agent files of a tool testbud does not support are found in
 * `./unread-surfaces.ts`, against the one list in `./unsupported-tools.ts`.
 */
import { filter, map, pipe, sumBy, unique, uniqueBy } from "remeda";

import type { FileView } from "./core/file-view.js";
import type {
  InstructionChain,
  InstructionViews,
} from "./core/instruction-chain.js";
import type { PluginLayout } from "./core/layout.js";
import { join, relative } from "./posix-path.js";
import type { LoadedPlugin } from "./plugin-loader.js";
import { reportedSurfacePath, type SurfaceClassifier } from "./scan-core.js";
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
  /** The system refused to open it. */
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

/** What {@link checkedFilesIn} reads: one harness's load, told apart by kind. */
interface Load {
  readonly loaded: Pick<LoadedPlugin, "files" | "sources" | "hooksFile">;
  readonly cls: SurfaceClassifier;
  readonly layout: PluginLayout;
  /** The instruction files the harness loads, imports and local ones included. */
  readonly instructions: InstructionViews;
  /** Each folder's own instruction file, loaded when the agent works there. */
  readonly folderFiles: readonly string[];
}

const loadedPaths = (chain: InstructionChain): readonly string[] =>
  chain.loaded.map((f) => f.path);

/** The instruction, skill, subagent, command, rule, hook and MCP files a scan read. */
export function checkedFilesIn(
  view: FileView,
  { loaded, cls, layout, instructions, folderFiles }: Load,
): readonly CheckedFile[] {
  const isAgentFile = (key: string): boolean =>
    key === layout.instructionFile ||
    [cls.isSkill, cls.isAgent, cls.isCommand, cls.isRule].some((is) => is(key));
  const { files, sources, hooksFile } = loaded;
  const mcp = layout.mcpConfigFile;
  return pipe(
    [
      ...Object.keys(files)
        .filter(isAgentFile)
        .map((key) => reportedSurfacePath(key, sources[key], view.root)),
      ...Object.values(instructions).flatMap(loadedPaths),
      ...folderFiles,
      ...(hooksFile === undefined ? [] : [hooksFile]),
      ...(view.read(join(view.root, mcp)).kind === "text" ? [mcp] : []),
    ],
    unique(),
    map((path) => ({ path })),
  );
}

/** The files the loader found and the system would not open. */
export const unreadableFiles = (
  view: FileView,
  { notLoaded }: Pick<LoadedPlugin, "notLoaded">,
): readonly SkippedFile[] =>
  pipe(
    notLoaded,
    filter((n) => n.reason.kind === "unreadable"),
    map((n) => ({
      path: relative(view.root, n.path) || ".",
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
    ...(unreadable > 0 ? [`  ${files(unreadable)}: could not be read`] : []),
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
