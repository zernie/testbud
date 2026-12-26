/**
 * What a run checked and what it skipped (`CheckedCoverage`), in words: one
 * line per reason, for a terminal and for a pull request comment.
 */
import { sumBy, unique } from "remeda";
import {
  unknownFolderOf,
  type CheckedCoverage,
  type SkippedFile,
} from "./checked-files.js";

const files = (n: number): string =>
  `${String(n)} ${n === 1 ? "file" : "files"}`;

/** The folders no known agent reads, by name: the reader can act on a name. */
export function unknownFolderLines(
  skipped: readonly SkippedFile[],
): readonly string[] {
  const dirs = skipped.flatMap(unknownFolderOf);
  if (dirs.length === 0) return [];
  const what = dirs.length === 1 ? "it" : "them";
  return [
    `  ${files(dirs.length)} in ${unique(dirs).join(", ")}: testbud does not know which agent reads ${what}`,
  ];
}

/** One reason's line: how many files, and why. */
function reasonLines(skipped: readonly SkippedFile[]): readonly string[] {
  const tools = unique(
    skipped.flatMap((s) => (s.reason === "unsupported-tool" ? [s.tool] : [])),
  );
  const count = (is: (s: SkippedFile) => boolean): number =>
    sumBy(skipped, (s) => (is(s) ? 1 : 0));
  const unreadable = count((s) => s.reason === "unreadable");
  const unread = count(
    (s) => s.reason === "unread-folder" && s.unknownFolder === undefined,
  );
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
    ...unknownFolderLines(skipped),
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
