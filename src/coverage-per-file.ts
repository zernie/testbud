/**
 * Test coverage with each surface file counted once.
 *
 * Two harnesses can reach one skill by two paths: a link, or a copy with the
 * same bytes (`./same-file.ts`). That is one file to test, and a test found by
 * either path is a test of it. A copy that was edited is a surface of its own.
 */
import { groupBy, map, pipe, uniqueBy, values } from "remeda";

import { chosenOf, identityOf, type ListRule } from "./scan-merge-list.js";
import { type RealFiles } from "./same-file.js";
import type { CoverageTier, Surface, UntestedReport } from "./test-coverage.js";

const SURFACE: ListRule<Surface> = {
  files: (s) => [s.path],
  about: (s) => [s.kind, s.name, ...(s.id === undefined ? [] : [s.id])],
};

/** Each surface file once, by the path that names the real file if one does. */
const oncePerFile = (
  files: RealFiles,
  surfaces: readonly Surface[],
): readonly Surface[] =>
  pipe(
    surfaces,
    groupBy(identityOf(files, SURFACE)),
    values(),
    map((same) => chosenOf(files, SURFACE, same)),
  );

/** One tier's split: a file is covered when any path to it is. */
function tierPerFile(files: RealFiles, tier: CoverageTier): CoverageTier {
  const id = identityOf(files, SURFACE);
  const tested = new Set(tier.covered.map(id));
  const all = oncePerFile(files, [...tier.covered, ...tier.untested]);
  return {
    covered: all.filter((s) => tested.has(id(s))),
    untested: all.filter((s) => !tested.has(id(s))),
    decisions: uniqueBy(tier.decisions, (d) => id(d.surface)),
  };
}

/** `report`, with a file several paths lead to counted once. */
export function coveragePerFile(
  files: RealFiles,
  report: UntestedReport,
): UntestedReport {
  const union = tierPerFile(files, report);
  const exemptSurfaces = oncePerFile(files, report.exemptSurfaces);
  return {
    ...report,
    ...union,
    total: union.covered.length + union.untested.length,
    exempt: exemptSurfaces.length,
    exemptSurfaces,
    harness: tierPerFile(files, report.harness),
    evals: tierPerFile(files, report.evals),
  };
}

/**
 * Every path `report` found that leads to a surface's file, its own included.
 * Which harnesses load a file is decided by path, so a caller naming them for a
 * linked file has to ask about each one.
 */
export function pathsToFile(
  files: RealFiles,
  { covered, untested }: UntestedReport,
): (surface: Surface) => readonly string[] {
  const id = identityOf(files, SURFACE);
  const byFile = groupBy([...covered, ...untested], id);
  return (surface) => (byFile[id(surface)] ?? [surface]).map((s) => s.path);
}

/**
 * Where to put a test of a skill that exists in several copies. The finding
 * names one of them, and a tool that writes the copies deletes what it did not
 * write there, so the test belongs beside the source it copies from.
 */
export function copiesNote(
  files: RealFiles,
  untested: readonly Surface[],
): readonly string[] {
  const copied = untested.filter(
    (s) => files.paths(s.path).filter((p) => !files.linked(p)).length > 1,
  ).length;
  return copied === 0
    ? []
    : [
        `ℹ ${String(copied)} of these exist in several copies. If a tool writes them, put the test beside the source it copies from: the next sync can delete one put beside a copy.`,
      ];
}
