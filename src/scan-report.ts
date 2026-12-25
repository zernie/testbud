/**
 * The report of one repository, as every harness that reads it sees it.
 *
 * A {@link HarnessScan} is what ONE harness loads. Nothing is graded or printed
 * from it: `./scan-harnesses.ts` merges the scans into a {@link ScanReport}, for
 * one harness as for several, and every scorer and renderer takes that. So a
 * second harness cannot be read and then left out of the grade.
 *
 * A finding and an inventory item each carry the names of the harnesses they
 * hold for. What cannot be one number across harnesses (an instruction budget
 * is characters for one and bytes for another) stays in that harness's
 * {@link HarnessReading}.
 */
import type { NonEmpty } from "./core/harness-evidence.js";
import type { Held } from "./core/held.js";
import type { DeadReference } from "./core/instruction-references.js";
import type { DocumentedCommands } from "./core/rule.js";
import type { ScanCounts } from "./scan-counts.js";
import type { HarnessScan, ScanAgent, ScanSkill } from "./scan.js";

/** What one harness's scan opened, as counts. */
export interface ReadCounts {
  readonly skills: number;
  readonly agents: number;
  readonly commands: number;
  readonly outputStyles: number | "not-supported";
  readonly hooks: number;
  readonly mcp: boolean;
}

/** One harness's own part of the report: what it read, in its own units. */
export type HarnessReading = Pick<
  HarnessScan,
  "instructions" | "instructionWeight" | "alwaysLoaded" | "onDemand"
> & {
  readonly name: string;
  readonly read: ReadCounts;
  /** The units its Safety charge is a share of (`gradedForSafety`). */
  readonly safetyUnits: number;
};

/** A skill several harnesses may load; each of its problems names its own. */
export type MergedSkill = Held<
  Omit<ScanSkill, "resourceIssues" | "allowedTools"> & {
    readonly resourceIssues: HeldList<ScanSkill["resourceIssues"]>;
    readonly allowedTools: HeldList<ScanSkill["allowedTools"]>;
  }
>;

/** The agent fields that list problems, each held by its own harnesses. */
export type AgentIssueField =
  | "toolIssues"
  | "mcpToolIssues"
  | "disallowedToolIssues"
  | "toolNotes";

/** A subagent several harnesses may load; each of its problems names its own. */
export type MergedAgent = Held<
  Omit<ScanAgent, AgentIssueField> & {
    readonly [K in AgentIssueField]-?: HeldList<ScanAgent[K]>;
  }
>;

/** A warning about the whole read, not one file. */
export interface ScanWarning {
  readonly message: string;
}

type ItemOf<T> = T extends string ? ScanWarning : T;

/** A scan's list, merged: each entry once, with the harnesses it holds for. */
export type HeldList<F> =
  NonNullable<F> extends readonly (infer T)[]
    ? readonly Held<ItemOf<T>>[]
    : never;

/** The fields that do not merge as a list of the same entries. */
interface Reshaped extends ScanCounts {
  readonly dir: string;
  /** Each harness the repository was read under, in name order. */
  readonly harnesses: NonEmpty<HarnessReading>;
  readonly skills: readonly MergedSkill[];
  readonly agents: readonly MergedAgent[];
  /** Lazy and computed once: see `ScanInput` in `core/rule.ts`. */
  readonly deadReferences: () => readonly Held<DeadReference>[];
  /** Lazy and computed once: see `ScanInput` in `core/rule.ts`. */
  readonly documentedCommands: () => DocumentedCommands;
  readonly mcp: boolean;
  readonly lsp: boolean;
  readonly ownTestSignal: boolean;
  readonly puritySummary: HarnessScan["puritySummary"];
  /** Entries an adapter's own source found and no harness loads; absent: none. */
  readonly notLoadedSurfaces?: HeldList<HarnessScan["notLoadedSurfaces"]>;
}

/** What a scan carries per harness, or only to be counted. */
type NotMerged = keyof HarnessReading | "counted";

/** The list fields: every other field of a scan, so a new one lands here. */
export type ListField = Exclude<keyof HarnessScan, keyof Reshaped | NotMerged>;

/**
 * The merged report. Every field of a {@link HarnessScan} is here, reshaped
 * above or a list by default, so a new field does not compile until
 * `./scan-merge.ts` says how it merges.
 */
export type ScanReport = Reshaped & {
  readonly [K in ListField]-?: HeldList<HarnessScan[K]>;
};
