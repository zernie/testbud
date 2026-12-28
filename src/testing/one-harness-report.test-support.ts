/**
 * A hand-built report of a repository one harness reads: the fields a test
 * cares about, merged the way a real scan is. Test data, kept in one place so
 * every scorer and renderer test starts from the same clean report; nothing in
 * the library imports it.
 */
import { map, pick } from "remeda";

import type { NonEmpty } from "../core/harness-evidence.js";
import { countEvidence } from "../coverage-evidence.js";
import type { RealFiles } from "../same-file.js";
import { mergeScans } from "../scan-merge.js";
import type { HarnessScan, ScanReport } from "../scan.js";

/** The harness the hand-built scan is read under. */
export const FIXTURE_HARNESS = "fixture-harness";

/** Every path is the file it names: a hand-built scan has no disk. */
const AS_WRITTEN: RealFiles = {
  real: String,
  linked: () => false,
  paths: (path) => [path],
};

/** A scan that found nothing, wrong or otherwise. */
const CLEAN_SCAN: HarnessScan = {
  dir: "/x",
  counted: {
    commands: [],
    outputStyles: "not-supported",
    surfaces: [],
    imports: [],
    notes: {},
  },
  instructions: null,
  instructionWeight: null,
  skills: [],
  agents: [],
  hooks: [],
  hookInventory: [],
  declaredHooks: [],
  handWrittenHooks: [],
  staleHooks: [],
  commands: 0,
  outputStyles: "not-supported",
  mcp: false,
  hookEventIssues: [],
  frontmatterIssues: [],
  frontmatterValueIssues: [],
  skillMetaIssues: [],
  mcpIssues: [],
  mcpHookIssues: [],
  descriptionOverlaps: [],
  descriptionBudgetIssues: [],
  trifectaFindings: [],
  skillFenceIssues: [],
  instructionImportIssues: [],
  instructionImportsChecked: 0,
  deadReferences: () => [],
  documentedCommands: () => ({ commands: [], project: {} }),
  pluginLayoutIssues: [],
  unclaimedSurfaces: [],
  checkedFiles: [],
  skippedFiles: [],
  delegationRisks: [],
  hookBlockFindings: [],
  hookMatcherFindings: [],
  malformedFrontmatter: [],
  warnings: [],
  untested: 0,
  untestedHarness: 0,
  unevaluated: 0,
  evaluable: 0,
  coverageEvidence: countEvidence([]),
  puritySummary: { pure: 0, bounded: 0, unrestricted: 0 },
};

/** The fields a merge counts from the lists, which a test sets directly. */
const COUNTED = [
  "commands",
  "outputStyles",
  "instructionImportsChecked",
  "untested",
  "untestedHarness",
  "unevaluated",
  "evaluable",
  "coverageEvidence",
  "coverageCaveats",
  "puritySummary",
] as const satisfies readonly (keyof HarnessScan & keyof ScanReport)[];

/** The merged report of hand-built scans, each a harness and its fields. */
export const mergedReport = (
  scans: NonEmpty<readonly [harness: string, fields: Partial<HarnessScan>]>,
): ScanReport =>
  mergeScans(
    AS_WRITTEN,
    map(scans, ([harness, fields]) => ({
      harness,
      item: { ...CLEAN_SCAN, ...fields },
    })),
  );

/** The merged report of one harness's scan with these fields. */
export const oneHarnessReport = (
  over: Partial<HarnessScan> = {},
): ScanReport => ({
  ...mergedReport([[FIXTURE_HARNESS, over]]),
  ...pick({ ...CLEAN_SCAN, ...over }, COUNTED),
});
