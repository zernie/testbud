/**
 * The lists a scan's counts are counted from (`./scan-counts.ts`), merged. The
 * counts themselves are never merged: they are taken from these lists again.
 */
import type { SurfaceEntry } from "./core/surface-source.js";
import type {
  CheckedImport,
  CountedLists,
  SurfaceCoverage,
} from "./scan-counts.js";
import {
  chosenOf,
  identityOf,
  mergeList,
  sameItems,
  type FromHarness,
  type Group,
  type ListRule,
} from "./scan-merge-list.js";
import { type RealFiles } from "./same-file.js";
import { nonEmpty, type NonEmpty } from "./core/harness-evidence.js";
import { map } from "remeda";

type Lists = NonEmpty<FromHarness<CountedLists>>;

const SURFACE: ListRule<Pick<SurfaceCoverage, "kind" | "path" | "id">> = {
  files: (s) => [s.path],
  about: (s) => (s.id === undefined ? [s.kind] : [s.kind, s.id]),
};

const IMPORT: ListRule<CheckedImport> = {
  files: (i) => [i.from],
  about: (i) => [i.line, i.token, i.path],
};

const ENTRY: ListRule<SurfaceEntry> = {
  files: (e) => [e.path],
  about: (e) => (e.id === undefined ? [] : [e.id]),
};

/** One list of every harness's lists, under its harness's name. */
const each = <T>(
  lists: Lists,
  listOf: (counted: CountedLists) => readonly T[] | undefined,
): readonly FromHarness<readonly T[]>[] =>
  lists.map(({ harness, item }) => ({ harness, item: listOf(item) ?? [] }));

/**
 * A surface is covered when any harness's reading finds a test for it: the
 * group is one file, reached by several paths, and a test of a file is found
 * beside one of them.
 */
function coverageOf(
  files: RealFiles,
  group: Group<SurfaceCoverage>,
): SurfaceCoverage {
  const read = map(group, (g) => g.item);
  const tested = nonEmpty(read.filter((s) => s.evidence !== null));
  return {
    ...chosenOf(files, SURFACE, read),
    evidence:
      tested === undefined ? null : chosenOf(files, SURFACE, tested).evidence,
    harnessTested: read.some((s) => s.harnessTested),
    evaluated: read.some((s) => s.evaluated),
  };
}

/** The files a path list names, each once. */
const pathsOf = (
  files: RealFiles,
  lists: Lists,
  listOf: (counted: CountedLists) => readonly string[],
): readonly string[] =>
  mergeList(
    files,
    each(lists, (c) => listOf(c).map((path) => ({ path }))),
    ENTRY,
  ).map((p) => p.path);

/** The notes any harness's reading makes, each once; absent when none reads them. */
function notesOf(lists: Lists): CountedLists["notes"] {
  const union = <T>(
    listOf: (notes: CountedLists["notes"]) => readonly T[] | undefined,
  ): readonly T[] | undefined =>
    lists.every((l) => listOf(l.item.notes) === undefined)
      ? undefined
      : sameItems(
          each(lists, (c) => listOf(c.notes)),
          (note) => JSON.stringify(note),
        ).map(([first]) => first.item);
  return {
    staleRuns: union((n) => n.staleRuns),
    legacyCoversFiles: union((n) => n.legacyCoversFiles),
    retiredTestNames: union((n) => n.retiredTestNames),
  };
}

/** The output styles, or that no harness has any such surface. */
function stylesOf(
  files: RealFiles,
  lists: Lists,
): CountedLists["outputStyles"] {
  return lists.every((l) => l.item.outputStyles === "not-supported")
    ? "not-supported"
    : pathsOf(files, lists, (c) =>
        c.outputStyles === "not-supported" ? [] : c.outputStyles,
      );
}

/** Every harness's counted lists, as one set of lists. */
export const mergeCounted = (files: RealFiles, lists: Lists): CountedLists => ({
  commands: mergeList(
    files,
    each(lists, (c) => c.commands),
    ENTRY,
  ),
  outputStyles: stylesOf(files, lists),
  surfaces: sameItems(
    each(lists, (c) => c.surfaces),
    identityOf(files, SURFACE),
  ).map((g) => coverageOf(files, g)),
  imports: mergeList(
    files,
    each(lists, (c) => c.imports),
    IMPORT,
  ),
  notes: notesOf(lists),
});
