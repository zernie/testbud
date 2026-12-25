/**
 * One skill or subagent file as several harnesses load it.
 *
 * The harnesses can judge the same file differently: one ignores a field the
 * other obeys. The merged unit keeps the worse answer for each question, and
 * each problem in it keeps the names of the harnesses it is a problem for.
 */
import { map, unique } from "remeda";

import type { NonEmpty } from "./core/harness-evidence.js";
import type { PurityLevel } from "./core/effects.js";
import {
  chosenOf,
  mergeList,
  namesOf,
  sameItems,
  identityOf,
  type FromHarness,
  type Group,
  type ListRule,
} from "./scan-merge-list.js";
import { type RealFiles } from "./same-file.js";
import type { MergedAgent, MergedSkill } from "./scan-report.js";
import type { ScanAgent, ScanSkill } from "./scan.js";

/** What a unit is found to hold: all three legs, named or inherited. */
type TrifectaFinding = NonNullable<ScanSkill["trifecta"]>;

/** A unit is its file, and its id in a file that holds several. */
const BY_FILE: ListRule<{ readonly path: string; readonly id?: string }> = {
  files: (u) => [u.path],
  about: (u) => (u.id === undefined ? [] : [u.id]),
};

/** A problem inside one unit: told apart by everything it says. */
const BY_TEXT: ListRule<object> = {
  files: () => [],
  about: (issue) => [JSON.stringify(issue)],
};

/** One list inside a unit, over the harnesses that load the unit. */
function inside<U, T extends object>(
  files: RealFiles,
  group: Group<U>,
  listOf: (unit: U) => readonly T[] | undefined,
) {
  const lists = group.map(({ harness, item }) => ({
    harness,
    item: listOf(item) ?? [],
  }));
  return mergeList<T>(files, lists, BY_TEXT);
}

const TRIFECTA_RANK = { hard: 2, advisory: 1 } as const satisfies Readonly<
  Record<TrifectaFinding["severity"], number>
>;

const WORST_TRIFECTA: ListRule<{ readonly at: TrifectaFinding | null }> = {
  files: () => [],
  about: () => [],
  rank: ({ at }) => (at === null ? 0 : TRIFECTA_RANK[at.severity]),
};

/** The most severe trifecta any of the harnesses finds in the unit. */
const worstTrifecta = (
  files: RealFiles,
  units: NonEmpty<Pick<ScanSkill, "trifecta">>,
): TrifectaFinding | null =>
  chosenOf(
    files,
    WORST_TRIFECTA,
    map(units, (u) => ({ at: u.trifecta })),
  ).at;

/** The one value every reading agrees on, or `undefined`. */
function agreed<T>(values: readonly T[]): T | undefined {
  const [first, ...others] = unique(values);
  return others.length === 0 ? first : undefined;
}

function mergedSkill(files: RealFiles, group: Group<ScanSkill>): MergedSkill {
  const read = map(group, (g) => g.item);
  return {
    ...chosenOf(files, BY_FILE, read),
    harnesses: namesOf(group),
    hasDescription: read.every((s) => s.hasDescription),
    userInvoked: read.every((s) => s.userInvoked),
    installedFrom: agreed(read.map((s) => s.installedFrom)),
    resourceIssues: inside(files, group, (s) => s.resourceIssues),
    allowedTools: inside(files, group, (s) => s.allowedTools),
    trifecta: worstTrifecta(files, read),
    fenceIssue: read.find((s) => s.fenceIssue !== null)?.fenceIssue ?? null,
  };
}

const PURITY_RANK = {
  pure: 0,
  bounded: 1,
  unrestricted: 2,
} as const satisfies Readonly<Record<PurityLevel, number>>;

/** The reading of an agent file that leaves it the most room to act. */
const WIDEST_CONTRACT: ListRule<ScanAgent> = {
  ...BY_FILE,
  rank: (a) => PURITY_RANK[a.purity],
};

function mergedAgent(files: RealFiles, group: Group<ScanAgent>): MergedAgent {
  const read = map(group, (g) => g.item);
  return {
    ...chosenOf(files, WIDEST_CONTRACT, read),
    harnesses: namesOf(group),
    toolIssues: inside(files, group, (a) => a.toolIssues),
    mcpToolIssues: inside(files, group, (a) => a.mcpToolIssues),
    disallowedToolIssues: inside(files, group, (a) => a.disallowedToolIssues),
    toolNotes: inside(files, group, (a) => a.toolNotes),
    trifecta: worstTrifecta(files, read),
  };
}

type PerHarness<T> = readonly FromHarness<readonly T[]>[];

/** Every skill file, once, as the harnesses that load it judge it. */
export const mergeSkills = (
  files: RealFiles,
  lists: PerHarness<ScanSkill>,
): readonly MergedSkill[] =>
  sameItems(lists, identityOf(files, BY_FILE)).map((g) =>
    mergedSkill(files, g),
  );

/** Every subagent file, once, as the harnesses that load it judge it. */
export const mergeAgents = (
  files: RealFiles,
  lists: PerHarness<ScanAgent>,
): readonly MergedAgent[] =>
  sameItems(lists, identityOf(files, BY_FILE)).map((g) =>
    mergedAgent(files, g),
  );
