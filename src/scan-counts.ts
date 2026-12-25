/**
 * The counts a scan reports, and the lists they are counted FROM.
 *
 * A repository two harnesses read is scanned once per harness and the scans are
 * merged (`./scan-merge.ts`). A count cannot be merged: two skills under each
 * harness are two, three or four skills, depending on which files are the same.
 * So a scan carries the lists, and every count is computed here, from one
 * harness's lists or from the merged ones, by the same function.
 */
import { filter, map, pipe } from "remeda";

import {
  countEvidence,
  type CoverageEvidence,
  type EvidenceCounts,
} from "./coverage-evidence.js";
import type { SurfaceEntry } from "./core/surface-source.js";
import type { NamedImport } from "./core/instruction-chain.js";
import {
  coverageCaveats,
  type CoverageNotes,
  type Surface,
  type SurfaceKind,
  type UntestedReport,
} from "./test-coverage.js";

/** One surface a test could cover, and which tiers cover it. */
export interface SurfaceCoverage {
  readonly kind: SurfaceKind;
  readonly path: string;
  /** Which entry of `path` this is, when one file holds several. */
  readonly id?: string;
  /** What decided it is covered, or `null` when neither tier covers it. */
  readonly evidence: CoverageEvidence | null;
  /** A deterministic harness test covers it. */
  readonly harnessTested: boolean;
  /** A real-model eval covers it. */
  readonly evaluated: boolean;
}

/** An `@path` import the committed instruction files name, resolved or not. */
export type CheckedImport = Pick<
  NamedImport,
  "from" | "line" | "token" | "path"
>;

/** The lists a scan's counts are counted from. */
export interface CountedLists {
  readonly commands: readonly SurfaceEntry[];
  /** `"not-supported"` when the harness has no output styles. */
  readonly outputStyles: readonly string[] | "not-supported";
  readonly surfaces: readonly SurfaceCoverage[];
  readonly imports: readonly CheckedImport[];
  /** What qualifies the coverage counts; empty when the reading omits it. */
  readonly notes: CoverageNotes;
}

/** Every count a scan report prints that is not the length of a list in it. */
export interface ScanCounts {
  readonly commands: number;
  readonly outputStyles: number | "not-supported";
  readonly instructionImportsChecked: number;
  readonly untested: number;
  readonly untestedHarness: number;
  readonly unevaluated: number;
  readonly evaluable: number;
  readonly coverageEvidence: EvidenceCounts;
  readonly coverageCaveats?: readonly string[];
}

const identityOf = (s: Pick<Surface, "kind" | "path" | "id">): string =>
  `${s.kind} ${s.path} ${s.id ?? ""}`;

/** Each surface of a coverage report with what covers it, in report order. */
export function surfacesOf(
  report: Pick<
    UntestedReport,
    "covered" | "untested" | "decisions" | "harness" | "evals"
  >,
): readonly SurfaceCoverage[] {
  const evidence = new Map(
    report.decisions.map((d) => [identityOf(d.surface), d.evidence]),
  );
  const byHarness = new Set(report.harness.covered.map(identityOf));
  const byEval = new Set(report.evals.covered.map(identityOf));
  return [...report.covered, ...report.untested].map((s) => ({
    kind: s.kind,
    path: s.path,
    ...(s.id === undefined ? {} : { id: s.id }),
    evidence: evidence.get(identityOf(s)) ?? null,
    harnessTested: byHarness.has(identityOf(s)),
    evaluated: byEval.has(identityOf(s)),
  }));
}

/**
 * The output styles of a coverage report, exempt ones included: the marker
 * waives the test, not the style, and a style-only repository with an exempt
 * style is not an empty machine.
 */
export function outputStylesOf(
  layouts: readonly { readonly outputStyles?: unknown }[],
  report: Pick<UntestedReport, "covered" | "untested" | "exemptSurfaces">,
): CountedLists["outputStyles"] {
  const surfaces = [
    ...report.covered,
    ...report.untested,
    ...report.exemptSurfaces,
  ];
  return layouts.every((l) => l.outputStyles === undefined)
    ? "not-supported"
    : pipe(
        surfaces,
        filter((s) => s.kind === "output-style"),
        map((s) => s.path),
      );
}

/** Every count, from the lists. */
export function countsOf(lists: CountedLists): ScanCounts {
  const { surfaces, outputStyles } = lists;
  const caveats = coverageCaveats(lists.notes);
  return {
    commands: lists.commands.length,
    outputStyles:
      outputStyles === "not-supported" ? outputStyles : outputStyles.length,
    instructionImportsChecked: lists.imports.length,
    untested: surfaces.filter((s) => s.evidence === null).length,
    untestedHarness: surfaces.filter((s) => !s.harnessTested).length,
    unevaluated: surfaces.filter((s) => !s.evaluated).length,
    evaluable: surfaces.length,
    coverageEvidence: countEvidence(
      surfaces.flatMap(({ evidence }) =>
        evidence === null ? [] : [{ evidence }],
      ),
    ),
    ...(caveats.length > 0 ? { coverageCaveats: caveats } : {}),
  };
}
