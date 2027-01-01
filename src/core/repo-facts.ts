/**
 * What a rule that is not about one plugin reads: the repository as a whole, or
 * the file an agent has just edited. Part of the rule port (`./rule.ts`).
 */
import type { Remark } from "./finding.js";
import type { Held } from "./held.js";
import type { NonEmpty } from "./harness-evidence.js";

/**
 * What a rule that runs once reads of the repository. Every field is a thunk the
 * root fills: computed when a rule that is on asks, at most once, and never for
 * a rule that is off. Each is plain data, so a rule's test hands it a literal.
 *
 * Paths are relative to the repository root. A field is a FACT any rule may
 * judge, named for what it holds; it grows as rules migrate (testbud#390).
 */
export interface RepoFacts {
  /** Each harness's instruction files that load after launch, and where it cuts them. */
  readonly loadedAfterLaunch: () => readonly LoadedAfterLaunch[];
  /** Every spec of an instruction file, skill or subagent. */
  readonly specs: () => readonly SpecFile[];
  /** The instruction files and skills the run checks, but those the asking rule is off for. */
  readonly instructionFiles: () => readonly InstructionText[];
  /** The documents of the folders the config names; `off` when it names none. */
  readonly docs: () =>
    | { readonly kind: "off" }
    | {
        readonly kind: "read";
        readonly unreferenced: readonly string[];
        /** How many documents were read, and the globs that chose them. */
        readonly total: number;
        readonly include: readonly string[];
      };
  /** The testbud builder calls quoted in fenced blocks, and those that do not resolve. */
  readonly quotedCalls: () => QuotedCalls;
  /** The config files that declare MCP servers and do not parse. */
  readonly unparsedMcpConfigs: () => readonly string[];
  /** Every skill, subagent, hook and output style with no test or eval. */
  readonly untested: (o: TestDiscovery) => UntestedSurfaces;
  /** What is loaded at session start, against the limits and the baseline as read. */
  readonly alwaysLoaded: (o: LoadLimits) => readonly {
    readonly is: "over" | "fine" | "note" | "remind";
    readonly text: string;
    readonly harnesses?: NonEmpty<string>;
  }[];
  /** The linter rules that are on, and how many of them an instruction file names. */
  readonly linterRules: () => {
    readonly enabled: number;
    readonly documented: number;
  };
  /** The share of npm scripts a spec names, or why package.json did not parse. */
  readonly scripts: () => Promise<
    { readonly percent: number } | { readonly unreadable: string }
  >;
}

/** The surfaces with no test, and what is said of the count beside them. */
export interface UntestedSurfaces {
  readonly untested: readonly Held<{
    readonly path: string;
    readonly surface: "skill" | "agent" | "hook" | "output-style";
    /** The test file to add. */
    readonly suggestedTest: string;
  }>[];
  readonly notes: readonly Remark[];
}

/** What reading the testbud calls in fenced blocks gave, and what was left out. */
export interface QuotedCalls {
  readonly filesScanned: number;
  /** Files and blocks their author marked to be left alone. */
  readonly filesIgnored: number;
  readonly blocksIgnored: number;
  /** Calls with a placeholder for a value. */
  readonly placeholders: number;
  /** Calls nothing here can check: no linter installed, no package.json. */
  readonly unverified: number;
  readonly refs: readonly unknown[];
  /** The calls that do not resolve. */
  readonly errors: readonly {
    readonly file: string;
    readonly line: number;
    readonly kind: string;
    readonly value: string;
    readonly message: string;
  }[];
}

/** Where the tests of a surface are looked for, as the config says it. */
export interface TestDiscovery {
  /** Globs of test files that count as coverage. */
  readonly include?: readonly string[];
  /**
   * Which extension the suggested test path takes, where it should not be the
   * one the repository is found to use (`core/test-file-ext.ts`).
   */
  readonly testExtension?: string;
}

/** Limits on what loads at session start that replace the harness's own. */
export interface LoadLimits {
  readonly max?: number;
  readonly limits?: {
    readonly instructions?: number;
    readonly "skill-listing"?: number;
  };
}

/** One harness's files that load after launch; no `cut`: testbud knows of none. */
export interface LoadedAfterLaunch {
  readonly harness: string;
  readonly files: readonly { readonly path: string; readonly size: number }[];
  readonly cut: {
    readonly unit: "chars" | "bytes";
    readonly limit: number;
    readonly excludeSetting: { readonly key: string; readonly file: string };
  } | null;
}

/** The compression distance under which two rules of one spec likely say the same. */
export const NEAR_DUPLICATE = 0.3;

/** One spec. What needs it loaded or compiled is asked for, file by file. */
export interface SpecFile {
  readonly path: string;
  /** The file it compiles to, whether or not that file exists. */
  readonly target: string;
  /** Whether the run is about the file it compiles to: a run can name the files it is for. */
  readonly asked: boolean;
  readonly source: () => string;
  /** What compiling it again says, or null where nothing was ever compiled from it. */
  readonly compiled: () => Promise<{
    /** References that no longer resolve. */
    readonly dead: readonly string[];
    readonly overBudget: readonly string[];
  } | null>;
  /** Each pair of its rules nearer than {@link NEAR_DUPLICATE}, nearest first. */
  readonly similarRules: () => Promise<
    readonly {
      readonly a: string;
      readonly b: string;
      readonly distance: number;
    }[]
  >;
}

/** An instruction file or a skill, its text, and what its marks point at. */
export interface InstructionText {
  readonly path: string;
  /** `other`: a subagent, or a file only the command line names. */
  readonly surface: "instruction" | "skill" | "other";
  readonly text: string;
  /** The spec its text comes from, beside it or named by its stamp; none: it is written by hand. */
  readonly compiledFrom?: string;
  /**
   * Whether a spec stands behind it. `owed`: none does, and one should; `gone`:
   * its stamp names one that is not there.
   */
  readonly spec:
    | { readonly kind: "present" | "not-owed" | "owed" }
    | { readonly kind: "gone"; readonly spec: string };
  /** Each testbud mark that names a linter rule, a file or a command. */
  readonly marks: () => readonly (CheckedMark & {
    /** What it names; null where the mark itself does not parse. */
    readonly to: "rule" | "file" | "command" | null;
  })[];
  /** Each `path.ext#symbol` mark. */
  readonly symbols: () => Promise<readonly CheckedMark[]>;
  /** Each mark that names a tool of an MCP server. */
  readonly mcpTools: () => readonly CheckedMark[];
}

/** One mark of an instruction file, and what looking at its target gave. */
export type CheckedMark = { readonly line: number; readonly names: string } & (
  | { readonly kind: "resolves" }
  | { readonly kind: "dead" | "not-checked"; readonly why: string }
);

/** A file the agent has just edited, as a rule that runs on an edit reads it. */
export interface EditedFile {
  readonly path: string;
  readonly text: string;
  /** Each `path.ext#symbol` mark in it, looked up from its own folder. */
  readonly symbols: () => Promise<readonly CheckedMark[]>;
  /** Each linter rule it names outside a mark. */
  readonly unmarked: () => readonly {
    readonly line: number;
    readonly text: string;
  }[];
}
