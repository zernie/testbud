/**
 * What a rule reads, with nothing in it: a rule's test names only the facts it
 * is about, so a new field of `ScanInput` touches this file and no test.
 */
import type { ScanInput } from "../core/rule.js";

/** One skill of {@link ScanInput} with no defect. */
export const CLEAN_SKILL: ScanInput["skills"][number] = {
  name: "clean",
  path: "skills/clean/SKILL.md",
  resourceIssues: [],
  allowedTools: [],
  fenceIssue: null,
  leftOut: null,
  harnesses: ["reads-it"],
};

/** An empty {@link ScanInput} read under one harness, with `over` in place. */
export const ruleInput = (over: Partial<ScanInput> = {}): ScanInput => ({
  skills: [],
  instructionImportIssues: [],
  deadReferences: () => [],
  documentedCommands: () => ({ commands: [], project: {} }),
  unclaimedSurfaces: [],
  declaredHooks: [],
  repoPath: (path) => path,
  spokenPath: (path) => path,
  configsWiring: () => [],
  harnesses: [{ name: "reads-it", safetyUnits: 0 }],
  agents: [],
  hooks: [],
  staleHooks: [],
  hookEventIssues: [],
  hookBlockFindings: [],
  hookMatcherFindings: [],
  mcpIssues: [],
  mcpHookIssues: [],
  frontmatterIssues: [],
  frontmatterValueIssues: [],
  malformedFrontmatter: [],
  handWrittenHooks: [],
  descriptionBudgetIssues: [],
  delegationRisks: [],
  skillMetaIssues: [],
  pluginLayoutIssues: [],
  descriptionOverlaps: [],
  trifectaFindings: [],
  ...over,
});
