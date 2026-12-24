/**
 * The agent files of a tool testbud knows by name and does not support yet:
 * where that tool keeps them, and which of them a repository has.
 *
 * It decides only what a report SAYS was not checked. Nothing here is loaded,
 * parsed or graded, so a tool is one row of data (`../unsupported-tools.ts`),
 * and the row goes when an adapter for the tool is registered.
 *
 * 🔴 NO `remeda` HERE: `../adapter-registry.ts` imports this and is on every
 * compiled hook's path (`src/hook-runtime-graph.test.ts`).
 */
import type { EvidenceReader } from "./harness-evidence.js";

/** One tool testbud does not support, and where its agent files are. */
export interface OtherTool {
  /** Its name as its maker writes it. */
  readonly name: string;
  /** Exact files, repo-relative. */
  readonly files: readonly string[];
  /** Folders, and how the name of an agent file in each ends. */
  readonly dirs: readonly { readonly dir: string; readonly suffix: string }[];
}

/** One agent file of an unsupported tool. */
export interface OtherToolFile {
  /** Repo-relative. */
  readonly path: string;
  /** {@link OtherTool.name}. */
  readonly tool: string;
}

/** The tool of `tools` that reads `path`, when one does. */
export const otherToolOf = (
  tools: readonly OtherTool[],
  path: string,
): OtherTool | undefined =>
  tools.find(
    ({ files, dirs }) =>
      files.includes(path) ||
      dirs.some((d) => path.startsWith(`${d.dir}/`) && path.endsWith(d.suffix)),
  );

/** The agent files of `tools` a repository has, tool by tool. */
export const otherToolFiles = (
  tools: readonly OtherTool[],
  { exists, listFiles = () => [] }: EvidenceReader,
): readonly OtherToolFile[] =>
  tools.flatMap(({ name: tool, files, dirs }) =>
    [
      // A path a tool reads as a file or as a folder stands for itself when no
      // file is listed inside it.
      ...files.filter(
        (path) => exists(path) && !listFiles(path).some((p) => p !== path),
      ),
      ...dirs.flatMap(({ dir, suffix }) =>
        listFiles(dir).filter((path) => path.endsWith(suffix)),
      ),
    ].map((path) => ({ path, tool })),
  );

/** The names of the tools `files` belong to, each once. */
export const toolsOf = (files: readonly OtherToolFile[]): readonly string[] => [
  ...new Set(files.map((f) => f.tool)),
];
