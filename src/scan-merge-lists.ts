/**
 * The report's plain lists, each merged by its row in `./scan-merge-rules.ts`.
 *
 * Every field is written out, so the compiler refuses a list that no function
 * here merges, and one that is merged by another list's row.
 */
import type { Held } from "./core/held.js";
import {
  mergeList,
  type FromHarness,
  type ListRule,
} from "./scan-merge-list.js";
import { type RealFiles } from "./same-file.js";
import { LIST_RULES as R } from "./scan-merge-rules.js";
import type { ListField, ScanReport } from "./scan-report.js";
import type { HarnessScan } from "./scan.js";

/** One list of every scan, each still under its harness's name. */
export const each = <T>(
  scans: readonly FromHarness<HarnessScan>[],
  listOf: (scan: HarnessScan) => readonly T[] | undefined,
): readonly FromHarness<readonly T[]>[] =>
  scans.map(({ harness, item }) => ({ harness, item: listOf(item) ?? [] }));

/** Merges one list of every scan by its row. */
type Merge = <T extends object>(
  listOf: (scan: HarnessScan) => readonly T[] | undefined,
  rule: ListRule<T>,
) => readonly Held<T>[];

/** What the hook, plugin and MCP config files hold. */
const configLists = (m: Merge) => ({
  hooks: m((s) => s.hooks, R.hooks),
  hookInventory: m((s) => s.hookInventory, R.hookInventory),
  declaredHooks: m((s) => s.declaredHooks, R.declaredHooks),
  handWrittenHooks: m((s) => s.handWrittenHooks, R.handWrittenHooks),
  staleHooks: m((s) => s.staleHooks, R.staleHooks),
  hookEventIssues: m((s) => s.hookEventIssues, R.hookEventIssues),
  hookBlockFindings: m((s) => s.hookBlockFindings, R.hookBlockFindings),
  hookMatcherFindings: m((s) => s.hookMatcherFindings, R.hookMatcherFindings),
  mcpIssues: m((s) => s.mcpIssues, R.mcpIssues),
  mcpHookIssues: m((s) => s.mcpHookIssues, R.mcpHookIssues),
  pluginLayoutIssues: m((s) => s.pluginLayoutIssues, R.pluginLayoutIssues),
});

/** What is wrong inside a skill or subagent file, or between two of them. */
const unitLists = (m: Merge) => ({
  frontmatterIssues: m((s) => s.frontmatterIssues, R.frontmatterIssues),
  frontmatterValueIssues: m(
    (s) => s.frontmatterValueIssues,
    R.frontmatterValueIssues,
  ),
  malformedFrontmatter: m(
    (s) => s.malformedFrontmatter,
    R.malformedFrontmatter,
  ),
  skillMetaIssues: m((s) => s.skillMetaIssues, R.skillMetaIssues),
  skillFenceIssues: m((s) => s.skillFenceIssues, R.skillFenceIssues),
  descriptionOverlaps: m((s) => s.descriptionOverlaps, R.descriptionOverlaps),
  descriptionBudgetIssues: m(
    (s) => s.descriptionBudgetIssues,
    R.descriptionBudgetIssues,
  ),
  trifectaFindings: m((s) => s.trifectaFindings, R.trifectaFindings),
  delegationRisks: m((s) => s.delegationRisks, R.delegationRisks),
});

/** What the prose names, and what the read as a whole says. */
const proseLists = (m: Merge) => ({
  skillRefIssues: m((s) => s.skillRefIssues, R.skillRefIssues),
  instructionImportIssues: m(
    (s) => s.instructionImportIssues,
    R.instructionImportIssues,
  ),
  vocabularyNotes: m((s) => s.vocabularyNotes, R.vocabularyNotes),
  deprecatedKeyFiles: m((s) => s.deprecatedKeyFiles, R.deprecatedKeyFiles),
  notLoadedAgents: m((s) => s.notLoadedAgents, R.notLoadedAgents),
  checkedFiles: m((s) => s.checkedFiles, R.checkedFiles),
  skippedFiles: m((s) => s.skippedFiles, R.skippedFiles),
  unclaimedSurfaces: m((s) => s.unclaimedSurfaces, R.unclaimedSurfaces),
  warnings: m((s) => s.warnings.map((message) => ({ message })), R.warnings),
});

/** Every list field, merged entry by entry; no claim is checked yet. */
export function listsOf(
  files: RealFiles,
  scans: readonly FromHarness<HarnessScan>[],
): Pick<ScanReport, ListField> {
  const merge: Merge = (listOf, rule) =>
    mergeList(files, each(scans, listOf), rule);
  return { ...configLists(merge), ...unitLists(merge), ...proseLists(merge) };
}
