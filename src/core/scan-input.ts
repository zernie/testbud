/**
 * THE SCAN AS A RULE SEES IT: the half of the rule port that carries what the
 * scan loaded. `./rule.ts` is the other half (what a rule declares).
 */
import type { SkillResourceFinding } from "./skill-resources.js";
import type { AllowedToolEntry } from "./allowed-tools.js";
import type { UnresolvedImport } from "./instruction-imports.js";
import type { DeadReference } from "./instruction-references.js";
import type { DocumentedCommand } from "./documented-commands.js";
import type { HookSwitchState } from "./hook-status.js";
import type { ProjectFacts } from "./project-facts.js";
import type { Held } from "./held.js";
import type { NonEmpty } from "./harness-evidence.js";
import type { UnclaimedSurfaceFinding } from "./surface-discovery.js";
import type { SkillLack } from "./skill-load.js";
import type { SourceLocation } from "./matcher-location.js";
import type { TermVerdict } from "./vocabulary.js";
import type { FindingPlace } from "./finding.js";

/**
 * What a rule module reads off a scan — the part of the loaded harness that
 * migrated rules need, typed HERE so a rule module never imports the app's
 * `ScanReport` (`boundaries` refuses rule → app, type imports included). It
 * grows as rules migrate (testbud#390), only ever by what the loaded plugin
 * already carries, never by a field named after one rule: it carries FACTS (a
 * model a rule judges by calling core's detector), and `eslint.config.mjs`
 * lets it import types only from the model modules in `RULE_PORT_MODELS`.
 */
export interface ScanInput {
  readonly skills: readonly Held<{
    readonly name: string;
    /** Repo-relative path of the SKILL.md. */
    readonly path: string;
    /** Every bundled-resource reference in its body that is not beside it. */
    readonly resourceIssues: readonly Held<SkillResourceFinding>[];
    /** Its `allowed-tools:` entries, resolved against the harness's catalog. */
    readonly allowedTools: readonly Held<AllowedToolEntry>[];
    readonly id?: string;
    /** A header with no opening `---` line, or null. */
    readonly fenceIssue: Issue<{ readonly line: number }> | null;
    /** What the file lacks, and the harnesses that leave the skill out for it. */
    readonly leftOut: Held<{ readonly lacks: SkillLack }> | null;
  }>[];
  /** Every `@path` import a loaded instruction file names that does not resolve. */
  readonly instructionImportIssues: readonly Held<UnresolvedImport>[];
  /**
   * Every path the prose of an instruction file, skill, subagent or command
   * names that no base resolves (`deadReferences`). A thunk: the detector
   * parses every source and may walk the whole tree, so it runs only when a
   * rule that reads it is on, and at most once per scan (`./once.ts`).
   */
  readonly deadReferences: () => readonly Held<DeadReference>[];
  /**
   * The commands the code of an instruction file, skill or subagent tells the
   * agent to run, and what each directory they may run from declares (its
   * scripts, Makefile targets, project files). A thunk, like
   * `deadReferences`: it parses every source as shell.
   */
  readonly documentedCommands: () => DocumentedCommands;
  /** Every folder of skills, subagents or commands no harness of the run reads. */
  readonly unclaimedSurfaces: readonly Held<UnclaimedSurfaceFinding>[];
  /** Every hook the repository declares, whatever it runs, and whether one of its files switches it off. */
  readonly declaredHooks: readonly {
    readonly harness: { readonly name: string };
    /** Repo-relative path of the file it is declared in. */
    readonly file: string;
    readonly switched: HookSwitchState;
  }[];
  /** A path as {@link Finding.path} spells it: relative to the scanned directory. */
  readonly repoPath: (path: string) => string;
  /**
   * The same path for a finding's WORDS: relative to the directory the run was
   * started in, since a sentence is printed as it is. The two differ for a
   * plugin nested in the repository, whose `path` the printer prefixes.
   */
  readonly spokenPath: (path: string) => string;
  /** The config files with a compiled hook line that needs this file, once each. */
  readonly configsWiring: (script: string) => readonly string[];
  /** The harnesses of the run, each with how many units it loads that could leak data. */
  readonly harnesses: NonEmpty<{
    readonly name: string;
    readonly safetyUnits: number;
  }>;
  // The shared detectors' findings, as the scan carries them, each in the
  // fields its rule reads. TODO(#390): carry the model and let the rule call
  // the detector.
  readonly agents: readonly Held<
    FindingPlace & {
      readonly name: string;
      readonly toolIssues: readonly Held<ToolNameIssue>[];
      readonly disallowedToolIssues: readonly Held<Issue>[];
      readonly mcpToolIssues: readonly Held<
        Issue<{ readonly tool: string; readonly server: string }>
      >[];
    }
  >[];
  /** The files compiled hook lines need, by their full path. */
  readonly hooks: readonly Held<{
    readonly script: string;
    readonly status: "ok" | "missing" | "not-observable";
  }>[];
  readonly staleHooks: readonly Held<{
    readonly file: string;
    readonly event: string;
    readonly command: string;
    readonly ref: string;
  }>[];
  readonly hookEventIssues: readonly Held<
    ConfigIssue<{
      readonly event: string;
      readonly suggestion: string | null;
    }>
  >[];
  readonly hookBlockFindings: readonly Held<
    ConfigIssue<{
      readonly event: string;
      readonly kind: "wrong-event" | "wrong-field";
      readonly scriptPath: string | null;
    }>
  >[];
  readonly hookMatcherFindings: readonly Held<
    Issue<{
      /** What is wrong with the matcher; a kind added here needs its words in the rule. */
      readonly kind:
        | "tool-typo"
        | "invalid-regex"
        | "permission-syntax"
        | "no-tool-name"
        | "mcp-form"
        | "mcp-unlikely"
        | "mcp-narrow"
        | "mcp-misses-declared"
        | "mcp-other-name"
        | "mcp-undeclared"
        | "not-a-source";
      readonly event: string;
      readonly matcher: string;
      readonly suggestion?: string;
      readonly at: SourceLocation;
    }>
  >[];
  readonly mcpIssues: readonly Held<
    ConfigIssue<{
      readonly kind: "server" | "config-unread";
      readonly server?: string;
    }>
  >[];
  readonly mcpHookIssues: readonly Held<
    ConfigIssue<{
      readonly server: string | null;
      readonly kind: "incomplete" | "other-name" | "undeclared-server";
    }>
  >[];
  /** A subagent file with no `name` or no `description`. */
  readonly frontmatterIssues: readonly Held<
    MissingFields & {
      /** What the harness does without them. */
      readonly load: "loads" | "left-out" | "unknown";
    }
  >[];
  readonly frontmatterValueIssues: readonly Held<
    Issue<
      FindingPlace & {
        readonly field: "model" | "color";
        readonly value: string;
      }
    >
  >[];
  /**
   * A header that is not valid YAML: `dropped`, the harness reads none of its
   * fields; `loaded-lenient`, it reads them all and only other tools do not.
   */
  readonly malformedFrontmatter: readonly Held<
    Issue<FindingPlace & { readonly kind: "dropped" | "loaded-lenient" }>
  >[];
  /** A SKILL.md with no `name` or no `description`. */
  readonly skillMetaIssues: readonly Held<MissingFields>[];
  readonly pluginLayoutIssues: readonly Held<
    Issue<FindingPlace & { readonly dir: string }>
  >[];
  readonly descriptionOverlaps: readonly Held<
    Issue<{
      readonly a: string;
      readonly b: string;
      readonly paths: readonly [string, string];
      readonly ids?: readonly [string | undefined, string | undefined];
    }>
  >[];
  /** Every unit whose tools can leak data, and whether its own file asks nobody. */
  readonly trifectaFindings: readonly Held<
    FindingPlace & {
      readonly name: string;
      readonly finding: Issue<{
        readonly cause: "session" | "fence" | "unit";
        readonly unasked: boolean;
      }>;
    }
  >[];
}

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
  /** The instruction files and skills the run checks. */
  readonly instructionFiles: () => readonly InstructionText[];
  /** The documents of the folders the config names; `off` when it names none. */
  readonly docs: () =>
    | { readonly kind: "off" }
    | { readonly kind: "read"; readonly unreferenced: readonly string[] };
  /** Every testbud builder call quoted in a fenced block that does not resolve. */
  readonly quotedCalls: () => readonly (Place & {
    readonly call: string;
    readonly value: string;
    readonly why: string;
  })[];
  /** Every skill, subagent, hook and output style with no test or eval. */
  readonly untested: (o: TestDiscovery) => readonly Held<
    Place & {
      readonly surface: "skill" | "agent" | "hook" | "output-style";
    }
  >[];
  /** What is loaded at session start, against the limits and the baseline as read. */
  readonly alwaysLoaded: (o: LoadLimits) => readonly {
    readonly is: "over" | "fine" | "remind";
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

/** A file, and the line when it is known. */
interface Place {
  readonly path: string;
  readonly line?: number;
}

/** Where the tests of a surface are looked for, as the config says it. */
export interface TestDiscovery {
  readonly include?: readonly string[];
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

/** One spec. What needs it loaded or compiled is asked for, file by file. */
export interface SpecFile {
  readonly path: string;
  /** The file it compiles to, whether or not that file exists. */
  readonly target: string;
  readonly source: () => string;
  /** What compiling it again says, or null where nothing was ever compiled from it. */
  readonly compiled: () => Promise<{
    /** References that no longer resolve. */
    readonly dead: readonly string[];
    readonly overBudget: readonly string[];
  } | null>;
  /** Each pair of its rules that say nearly the same, nearest first. */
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
  readonly text: string;
  /** Whether a spec stands behind it; `owed`: none does, and one should. */
  readonly spec:
    | { readonly kind: "present" | "not-owed" }
    | { readonly kind: "owed"; readonly why: string }
    | { readonly kind: "gone"; readonly spec: string };
  /** Each testbud mark that names a linter rule, a file or a command. */
  readonly marks: () => readonly CheckedMark[];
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
}

/** What a detector says, beside the fields a rule reads. */
type Issue<T = unknown> = { readonly message: string } & T;

/** An issue in the hooks or MCP config, with the file it is written in. */
type ConfigIssue<T> = Issue<T & { readonly configFile: string }>;

type MissingFields = Issue<
  FindingPlace & { readonly missing: readonly ("name" | "description")[] }
>;

/** A tool name a subagent lists that does not reach it. */
export type ToolNameIssue = Issue<{
  readonly tool: string;
  readonly verdict: TermVerdict["kind"];
  readonly suggestion: string | null;
  readonly replacedBy?: string;
}>;

/** The commands the prose tells the agent to run, and the project they run in. */
export interface DocumentedCommands {
  readonly commands: readonly Held<DocumentedCommand>[];
  readonly project: ProjectFacts;
}
