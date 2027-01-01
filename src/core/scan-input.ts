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
  /** Each hook line testbud did not write, or wrote and someone edited. */
  readonly handWrittenHooks: readonly Held<{
    readonly event: string;
    readonly command: string;
    readonly file: string;
  }>[];
  /** A description so long that the words that trigger the skill are buried. */
  readonly descriptionBudgetIssues: readonly Held<
    Issue<FindingPlace & { readonly name: string }>
  >[];
  /**
   * A subagent that can leak only with what it delegates to. An empty `path`:
   * two files share its name, and nothing says which of them it is.
   */
  readonly delegationRisks: readonly Held<
    FindingPlace & {
      readonly finding: { readonly name: string; readonly message: string };
    }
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
