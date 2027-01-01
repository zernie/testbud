/**
 * `testbud audit <dir>` — point testbud at any plugin/repo and see what it ships
 * and what's broken, with **no model and no API key**.
 *
 * This is the deterministic substrate under the plugin/skill leaderboard
 * (research/divergent-bets.md #9) and the harness-aware scan
 * (research/agent-supply-chain-security.md #1): it re-aims the machinery that
 * already exists — `loadPlugin` (surfaces + dangling-ref/MCP/empty-machine
 * warnings), `parseAgentTools` (the declared tool contract), and
 * `findUntestedSurfaces` — into one read-only report. Behavioral checks that
 * need to RUN the plugin (observed egress under the sandbox, real trigger-rate)
 * stack on top later; this core stays pure so it runs anywhere in CI for free.
 */

import { hookByHandMessage, type HookByHand } from "./core/hook-by-hand.js";
import { groupBy, pick, pickBy, unique, uniqueBy } from "remeda";

import type { NotLoadedSurface } from "./core/read-surface.js";
import { loadedFiles, readSurfaces, sessionSkills } from "./read-surfaces.js";

import { heldLabel, linesPerHarness } from "./held-label.js";
import { uncheckedHooks } from "./audit-wiring-claim.js";
import {
  checkedCoverage,
  checkedFilesIn,
  unreadableFiles,
  type CheckedFile,
  type SkippedFile,
} from "./checked-files.js";
import { coverageLines } from "./coverage-lines.js";
import {
  instructionSpecState,
  type InstructionSpecState,
} from "./core/integrity-header.js";
import {
  instructionKindOf,
  loaderOf,
  type InstructionKind,
  type KindContext,
} from "./core/instruction-kind.js";
import { dirname, join, relative, resolve } from "node:path";

// The COMPOSITION-ROOT loader, not the `testbud/harness/claude-code` wrapper: this
// module always passes a layout explicitly (it never wanted the wrapper's
// Claude Code default), and only the generic one takes the `ExcludeSet` that
// makes `.testbudrc.json#exclude` reach surface discovery.
import { notLoadedLines, notLoadedNote } from "./not-loaded-lines.js";
import { describeNotLoaded, loadForScan } from "./plugin-loader.js";
import {
  hookDiskOf,
  isDirectoryIn,
  listingOf,
  type FileView,
  type HookReads,
} from "./core/file-view.js";
import {
  diskHookInventory,
  diskHookScan,
  type DependencyFiles,
} from "./hook-inventory.js";
import { declaredHooksIn, hookBlocksOf } from "./hook-blocks.js";
// 🔴 THIS MODULE NO LONGER IMPORTS AN ADAPTER, and that is the point of the
// change rather than tidiness. It is listed as a harness-agnostic detector and
// it used to import `claudeCodeLayout` + `claudeCodeDialect` to DEFAULT five
// parameters with. Neither of the other two fences could see it —
// `boundaries/dependencies` deliberately leaves this file unclassified, and the
// CC-literal rule's `\.claude` needs the dot while this path spells
// `/claude-code/` — so it took a third rule to find, and two per-line disables
// to live with. The default belongs to the CALLER: the CLI already resolves an
// adapter before every one of these calls, and passing it is what removes the
// import rather than hiding it.
import {
  chargedAt,
  hardToPick,
  isEmptyMachine,
  isTrifecta,
  reportedTrifecta,
  trifectaRule,
} from "./score-report.js";
import { pluralizeLabel } from "./score-core.js";
import { groupFindings, namesLine } from "./core/finding-groups.js";
import { rulePage } from "./core/rule-page.js";
import { groupBlock, plain, type Paint } from "./term-render.js";
import { brokenSkillRefs, formatSkillRefIssue } from "./skill-refs.js";
import type { PluginLayout } from "./core/layout.js";
import type { NotLoadedFile } from "./core/load.js";
import type { AgentLoad } from "./core/agent-files.js";
import { strandedIn } from "./manifest-folder.js";
import { declaredMcpNames } from "./mcp-around.js";
import { excludedBy, type ExcludeSet } from "./exclude.js";
import { once } from "./core/once.js";
import {
  switchedOffCount,
  switchedOffHooks,
  switchedOffReason,
} from "./core/switched-off-hooks.js";
import { hasInlineRules } from "./core/inline.js";
import {
  deadReferences,
  type DeadReference,
} from "./core/instruction-references.js";
import {
  documentedCommands,
  type DocumentedCommand,
} from "./core/documented-commands.js";
import { projectFactsOf, type ProjectFacts } from "./core/project-facts.js";
import { isJudgedTool } from "./core/command-resolves.js";
import {
  referenceSources,
  type ReferenceSourceInput,
  isNotOwn,
} from "./reference-sources.js";
import type { DeprecatedKeyFilesFinding } from "./deprecated-key-files.js";
import {
  KEYFILES_DOCS_URL,
  instructionFileOfSpec,
  keyFilesCost,
  keyFilesFix,
} from "./core/keyfiles.js";
import type { HookAnswerReader } from "./core/hook-answer-effect.js";
import type { HarnessDialect } from "./core/dialect.js";
import type { ForkReading, SkillFileOnDisk } from "./core/skill-fence.js";
import type { ToolIssue } from "./core/tool-contract.js";
import {
  verifyHookEvents,
  scoredIssues,
  type HookEventIssue,
} from "./core/hook-events.js";
import {
  unreadConfigIssue,
  serverIssues,
  type McpIssue,
} from "./core/mcp-config.js";
import {
  declaredMcpServers,
  hidesServers,
  type McpServerSources,
} from "./mcp-sources.js";
import {
  normalizeHooks,
  hookEventNames,
  type HookBlock,
} from "./core/hook-normalize.js";
import type { DescriptionOverlap } from "./core/description-overlap.js";
import type { DescriptionBudgetIssue } from "./core/skill-description-budget.js";
import type { McpToolIssue } from "./core/mcp-tool.js";
import { verifyMcpHookTargets, type McpHookIssue } from "./core/mcp-hook.js";
import {
  conflictedHarnessConfigs,
  mergeConflictWarning,
} from "./core/merge-conflict.js";
import type { TrifectaFinding } from "./core/lethal-trifecta.js";
import {
  unregisteredAgentFiles,
  withoutAgents,
  type UnregisteredAgentFile,
} from "./unregistered-agents.js";
import type { StampCheck, StampReading } from "./core/compiled-stamp.js";
import { sha256short } from "./core/hash.js";
import type { SkillResourceFinding } from "./core/skill-resources.js";
import type { AllowedToolEntry } from "./core/allowed-tools.js";
import {
  instructionViews,
  type InstructionChain,
} from "./core/instruction-chain.js";
import { installedPackageOf } from "./core/installed-package.js";
import {
  onDemandEntries,
  checkOnDemandFiles,
  formatOnDemandOver,
  type OnDemandCheck,
} from "./core/on-demand-limits.js";
import {
  type ImportTree,
  unresolvedImports,
  type DirListing,
  type UnresolvedImport,
} from "./core/instruction-imports.js";
import { LACK_TEXT, type SkillLeftOut } from "./core/skill-load.js";
import type { SkillFenceFinding } from "./core/skill-missing-fence.js";
import {
  pluginDirLayoutIssues,
  type PluginLayoutFinding,
} from "./core/plugin-dir-layout.js";
import type {
  DeclaredRootScope,
  UnclaimedSurfaceFinding,
} from "./core/surface-discovery.js";
import { unreadFilesIn } from "./unread-surfaces.js";
import {
  boundedInstructionFiles,
  alwaysLoadedFiles,
} from "./surface-discovery-fs.js";
import type { DelegationTrifectaFinding } from "./core/delegation-trifecta.js";
import {
  hookBlockIssues,
  type HookBlockFinding,
} from "./core/hook-block-ineffective.js";
import {
  hookMatcherIssues,
  type HookMatcherFinding,
} from "./core/hook-matcher.js";
import {
  matcherLocation,
  type SourceLocation,
} from "./core/matcher-location.js";
import { findUntestedSurfaces, type RunRecords } from "./test-coverage.js";
import {
  countsOf,
  outputStylesOf,
  surfacesOf,
  type CountedLists,
} from "./scan-counts.js";
import {
  formatEvidence,
  unmeasuredHookLines,
  unmeasuredHooksNote,
  type EvidenceCounts,
} from "./coverage-evidence.js";
import type { PurityLevel, EffectSurface } from "./core/effects.js";
import {
  scanAgents,
  scanSkills,
  skillRefSources,
  scanHookScripts,
  type HookInventory,
  type HookLine,
  frontmatterIssuesFor,
  frontmatterValueIssuesFor,
  skillMetaIssuesFor,
  malformedFrontmatterFor,
  descriptionOverlapsFor,
  descriptionBudgetFor,
  collectSurfaceFindings,
  collectDelegationTrifecta,
  collectHookBlockEntries,
  collectHookMatchers,
  summarizePurity,
  detectOwnTestSignal,
  remapFindingPaths,
  collectVocabularyNotes,
  type StaleHook,
} from "./scan-core.js";
import {
  weighInstructions,
  type InstructionWeight,
  type WeighedFile,
} from "./core/instruction-weight.js";
import {
  committedSettings,
  weighAlwaysLoaded,
  type AlwaysLoadedContext,
  type LoadedPart,
} from "./core/always-loaded.js";
import {
  checkAlwaysLoadedLimits,
  describeBuiltIn,
  describeCrowded,
  describeOver,
} from "./core/always-loaded-limits.js";
import {
  blockIneffectiveEventsOf,
  permissionDecisionEventsOf,
} from "./core/event-capability.js";
import type {
  FilteredScan,
  NotCounted,
  RuleResult,
  UngradedGroup,
} from "./core/apply-rules.js";
import { findingText } from "./core/finding.js";
import type { AnyFinding } from "./core/rule.js";
import type { Held } from "./core/held.js";
import type {
  HarnessReading,
  MergedAgent,
  MergedSkill,
  ScanReport,
} from "./scan-report.js";

// Re-export the pure detectors (and their public types: SurfaceClassifier,
// SkillScanContext, hookByHandMessage, ...) that
// moved to the node-free `./scan-core.js`, so every existing consumer of
// `./scan.js` is unchanged — one detector, no drift.
export * from "./scan-core.js";
export type * from "./scan-report.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ScanSkill {
  readonly name: string;
  /** Which entry of `path` this is, when one file holds several. */
  readonly id?: string;
  readonly path: string;
  /** Its description is 20 characters or longer: shown when not, never charged. */
  readonly hasDescription: boolean;
  /**
   * What its file lacks, when the harness leaves the skill out of the model's
   * list for that; `null` for a skill the harness lists, or testbud cannot
   * tell. Computed by `skillLeftOut()` from the dialect's own rules.
   */
  readonly leftOut: SkillLeftOut | null;
  /**
   * The skill's effective description (frontmatter `description`, else the first
   * body paragraph — the same text the selector keys on), trimmed; `undefined`
   * when neither exists. Feeds the model trigger tier's auto-generated probes.
   */
  readonly description?: string;
  readonly userInvoked: boolean;
  /**
   * The installed package this skill comes from (a `node_modules` link `init`
   * made), absent for the repo's own skill. Such a skill is left out of the
   * Safety ring: its package grades it (#752).
   */
  readonly installedFrom?: string;
  /**
   * SKILL.md body references to a bundled file (`scripts/`/`references/`/`assets/`
   * or a relative markdown link with an extension) that don't resolve on disk
   * under the skill dir, each tagged `missing` or `repo-root-only`. Computed by
   * `skillResourceIssues()` (one detector, no drift); the rule module that
   * reports them (`src/rules/`) reads them through core's `ScanInput`.
   */
  readonly resourceIssues: readonly SkillResourceFinding[];
  /**
   * Its `allowed-tools:` entries, each resolved against the scanning adapter's
   * tool catalog (`resolveAllowedTools()`); empty where the harness does not
   * read the key. A fact, not a verdict: checks judge it.
   */
  readonly allowedTools: readonly AllowedToolEntry[];
  /**
   * Lethal-trifecta finding when a MODEL-INVOCABLE skill's `disallowed-tools:`
   * fence leaves all three legs standing (read-private + ingest-untrusted +
   * exfiltrate), else null. Computed by `skillTrifectaIssue()` — NOT bounded by
   * `allowed-tools:`, which is a pre-approval (measured 2026-08-11; see
   * `src/core/lethal-trifecta.ts`); that field only decides whether the skill
   * ADDS a leg tool itself. `fence` says whether the skill declared no fence
   * (`"none"`) or one that closes no leg (`"ineffective"`); `cause` says whether
   * the skill's own file or the session it inherits supplies the legs — only
   * the latter is reported once for the whole surface. A user-invoked skill is
   * excluded (it can't be selected by attacker content).
   */
  readonly trifecta: TrifectaFinding | null;
  /**
   * Set when the SKILL.md opens with frontmatter-looking keys (`name:`, …) but
   * has NO opening `---` fence, so the whole file loads as body and none of
   * the fields apply. Computed by `skillMissingFence()` (one detector, no
   * drift); whether the model still hears of the skill is `leftOut`.
   */
  readonly fenceIssue: SkillFenceFinding | null;
  /**
   * What testbud's own stamp says about this file, when it is a compiled one:
   * whether it was hand-edited since compile, and whether the author's
   * `dangerously-unrestricted` opt-out is honoured. Absent for an unstamped
   * file, and wherever the host has no hash to judge a stamp with (the browser
   * twin) — there no opt-out is honoured.
   */
  readonly stamp?: StampReading;
}

export interface ScanAgent {
  readonly name: string;
  /** Which entry of `path` this is, when one file holds several. */
  readonly id?: string;
  readonly path: string;
  /** Declared tool contract, or null when the agent ships no `tools:` (inherits all). */
  readonly tools: readonly string[] | null;
  /** Contract entries that don't resolve to a real built-in / MCP tool (typo, never-available). */
  readonly toolIssues: readonly ToolIssue[];
  /** MCP tool entries naming a server the plugin doesn't declare (can't resolve). */
  readonly mcpToolIssues: readonly McpToolIssue[];
  /**
   * ADVISORY tool findings — a real tool withheld only under a condition testbud
   * cannot see, or a name not in its capture. Surfaced via `vocabularyNotes`,
   * never scored. Optional: absence is not a claim of zero.
   */
  readonly toolNotes?: readonly ToolIssue[];
  /** `disallowedTools:` block-list entries that are typos of a real tool (block nothing). */
  readonly disallowedToolIssues: readonly ToolIssue[];
  /**
   * Static effect-surface purity of the agent's declared tool contract.
   * - `"pure"` — no side-effecting tools (read-only, deterministically testable).
   * - `"bounded"` — has side-effecting tools (Edit/Write/…) but no Bash or unknown.
   * - `"unrestricted"` — has Bash, any MCP/unknown tool, or inherits-all (no contract).
   * Computed by `effectSurface()` from `src/core/effects.ts` — one detector, no drift.
   */
  readonly purity: PurityLevel;
  /**
   * The three tool buckets from `effectSurface()`: read-only, side-effecting, and
   * unknown-effect (MCP or unrecognized) tool names in the declared contract.
   */
  readonly effectBuckets: Pick<
    EffectSurface,
    "readOnly" | "sideEffecting" | "unknown"
  >;
  /**
   * Lethal-trifecta finding when the subagent's declared tools hold all three legs
   * (read-private + ingest-untrusted + exfiltrate), else null. An inherits-all
   * agent (no `tools:` line) is the "advisory" case. Computed by
   * `lethalTrifectaIssues()` (one detector, no drift).
   */
  readonly trifecta: TrifectaFinding | null;
  /**
   * What testbud's own stamp says about this file, when it is a compiled one:
   * whether it was hand-edited since compile, and whether the author's
   * `dangerously-unrestricted` opt-out is honoured. Absent for an unstamped
   * file, and wherever the host has no hash to judge a stamp with (the browser
   * twin) — there no opt-out is honoured.
   */
  readonly stamp?: StampReading;
}

/** A lethal-trifecta finding tagged with the surface (subagent/skill) that holds it. */
/** One advisory vocabulary finding, tagged with the surface that carries it. */
export interface VocabularyNote {
  /** Where it was found — a hook event key, or an agent's path. */
  readonly where: string;
  readonly message: string;
  /**
   * The one tool name the note is about, as data, so a short view can say it in
   * its own words instead of cutting `message`. Present only on a per-tool
   * agent note whose name is retired or unknown; absent on a hook event note
   * and on a group of conditional tools.
   */
  readonly term?: VocabularyNoteTerm;
  /**
   * The hook event the note is about, when testbud does not know it and no
   * known name is near: the gap may be testbud's, so there is no edit to
   * suggest and the note is not something to fix first.
   */
  readonly unknownEvent?: string;
}

/** The tool name a {@link VocabularyNote} is about, and the agent that lists it. */
export interface VocabularyNoteTerm {
  /** The agent's name (`ScanAgent.name`). */
  readonly unit: string;
  readonly tool: string;
  readonly verdict: "retired" | "unrecognised";
  /** The live name that replaced a retired one, when the vocabulary names one. */
  readonly replacedBy?: string;
}

/** The skill or agent a finding is about: its file, and which entry of it. */
export interface SurfacePlace {
  readonly path: string;
  /** Which entry of `path`, when one file holds several. */
  readonly id?: string;
}

/** A backticked name in a skill that is one slip from a sibling skill's. */
export interface SkillRefFinding extends SurfacePlace {
  readonly message: string;
}

/** A finding of a check over the hooks or MCP config, with the file it read. */
export type InConfigFile<T> = T & {
  /** The config file the entry is written in, relative to the scanned directory. */
  readonly configFile: string;
};

export interface ScanTrifectaFinding extends SurfacePlace {
  readonly kind: "subagent" | "skill";
  readonly name: string;
  readonly finding: TrifectaFinding;
}

/**
 * A hook-matcher finding with where its registration is written: the file it
 * was read from, relative to the scanned directory, and the matcher's line
 * there or why there is none (`core/matcher-location.ts`). The file is carried in `at`, once.
 */
export type ScanHookMatcherFinding = Omit<HookMatcherFinding, "path"> & {
  readonly at: SourceLocation;
};

/** A missing-frontmatter-fence finding tagged with the skill path. */
export interface ScanSkillFenceFinding {
  readonly path: string;
  readonly name: string;
  readonly finding: SkillFenceFinding;
}

/** A delegation-trifecta finding tagged with the subagent path that holds it. */
export interface ScanDelegationFinding extends SurfacePlace {
  readonly finding: DelegationTrifectaFinding;
}

/** A skill/agent whose frontmatter is missing a required field (name / description). */
export interface FrontmatterIssue extends SurfacePlace {
  readonly kind: "skill" | "agent";
  readonly missing: readonly ("name" | "description")[];
  readonly message: string;
}

/** The fields a subagent lacks, and what its harness does without them. */
export interface SubagentFieldsIssue extends FrontmatterIssue {
  readonly kind: "agent";
  readonly load: AgentLoad["kind"];
}

/**
 * A skill/agent whose `---` block exists but isn't valid YAML, by what the
 * harness does with it: `dropped` — it ignores every field; `loaded-lenient` —
 * it reads the block though a strict YAML parser rejects it (`strictError`), so
 * only other tools are affected and the finding is never more than a warning.
 */
export type FrontmatterParseIssue =
  | (SurfacePlace & {
      readonly kind: "dropped";
      readonly message: string;
    })
  | (SurfacePlace & {
      readonly kind: "loaded-lenient";
      readonly strictError: string;
      readonly message: string;
    });

/** An agent frontmatter field whose VALUE is invalid (a typo of a real model/color). */
export interface FrontmatterValueIssue extends SurfacePlace {
  readonly field: "model" | "color";
  readonly value: string;
  readonly suggestion: string;
  readonly message: string;
}

/**
 * A file a compiled hook line needs: `ok` = on disk; `missing` = absent;
 * `not-observable` = this engine cannot see the file at all, so absence proves
 * nothing (a `node_modules` path in the browser file-map engine, which is a
 * GitHub fetch and never holds dependencies).
 */
export type HookStatus = "ok" | "missing" | "not-observable";

export interface ScanHook {
  /** The hook line that names this file, as the config wrote it. */
  readonly command: string;
  readonly script: string;
  readonly status: HookStatus;
  /**
   * The hook EVENT this script is registered under (`PreToolUse`, `PostToolUse`,
   * `SessionStart`, …), when it can be determined from the canonical
   * object-keyed-by-event settings shape; `undefined` for a non-object/array
   * config. The safety battery uses it to test only the blocking-capable
   * `PreToolUse` guards — so a `SessionStart`/`PostToolUse` hook isn't unfairly
   * scored against "does it block rm -rf".
   */
  readonly event?: string;
}

/**
 * The repo's top-level instruction file (`CLAUDE.md` / `AGENTS.md`), if present.
 * Every cc/codex repo has one even when it ships no plugin surface, so `scan`
 * reports it — otherwise a plain instruction-only repo looks empty. `state` is
 * the one answer `lint` asks (spec-managed, opted out, a redirect, hand-written);
 * it is informational, NOT the `require-instructions-spec` gate (that's lint).
 */
export interface ScanInstructions {
  readonly file: string;
  readonly state: InstructionSpecState;
  /**
   * Whether the file declares a reference for `lint` to check: an inline mark
   * (`testbud:enforce`, `testbud:file`, `testbud:cmd`). Prose alone declares
   * nothing, so a hand-written file without a mark has nothing verified.
   */
  readonly references: "marked" | "unmarked";
}

/** What ONE harness loads from a directory: {@link scanPlugin}'s answer. */
export interface HarnessScan {
  readonly dir: string;
  /** The lists the counts below are counted from; see `./scan-counts.ts`. */
  readonly counted: CountedLists;
  /** The detected instruction file (CLAUDE.md/AGENTS.md), or null if none. */
  readonly instructions: ScanInstructions | null;
  readonly skills: readonly ScanSkill[];
  readonly agents: readonly ScanAgent[];
  /** The files compiled hook lines need, and whether each is on disk. */
  readonly hooks: readonly ScanHook[];
  /**
   * Every hook line the repo registers, each read by identity (compiled,
   * stale or hand-written). The one answer to "which hooks exist": the
   * `Hooks` block, the inventory count and the empty-surface test read it.
   */
  readonly hookInventory: HookInventory;
  /** Every hook declared, command or not, and whether a file switches it off. */
  readonly declaredHooks: ReturnType<typeof declaredHooksIn>;
  /**
   * The hook lines testbud did not write (a compiled hook's line is
   * `hook-runtime …`, read by its own template). Each one is a
   * `hook-script-exists` finding: a static reader cannot tell what a
   * hand-written line runs or whether it swallows its own failure.
   */
  readonly handWrittenHooks: readonly HookByHand[];
  /**
   * Compiled lines that are no longer the line `compile` writes (edited, or
   * compiled by another version). `hook-script-exists` reports them.
   */
  readonly staleHooks: readonly StaleHook[];
  readonly commands: number;
  /**
   * Output styles found, exempt ones aside, or `"not-supported"` when the
   * harness has none — the inventory side of `untested-output-style`.
   */
  readonly outputStyles: number | "not-supported";
  readonly mcp: boolean;
  /**
   * The plugin declares Language Server Protocol (LSP) servers. The harness
   * loads them, so a plugin of nothing else is not an empty machine; testbud
   * checks nothing in them, so they never earn a grade on their own. Optional
   * so a hand-built report predating the field still type-checks.
   */
  readonly lsp?: boolean;
  /**
   * Skills naming a sibling skill that does not exist (a near-miss of a real one
   * — a rename or a typo). Full sentences about prose; scored in Truthfulness.
   *
   * OPTIONAL because absence is not a claim: a producer that predates this field
   * (or a browser scan that has not been taught it) reports nothing rather than
   * reporting zero, the same `undefined`-vs-`[]` distinction the check counter
   * and `assertNoWrite` already draw.
   */
  readonly skillRefIssues?: readonly SkillRefFinding[];
  /**
   * `@path` imports a loaded instruction file names that do not resolve — the
   * harness tries to load each and gets nothing. Scored in Truthfulness; read by
   * the instruction-import rule for its located findings.
   */
  readonly instructionImportIssues: readonly UnresolvedImport[];
  /**
   * How many `@path` imports the committed instruction files name, resolved or
   * not: each is a reference the audit checked, so a file with one is not a
   * file with nothing verified (#1244).
   */
  readonly instructionImportsChecked: number;
  /**
   * Paths the prose of a loaded instruction file, skill, subagent or command
   * names that no base resolves — read by the dead-reference rule. Never scored.
   * Lazy and computed once: see `ScanInput` in `core/rule.ts`.
   */
  readonly deadReferences: () => readonly DeadReference[];
  /**
   * The commands the code of the same files tells the agent to run, and what
   * each directory they may run from declares — read by the command rule.
   * Never scored; lazy and computed once, like `deadReferences`.
   */
  readonly documentedCommands: () => HarnessCommands;
  /** Hooks registered under an event name the harness doesn't define (typo / dead). */
  readonly hookEventIssues: readonly InConfigFile<HookEventIssue>[];
  /**
   * ADVISORY vocabulary findings — names testbud could not confirm, and real
   * names the platform withholds only under a condition it cannot see. Surfaced
   * and NEVER scored, which is the point: the two failure modes this replaced
   * were silence (which reads as approval and hides testbud's own staleness) and
   * an error (which blames the user for our gap). Neither is a verdict, so these
   * get a third channel instead of a grade.
   *
   * OPTIONAL because absence is not a claim: a producer predating this field
   * reports nothing rather than reporting zero.
   */
  readonly vocabularyNotes?: readonly VocabularyNote[];
  /**
   * Files in an agents directory the harness reads as documentation and never
   * registers (#1123): left out of every agent check and named here, never
   * graded. OPTIONAL and absent when there are none, so a report without such
   * a file is unchanged.
   */
  readonly notLoadedAgents?: readonly UnregisteredAgentFile[];
  /** Entries an adapter's own source found and the harness leaves, with why. */
  readonly notLoadedSurfaces?: readonly NotLoadedSurface[];
  /** Skills/agents missing a required frontmatter field (name; agents also description). */
  readonly frontmatterIssues: readonly SubagentFieldsIssue[];
  /** Agent frontmatter fields with an invalid value (a typo of a real model/color). */
  readonly frontmatterValueIssues: readonly FrontmatterValueIssue[];
  /** Skills lacking an EXPLICIT name/description — a best-practice recommendation, not a defect. */
  readonly skillMetaIssues: readonly FrontmatterIssue[];
  /** Declared MCP servers that can't start (no command/url). */
  readonly mcpIssues: readonly InConfigFile<McpIssue>[];
  /** `type: mcp_tool` hook actions that are incomplete or target an undeclared server. */
  readonly mcpHookIssues: readonly InConfigFile<McpHookIssue>[];
  /** Pairs of model-invocable skills whose descriptions are near-identical (precision collision). */
  readonly descriptionOverlaps: readonly DescriptionOverlap[];
  /** Model-invocable skills whose description is so long the trigger signal is buried. */
  readonly descriptionBudgetIssues: readonly DescriptionBudgetIssue[];
  /**
   * Lethal-trifecta findings across subagents + model-invocable skills — a unit
   * holding all three legs (read-private + ingest-untrusted + exfiltrate). Each
   * carries the surface path + kind for reporting/annotations. Shared by `scan`
   * (the report) and the `lethal-trifecta` lint rule (one detector, no drift).
   */
  readonly trifectaFindings: readonly ScanTrifectaFinding[];
  /**
   * Skills whose frontmatter-looking opening has NO `---` fence, so they load as
   * pure body (invisible — no name/description/trigger). Shared by `scan` and the
   * `skill-missing-fence` lint rule (one detector, no drift).
   */
  readonly skillFenceIssues: readonly ScanSkillFenceFinding[];
  /**
   * Functional surface dirs (skills/agents/commands) nested INSIDE the manifest
   * dir (`.claude-plugin/`) where the harness can't see them. Shared by `scan`
   * and the `plugin-dir-layout` lint rule (one detector, no drift).
   */
  readonly pluginLayoutIssues: readonly (PluginLayoutFinding & SurfacePlace)[];
  /**
   * Surface directories found by SHAPE in the bounded root set that NO harness
   * of the run reads, reported instead of silently graded around (#240).
   * Computed by `./unread-surfaces.ts` for the disk and the browser alike.
   */
  readonly unclaimedSurfaces: readonly UnclaimedSurfaceFinding[];
  /** The agent files this harness's scan read; see `./checked-files.ts`. */
  readonly checkedFiles: readonly CheckedFile[];
  /** The agent files it did not, but for {@link unclaimedSurfaces}. */
  readonly skippedFiles: readonly SkippedFile[];
  /**
   * Lethal trifectas that EMERGE across a delegation edge — a subagent whose
   * effective (own ∪ delegated-to) capability holds all three legs though no
   * single unit does. Shared by `scan` and the `delegation-trifecta` lint rule
   * (one detector, no drift).
   */
  readonly delegationRisks: readonly ScanDelegationFinding[];
  /**
   * Hooks that LOOK like they block but silently don't — a block decision on a
   * non-blocking event, or the legacy `decision` field on a permission-gated
   * event (#19009, the #1 verified hook pain). Shared by `scan` and the
   * `hook-block-ineffective` lint rule (one detector, no drift). Empty when the
   * dialect doesn't declare its blocking-event semantics.
   */
  readonly hookBlockFindings: readonly InConfigFile<HookBlockFinding>[];
  /**
   * Hook `matcher` strings that don't fire as written — a tool-name typo, a
   * matcher that doesn't compile, an MCP pattern that matches no tool name or is
   * too narrow for real server naming, or an undeclared MCP server. Shared by
   * `scan` and the `hook-matcher` lint rule (one detector, no drift).
   */
  readonly hookMatcherFindings: readonly ScanHookMatcherFinding[];
  /**
   * What the harness loads WITHOUT being asked, weighed in ITS OWN unit — and
   * what it does when that is too much. `null` when the adapter declares no
   * budget. Reported, never gated: both corpora this was built against sit near
   * four times the Claude Code threshold, and a rule that fails every real repo
   * on day one is switched off on day one.
   */
  readonly instructionWeight: InstructionWeight | null;
  /**
   * The ALWAYS-LOADED CONTEXT around that weight — the instructions plus the output
   * style the committed settings select and the skill listing, each in the
   * same unit (`core/always-loaded.ts`). Present exactly when
   * `instructionWeight` is: both engines build the pair as one
   * {@link AlwaysLoaded}. Kept as two fields here because the report is
   * filtered through `Omit`-based views, which do not distribute over a
   * union; the gate reads the pair through `MeasuredBundle`, which is one.
   */
  readonly alwaysLoaded?: AlwaysLoadedContext;
  /**
   * The files the harness loads on demand against its per-file cut — present
   * only when the caller asked for it (`audit`), see `scanPlugin`'s `onDemand`.
   */
  readonly onDemand?: OnDemandCheck;
  /**
   * Instruction specs still using the deprecated `keyFiles` — the
   * `deprecated-key-files` rule's own detector (`findDeprecatedKeyFiles`),
   * handed in through `opts` by `audit`, so `lint` and `audit` cannot
   * disagree. Advisory: printed with its fix, never scored.
   *
   * ABSENT when there are none, never `[]`, for the parity reason
   * `coverageCaveats` gives. ⚠️ The browser twin produces none: it would need the
   * TypeScript parser in the site bundle, and the demo does not fetch spec
   * sources. No vendored parity fixture carries a spec, so the gate stays
   * byte-identical; a spec added to one would show this gap as a parity diff.
   */
  readonly deprecatedKeyFiles?: readonly DeprecatedKeyFilesFinding[];
  /** Skills/agents whose `---` block isn't valid YAML — informational (may still load via salvage). */
  readonly malformedFrontmatter: readonly FrontmatterParseIssue[];
  readonly warnings: readonly string[];
  /** Surfaces covered by NEITHER tier — the union count (unchanged). */
  readonly untested: number;
  /**
   * Surfaces with no DETERMINISTIC harness (`*.harness.*`) — free,
   * millisecond, every-push. Feeds the `Tested` ring. Optional so a hand-built
   * report (and any producer predating the split) falls back to `untested`.
   */
  readonly untestedHarness?: number;
  /**
   * Surfaces whose FIRING was never measured — no `*.eval.mjs` covers them. Paid,
   * scheduled, real-model. Feeds the `Evaluated` ring. A DIFFERENT gap from
   * `untestedHarness`, at a cost three orders of magnitude apart — which is
   * exactly why it is a different number and not a slash in one finding.
   */
  readonly unevaluated?: number;
  /**
   * Surfaces whose firing COULD be measured at all — the `Evaluated` ring's
   * denominator. 0 → the ring is n/a (nothing to evaluate), never a false 0.
   */
  readonly evaluable?: number;
  /**
   * HOW the covered surfaces were decided to be covered — declared / colocated /
   * name-mentioned. A coverage count with no provenance is what let a one-line
   * COMMENT confer coverage unnoticed; carrying the derivation makes "28 covered"
   * distinguishable from "28 names that happen to appear in some file".
   */
  readonly coverageEvidence?: EvidenceCounts;
  /**
   * The caveats that QUALIFY the coverage numbers above — "measured, but not
   * this version", "still carrying a marker that stopped counting". Already
   * formatted, because both renderers print the same sentence and a second
   * wording is a second thing to keep true.
   *
   * Absent when there are none, never `[]`: the disk and map reports are
   * compared field-for-field, and an empty array on one side against an absent
   * field on the other is a diff where two absent fields are not.
   *
   * ⚠️ A SNAPSHOT SCAN (the browser's) REPORTS NONE OF THESE (`ScanSource`):
   * "measured, but not this version" speaks about a run record a snapshot does
   * not read, and the browser report has never shown the other two. The
   * retired-SUFFIX note is derivable from the file map alone; showing it there
   * is a change to the browser report, not to this field.
   */
  readonly coverageCaveats?: readonly string[];
  /**
   * Whether the repo has its OWN test setup (a real `package.json` `test` script or
   * a conventional test dir). When true, the `untested` count — which only counts
   * testbud-native `.eval.mjs`/`.harness.mjs` — is misleading: the team clearly
   * tests, they just don't use testbud's skill-trigger tier. So the `Tested` ring is
   * contextualized as OPTIONAL rather than reading as a failure (it's advisory /
   * ungraded either way). Optional — the browser `scanFiles` path leaves it unset
   * (false); only the fs-based CLI scan detects it. See gate-first-adoption G3.
   */
  readonly ownTestSignal?: boolean;
  /**
   * Harness-level purity summary: how many scanned agents fall into each purity
   * rung. A high `pure` count means more of the harness is statically testable
   * (deterministic, no mocks); `unrestricted` is the blind-spot count.
   * Computed by `effectSurface()` (one detector, no drift).
   */
  readonly puritySummary: {
    pure: number;
    bounded: number;
    unrestricted: number;
  };
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/**
 * The declared set the "server X is not declared" checks get. A config file
 * whose servers were not read hides them, so such a finding could be false:
 * those checks then get no set, which is their own gate for "unknowable", and
 * the `mcp-config` finding names a file that does not parse instead (#742).
 */
function declaredForUndeclaredChecks(mcp: McpServerSources): readonly string[] {
  return mcp.unread.length > 0 ? [] : Object.keys(mcp.servers);
}

/** Does the repo declare MCP servers, read or not? */
function declaresMcp(mcp: McpServerSources): boolean {
  return Object.keys(mcp.servers).length > 0 || mcp.unread.some(hidesServers);
}

/** The folders of the plugin manifests; none for a harness that has no manifest. */
const manifestDirs = (layout: PluginLayout): readonly string[] =>
  unique(layout.manifests.map((m) => dirname(m.path)));

/** What is wrong with the declared servers, each with the file that declares it. */
function mcpIssuesIn(mcp: McpServerSources): readonly InConfigFile<McpIssue>[] {
  return [
    ...mcp.unread.flatMap((u) =>
      u.kind === "unparsable"
        ? [{ ...unreadConfigIssue(u.file, u.reason), configFile: u.file }]
        : [],
    ),
    ...serverIssues(mcp.servers).map((i) => ({
      ...i,
      configFile: i.kind === "server" ? mcp.declaredIn[i.server] : i.file,
    })),
  ];
}

/** A file's text through the view, or `undefined` when it holds none there. */
function textAt(view: FileView, path: string): string | undefined {
  const got = view.read(path);
  return got.kind === "text" ? got.text : undefined;
}

/**
 * The shared {@link detectOwnTestSignal} in scan-core over the view — a real
 * `package.json` `test` script or a conventional test dir. A weak proxy on
 * purpose: it only downgrades an ADVISORY signal from "alarm" to "optional",
 * never changes a grade.
 */
function ownTestSignalIn(view: FileView, disk: HookReads): boolean {
  return detectOwnTestSignal(view.root, {
    readFile: disk.read,
    existsSync: disk.exists,
  });
}

/**
 * ONE harness a scan reads the repo under — the resolved form of a
 * `.testbudrc.json#harnesses` entry (#240).
 *
 * All three parts travel together on purpose. The LAYOUT says where this harness
 * reads and what a surface is there; the DIALECT says what it understands (and
 * carries its own instruction budget, in its own unit); the ROOTS are the extra
 * places this repo's owner says that harness's surfaces also live. Splitting
 * them is how a root came to be read under a layout nobody chose for it.
 */
export interface ScanHarness {
  readonly layout: PluginLayout;
  readonly dialect: HarnessDialect;
  /** How it reads a hook's answer; undefined when its adapter does not say. */
  readonly answerEffect: HookAnswerReader | undefined;
  readonly roots: readonly string[];
}

/**
 * The always-loaded instruction weight of ONE directory under ONE harness —
 * the bounded read, the harness's chain, and the sum, in one place.
 *
 * `scanPlugin` reports it, `lint`'s context-creep ratchet gates on it and
 * `compile` prints it, so all three must arrive at the same number by the same
 * route; this function is that route. `null` when the harness publishes no
 * budget (there is no unit to count in).
 */
export function measureInstructionWeight(
  view: FileView,
  harness: Pick<ScanHarness, "layout" | "dialect">,
): InstructionWeight | null {
  // No `exclude` parameter, on purpose — see the note in `scanPlugin`.
  return weighBoundedInstructions(
    harness,
    boundedInstructionFiles(view, harness.layout),
    listingOf(view),
  );
}

/**
 * The always-loaded weight of one directory and the always-loaded context around it —
 * both or neither, as one union, so no reader can hold a weight without the
 * parts that go with it (and read a recorded part as 0).
 */
export type AlwaysLoaded =
  | { readonly instructionWeight: null; readonly alwaysLoaded?: undefined }
  | {
      readonly instructionWeight: InstructionWeight;
      readonly alwaysLoaded: AlwaysLoadedContext;
    };

/**
 * The always-loaded context of ONE directory under ONE harness — the same route as
 * {@link measureInstructionWeight}, plus the style and skill files. `lint`'s
 * ratchet gates on it, `compile` prints it and `scanPlugin` reports it.
 */
export function measureAlwaysLoaded(
  view: FileView,
  harness: Pick<ScanHarness, "layout" | "dialect">,
): AlwaysLoaded {
  return alwaysLoadedOf(
    view,
    harness,
    boundedInstructionFiles(view, harness.layout),
  );
}

/**
 * Each file this harness loads ON DEMAND in `view` (a folder's own
 * instruction file, a path-scoped rule) against the harness's per-file cut —
 * the one route `lint`'s context-creep rule and `audit` both take, so the two
 * cannot disagree about which file is over. The launch-time files ride along
 * so the adapter's chain sees the same settings and siblings it sees at launch
 * and decides which folder files load; only `on-demand` entries are weighed.
 * `limit` replaces the harness's floor (`.testbudrc.json`).
 */
export function measureOnDemand(
  view: FileView,
  harness: Pick<ScanHarness, "layout" | "dialect">,
  input: OnDemandInput,
): OnDemandCheck {
  const { root } = view;
  // Read WITHOUT `exclude`: which files the harness loads follows its own
  // settings (`claudeMdExcludes` in `.claude/settings.json`), and a repository
  // that tells testbud to skip `.claude` has not told the harness anything.
  const files = {
    ...boundedInstructionFiles(view, harness.layout),
    ...input.folderFiles,
  };
  const check = checkOnDemandFiles({
    chain: instructionViews(harness.layout, files).committed,
    files,
    rule: harness.dialect.onDemandFileLimit,
    limit: input.limit,
  });
  return reportable(check, excludedBy(input.excludes), root);
}

/** The check with every file `exclude` names left out of what is reported. */
function reportable(
  check: OnDemandCheck,
  excluded: (abs: string) => boolean,
  root: string,
): OnDemandCheck {
  if (check.kind === "not-modelled") return check;
  const kept = (f: { readonly path: string }): boolean =>
    !excluded(join(root, f.path));
  return {
    ...check,
    files: check.files.filter(kept),
    over: check.over.filter(kept),
  };
}

/**
 * The repository's own folder files the harness loads when the agent works
 * there, by path. The adapter's chain decides, so a file another one shadows
 * (an instruction file beside the one that wins) is not among them.
 */
function folderPaths(
  { root }: FileView,
  {
    chain,
    input,
  }: {
    readonly chain: InstructionChain;
    readonly input: OnDemandInput | undefined;
  },
): readonly string[] {
  const excluded = excludedBy(input?.excludes);
  return onDemandEntries(chain)
    .map((e) => e.path)
    .filter((p) => !isNotOwn(p) && !excluded(join(root, p)));
}

/** What {@link measureOnDemand} is handed: the folder files the root read, and options. */
export interface OnDemandInput {
  /** Every folder's instruction file, path → text (`host/folder-instructions.io.ts`). */
  readonly folderFiles: Readonly<Record<string, string>>;
  readonly excludes: ExcludeSet | undefined;
  /** Replaces the harness's per-file floor (`.testbudrc.json`). */
  readonly limit: number | undefined;
}

function alwaysLoadedOf(
  view: FileView,
  harness: Pick<ScanHarness, "layout" | "dialect">,
  instructionFiles: Readonly<Record<string, string>>,
): AlwaysLoaded {
  const instructionWeight = weighBoundedInstructions(
    harness,
    instructionFiles,
    listingOf(view),
  );
  if (instructionWeight === null) return { instructionWeight };
  const files = {
    ...instructionFiles,
    ...alwaysLoadedFiles(view, harness.layout),
  };
  return {
    instructionWeight,
    alwaysLoaded: weighAlwaysLoaded({
      weight: instructionWeight,
      files,
      ...harness,
      skills: sessionSkills(files, { view, ...harness }),
    }),
  };
}

function weighBoundedInstructions(
  harness: Pick<ScanHarness, "layout" | "dialect">,
  instructionFiles: Readonly<Record<string, string>>,
  list: DirListing,
): InstructionWeight | null {
  const budget = harness.dialect.instructionBudget;
  return budget
    ? weighInstructions(
        instructionViews(harness.layout, instructionFiles),
        instructionFiles,
        budget,
        list,
      )
    : null;
}

/** The agent the committed settings start the session as, or `null`. */
const sessionAgentOf = (
  { layout, dialect }: Pick<ScanHarness, "layout" | "dialect">,
  instructionFiles: Readonly<Record<string, string>>,
): string | null =>
  dialect.experimental_sessionAgent?.(
    committedSettings(layout, instructionFiles),
  ) ?? null;

/** The repository's names and its `.gitignore` files, for the path checks. */
const treeOf = (view: FileView): ImportTree => ({
  list: listingOf(view),
  gitignore: (at) => textAt(view, join(view.root, at, ".gitignore")),
});

/** The imports the harness's chain names that do not resolve on disk. */
function importsIn(
  view: FileView,
  layout: PluginLayout,
  instructionFiles: Readonly<Record<string, string>>,
  opts: { readonly excludes?: ExcludeSet },
): Pick<HarnessScan, "instructionImportIssues"> &
  Pick<CountedLists, "imports"> {
  const excluded = excludedBy(opts.excludes);
  const views = instructionViews(layout, instructionFiles);
  return {
    instructionImportIssues: unresolvedImports(views, treeOf(view), (from) =>
      excluded(join(view.root, from)),
    ),
    imports: views.committed.imports.filter(
      (imp) => imp.fromScope === "repo" && !excluded(join(view.root, imp.from)),
    ),
  };
}

/**
 * The paths the scanned files' prose names that resolve from no base, read
 * through the same listing the import check uses, with the literal entries of
 * every `.gitignore` and `.testbudrc.json#exclude` applied.
 */
function referencesIn(
  view: FileView,
  excludes: ExcludeSet | undefined,
  input: ReferenceSourceInput,
): readonly DeadReference[] {
  const excluded = excludedBy(excludes);
  const real = atRealPath(view);
  return deadReferences(
    referenceSources(input).map((s) => ({
      ...s,
      path: real(s.path),
      ...(s.roots === undefined ? {} : { roots: s.roots.map(real) }),
    })),
    treeOf(view),
    (from) => excluded(join(view.root, from)),
  );
}

/** What one harness's scan reads about documented commands. */
export interface HarnessCommands {
  readonly commands: readonly DocumentedCommand[];
  readonly project: ProjectFacts;
}

/**
 * The commands the scanned files' code tells the agent to run, and what each
 * directory they may run from declares, read through the view: nothing runs.
 * A snapshot (the browser's fetch) holds the harness files and the root
 * `package.json` only, so a Makefile or a manifest it lacks says nothing, and
 * it reads none. TODO(#383): fetch the manifests the commands name, so the
 * browser report can show these too.
 */
function commandsIn(
  view: FileView,
  [excludes, dependencies]: readonly [ExcludeSet | undefined, DependencyFiles],
  input: ReferenceSourceInput,
): HarnessCommands {
  switch (dependencies) {
    case "never-fetched":
      return { commands: [], project: {} };
    case "present":
      return commandsOnDisk(view, excludes, input);
  }
}

/** The documented commands of a working tree, and the facts of where they run. */
function commandsOnDisk(
  view: FileView,
  excludes: ExcludeSet | undefined,
  input: ReferenceSourceInput,
): HarnessCommands {
  const excluded = excludedBy(excludes);
  const real = atRealPath(view);
  const reader = {
    list: listingOf(view),
    read: (path: string) => textAt(view, join(view.root, path)),
  };
  const commands = documentedCommands(
    referenceSources(input).map((s) => ({ path: real(s.path), text: s.text })),
    {
      excluded: (from) => excluded(join(view.root, from)),
      wanted: isJudgedTool,
    },
    reader.list,
  );
  const dirs = commands.flatMap((c) => [...c.cwds, ...c.named]);
  return { commands, project: projectFactsOf(reader, dirs) };
}

/**
 * A repo-relative path as the file it resolves to, so a skill a layout links
 * in (`.claude/skills/x` → `skills/x`) is read once and reported where it is
 * edited. A path whose target leaves the repository, or that does not resolve,
 * stays as it was written.
 */
export function atRealPath(view: FileView): (path: string) => string {
  const root = view.root;
  return (path) => {
    const real = view.realpath(join(root, path));
    if (real === undefined) return path;
    const rel = relative(root, real);
    return rel === "" || rel.startsWith("..") ? path : rel;
  };
}

/** What the scan's root instruction file is, as the declared harnesses load
 * it (#765). Informational, like the weight: the scan applies no `exclude`, so
 * a target counts as linted when it exists — `lint` decides with its own walk. */
function scannedKind(
  view: FileView,
  harnesses: readonly ScanHarness[],
): (path: string, text: string) => InstructionKind {
  const read = (p: string): string | undefined =>
    textAt(view, join(view.root, p));
  const ctx: KindContext = {
    loaders: harnesses.map((h) => loaderOf(h.layout)),
    read,
    isLinted: (p) => read(p) !== undefined,
    names: [...new Set(harnesses.flatMap((h) => h.dialect.instructionTargets))],
  };
  return (path, text) => instructionKindOf(ctx, path, text);
}

/** The instruction file this scan found, or `null` when the repo has none. */
function scanInstructions(
  view: FileView,
  files: Readonly<Record<string, string>>,
  {
    file,
    harnesses,
  }: Readonly<{ file: string; harnesses: readonly ScanHarness[] }>,
): ScanInstructions | null {
  if (!Object.hasOwn(files, file)) return null;
  const text = files[file];
  return {
    file,
    // A compiled multi-target file has no sibling spec and is still spec-managed.
    state: instructionSpecState(
      text,
      hookDiskOf(view).exists(join(view.root, `${file}.spec.ts`)),
      scannedKind(view, harnesses)(file, text),
    ),
    references: hasInlineRules(text) ? "marked" : "unmarked",
  };
}

/**
 * What a scan reads. A `"working-tree"` is the repository as it stands, run
 * records included; a `"snapshot"` is a set of files handed in (the browser's
 * upload or fetch), where a stray `.testbud/coverage.json` describes runs
 * nobody here made. `name` is the repository's name, which a nameless root
 * `SKILL.md` is named after: a snapshot's root is a placeholder path.
 */
export type ScanSource =
  | { kind: "working-tree" }
  | { kind: "snapshot"; name?: string };

/**
 * How the scan reads its source: whether run records count, whether a
 * missing dependency file says anything, whether a compiled file's stamp is
 * judged, whether coverage caveats are reported, and
 * the name a nameless root skill gets.
 */
interface SourceReading {
  readonly runRecords: RunRecords;
  readonly dependencies: DependencyFiles;
  readonly stamps: "judge" | "skip";
  readonly caveats: "report" | "omit";
  readonly rootName?: string;
}

/**
 * A snapshot holds no `node_modules`, so a hook runner missing there is
 * `not-observable`, never `missing`. It neither judges stamps nor reports
 * coverage caveats: a stamp names a spec beside the compiled file, which a
 * fetched snapshot need not carry, and the caveats speak about run records
 * and test files the browser report does not show. All three are what the
 * browser report showed before it read through the scan.
 */
function readingOf(
  source: ScanSource = { kind: "working-tree" },
): SourceReading {
  switch (source.kind) {
    case "working-tree":
      return {
        runRecords: "read-artifact",
        dependencies: "present",
        stamps: "judge",
        caveats: "report",
      };
    case "snapshot":
      return {
        runRecords: "none",
        dependencies: "never-fetched",
        stamps: "skip",
        caveats: "omit",
        ...(source.name === undefined ? {} : { rootName: source.name }),
      };
  }
}

/** The stamp check to hand the surface scans, if this reading judges stamps. */
function stampFor(
  reading: SourceReading,
  stamp: StampCheck,
): StampCheck | undefined {
  switch (reading.stamps) {
    case "judge":
      return stamp;
    case "skip":
      return undefined;
  }
}

/** What qualifies the coverage counts, or nothing when the reading omits it. */
function notesOf(
  reading: SourceReading,
  coverage: CountedLists["notes"],
): CountedLists["notes"] {
  switch (reading.caveats) {
    case "report":
      return pick(coverage, [
        "staleRuns",
        "legacyCoversFiles",
        "retiredTestNames",
      ]);
    case "omit":
      return {};
  }
}

/**
 * The hook-matcher findings, each located in the file its hook is written in.
 * A file is read once, and only when it holds a finding, so a
 * repository with no dead matcher reads nothing more and never loads the
 * positional parser.
 */
function locatedMatchers(
  view: FileView,
  found: readonly HookMatcherFinding[],
): readonly ScanHookMatcherFinding[] {
  const reads = new Map(
    [...new Set(found.map((f) => f.path))].map((p) => [
      p,
      view.read(join(view.root, p)),
    ]),
  );
  return found.map(({ path, ...f }) => ({
    ...f,
    at: matcherLocation(reads.get(path) ?? view.read(join(view.root, path)), {
      path,
      ...f,
    }),
  }));
}

/** Whether anything is known of a block this harness drops. */
const knowsDroppedBlocks = ({ dialect, answerEffect }: ScanHarness): boolean =>
  blockIneffectiveEventsOf(dialect).length > 0 || answerEffect !== undefined;

/** Scan a plugin/repo directory and report its surfaces + structural issues. */
export function scanPlugin(
  view: FileView,
  layout: PluginLayout,
  dialect: HarnessDialect,
  opts: {
    /**
     * The directory as the caller named it, which the report echoes as `dir`
     * (`audit` with no argument names `.`, and its report says `.`). Defaults
     * to `view.root`. Only the label: every read goes through `view`.
     */
    dirAsNamed?: string;
    /** How the harness reads a hook's answer, for the hooks it would drop. */
    answerEffect?: HookAnswerReader;
    /**
     * What the view holds: the working tree (the default), whose recorded runs
     * count, or a snapshot of files, which carries no record of a run.
     */
    source?: ScanSource;
    sharedDirs?: readonly string[];
    sharedDirsRoot?: string;
    /**
     * The directory compile ran in, which the spec path in a stamp is relative
     * to: the run's frame root. Defaults to `dir`, which differs from it for a
     * nested bundle; read from there, a valid opt-out names a missing spec.
     */
    stampRoot?: string;
    /**
     * How a SKILL.md that runs in an agent is read back — the harness's fence
     * port with the agent files on disk, wired by the composition root. Left
     * off, a forked skill is graded by its own frontmatter.
     */
    readFork?: (skill: SkillFileOnDisk) => ForkReading;
    /**
     * The repo's `.testbudrc.json#exclude`, so surface DISCOVERY honours it.
     *
     * It rides in `opts` rather than as a fifth positional parameter because ~25
     * call sites pass the first three and nothing else; a required parameter here
     * would be twenty-odd mechanical edits for one behavioural change.
     *
     * ⚠️ Omitting it is NOT "the repo excludes nothing" — it is "this caller has
     * no ExcludeSet to give", and the walk then reads everything. `audit` and
     * every `lint` rule checker supply one (the checkers through the per-bundle
     * context `overBundles` builds, so a new checker cannot forget it).
     */
    excludes?: ExcludeSet;
    /**
     * The `deprecated-key-files` findings for this directory, from the rule's
     * own detector (`findDeprecatedKeyFiles`), computed by the composition root
     * — the one place allowed to walk the repository and read specs. `audit`
     * passes them; every other caller leaves the field off the report.
     */
    deprecatedKeyFiles?: readonly DeprecatedKeyFilesFinding[];
    /**
     * The extra places the repo's owner says this harness's surfaces also live
     * (`.testbudrc.json#harnesses.<name>.roots`), read under its `layout`.
     */
    roots?: readonly string[];
    /**
     * Every harness of the run, this one included, so each one's scan names the
     * same folders as read by none of them. Defaults to this harness alone.
     */
    run?: readonly DeclaredRootScope[];
    /**
     * Weigh the files the harness loads on demand ({@link measureOnDemand}).
     * `audit` passes the folder files its composition root read; the
     * per-bundle lint checkers leave it off.
     */
    onDemand?: OnDemandInput;
    /**
     * Every folder's own instruction file, path → text, as the composition root
     * walks them (`host/folder-instructions.io.ts`): the dead-reference
     * detector reads them too. A thunk, called only when that detector runs.
     * Left off, only the launch-time files are read.
     */
    folderFiles?: () => Readonly<Record<string, string>>;
  } = {},
): HarnessScan {
  const dir = opts.dirAsNamed ?? view.root;
  const lay = layout;
  const own: ScanHarness = {
    layout: lay,
    dialect,
    answerEffect: opts.answerEffect,
    roots: opts.roots ?? [],
  };
  const reading = readingOf(opts.source);
  const {
    loaded,
    entries: everyEntry,
    seen,
    warningsWithout,
  } = loadForScan(view, lay, opts.excludes, own.roots, reading.rootName);
  // A file the harness reads as documentation is not an agent to any check
  // below: not counted, not charged, not graded (#1123). It is named instead.
  const unregistered = unregisteredAgentFiles(everyEntry, dialect);
  const entries = withoutAgents(everyEntry, unregistered);
  // Parse the raw `settings.hooks` ONCE at the boundary (parse-don't-validate):
  // tolerant of the Claude Code nested shape AND the Codex flat shape, so every
  // hook detector below consumes typed `HookRegistration[]` instead of re-walking
  // `unknown`. The single seam where the per-harness hook shape is absorbed.
  const hookDisk = hookDiskOf(view);
  // One file at a time, so a finding names the file its hook is written in: a
  // harness may load several together. As WRITTEN, because a line is read by
  // identity with what compile would write.
  const { loaded: hookFiles, notLoaded } = hookBlocksOf(view, own);
  const isExcluded = excludedBy(opts.excludes);
  const isInScope = ({ entry }: NotLoadedFile): boolean =>
    !isExcluded(join(view.root, entry.path));
  const hooksLeft = notLoaded.filter(isInScope);
  const inEachHooksFile = <T extends object>(
    judge: (hooks: unknown, by: HookBlock["declaredBy"]) => readonly T[],
  ): readonly InConfigFile<T>[] =>
    hookFiles.flatMap(({ hooks: written, file, declaredBy }) =>
      judge(written, declaredBy).map((issue) => ({
        ...issue,
        configFile: file,
      })),
    );
  const hookReading = { disk: hookDisk, dependencies: reading.dependencies };
  const hookScan = diskHookScan(dir, lay, hookReading);
  // Every hook on disk — not the loader's choice, which is what a run executes.
  const inventory = diskHookInventory(view, [own], reading.dependencies);
  const { hooks, handWritten, stale } = scanHookScripts(inventory, hookScan);
  // Hook-event keys are a CLOSED platform set — an unrecognized one is a dead
  // registration (the hook never fires), so flag every unknown (not just typos).
  // ONLY for the canonical object-keyed-by-event shape: a plugin shipping a
  // hooks ARRAY uses a non-CC/custom format whose events live INSIDE each entry
  // (e.g. ananddtyagi/sugar's `[{event:"tool-use",…}]`) — `hookEventNames` reads
  // object keys only and returns [] for an array. We don't interpret a format we
  // don't own.
  const unknownEvents = (written: unknown) =>
    verifyHookEvents(hookEventNames(written), dialect);
  // The BOUNDED candidate set, read once and handed to the harness that owns
  // the instruction file this repo has. It replaced `readAlwaysLoaded`, which
  // expanded an ADAPTER's globs by walking the whole tree; the bound and the
  // classification are now separate jobs held by separate modules, and only the
  // second is the adapter's. See `core/instruction-chain.ts`.
  //
  // 🔴 `exclude` DOES NOT REACH IT. `exclude` means "testbud does not lint
  // this"; the harness still loads the file, so hiding it from the weight
  // under-reports — and since the weight is a committed baseline, one more
  // `exclude` line would silently lower the ratchet. The harness's own
  // `claudeMdExcludes` is the channel that removes a file, because it is also
  // what stops the harness loading it. The browser scan has no `exclude` to
  // apply, so this is also where the CLI and the browser agree.
  const instructionFiles = boundedInstructionFiles(view, lay);
  const views = instructionViews(lay, instructionFiles);
  const instructions = scanInstructions(view, loaded.files, {
    // TODO(#1560): the chain says which root file loads; this is only its first choice.
    file: lay.instructionFile,
    harnesses: [own],
  });
  const mcp = declaredMcpServers(view, lay);
  const mcpLeft = mcp.notLoaded.filter(isInScope);
  const declaredServers = declaredForUndeclaredChecks(mcp);
  const declared = declaredMcpNames(view, lay, mcp);
  // The stamp is judged here, where the hash and the disk are: the spec a stamp
  // names is checked for existence from the root compile ran in, never run.
  const stampRoot = opts.stampRoot ?? dir;
  const stamp = stampFor(reading, {
    hashOf: sha256short,
    specExists: (specFile) => hookDisk.exists(resolve(stampRoot, specFile)),
  });
  const read = readSurfaces(loadedFiles(entries, view.root), {
    view,
    ...own,
    excludes: opts.excludes,
    seen,
  });
  const agents = scanAgents(read.agent, dialect, declaredServers, {
    stamp,
    sessionAgent: sessionAgentOf({ layout: lay, dialect }, instructionFiles),
  });
  const skills = scanSkills(read.skill, {
    root: resolve(dir),
    installedFrom: (skillDir) =>
      installedPackageOf(view, resolve(dir), skillDir),
    dialect,
    sharedDirs: opts.sharedDirs,
    sharedDirsRoot: opts.sharedDirsRoot,
    existsSync: hookDisk.exists,
    readFork: opts.readFork,
    stamp,
  });
  const puritySummary = summarizePurity(agents);
  // Remap frontmatter-family finding paths from the synthetic materialize key to
  // the real on-disk path (dogfood E1), so diagnostics + GitHub annotations point
  // at a file that exists (the same fix ScanAgent/ScanSkill.path already got).
  const sources = Object.fromEntries(
    everyEntry.map(({ key, onDisk }) => [key, onDisk]),
  );
  const remap = <
    T extends { readonly path: string; readonly message?: string },
  >(
    findings: readonly T[],
  ): T[] => remapFindingPaths(findings, sources, resolve(dir));
  // ONE discovery pass, read three ways: the union (unchanged `untested`), the
  // deterministic tier (`Tested`), and the real-model tier (`Evaluated`). The
  // tiers differ in cost, cadence AND in the question they answer, so collapsing
  // them here would make the difference unrecoverable downstream.
  const notLoadedAgents = remap(unregistered);
  const coverage = findUntestedSurfaces(view, {
    basePath: dir,
    notLoaded: notLoadedAgents.map((n) => n.path),
    layout: lay,
    harnesses: [own],
    // The SAME `.testbudrc.json#exclude`. Untested-surface discovery is a
    // second walk over the same trees, so leaving it out would have excluded a
    // skill from the GRADE while still naming it in "Untested surfaces: 1" — a
    // report contradicting itself about whether the file exists. Passed WHOLE,
    // not as a pattern list: `dir` is often not the repo root (`audit plugins/p`),
    // and a root-relative list globbed from here matched nothing it named —
    // `inventory.skills: 1` beside `untested: 2` (#281, D7).
    excludes: opts.excludes,
    // The hooks this scan already read: coverage reads the same inventory.
    hookInventory: inventory,
    runRecords: reading.runRecords,
    rootName: reading.rootName,
  });
  const { imports, ...importIssues } = importsIn(
    view,
    lay,
    instructionFiles,
    opts,
  );
  const counted: CountedLists = {
    commands: read.command.map((c) => c.entry),
    outputStyles: outputStylesOf([lay], coverage),
    surfaces: surfacesOf(coverage),
    imports,
    mcp: mcp.declaring,
    notes: notesOf(reading, coverage),
  };
  const checked = checkedFilesIn({
    view,
    loaded,
    entries,
    surfaces: read,
    layout: lay,
    instructions: views,
    folderFiles: folderPaths(view, {
      chain: instructionViews(lay, {
        ...instructionFiles,
        ...opts.onDemand?.folderFiles,
      }).committed,
      input: opts.onDemand,
    }),
    hookFiles: inventory.map((h) => h.file),
    hookScripts: counted.surfaces
      .filter((s) => s.kind === "hook")
      .map((s) => s.path),
    outputStyles: counted.outputStyles,
    mcpFiles: mcp.files,
  });
  const unread = unreadFilesIn(view, {
    run: opts.run ?? [{ harness: lay.name, layout: lay, roots: own.roots }],
    excludes: opts.excludes,
    loaded,
    entries: everyEntry,
    surfaces: read,
    checked: checked.map((f) => f.path),
  });
  // What the dead-reference and the command detectors read, assembled once.
  const referenceInput = once(
    (): ReferenceSourceInput => ({
      surfaces: read,
      instructionFiles,
      views,
      skills,
      ...(opts.folderFiles === undefined
        ? {}
        : { folderFiles: opts.folderFiles() }),
    }),
  );
  return {
    dir,
    counted,
    ...countsOf(counted),
    instructions,
    skills,
    agents,
    hooks,
    hookInventory: inventory,
    declaredHooks: declaredHooksIn(view, own),
    handWrittenHooks: handWritten,
    staleHooks: stale,
    // A declared server set counts even when the loader emitted no warning —
    // otherwise a plugin whose servers come from the Agent Plugins `mcp.json`
    // reports "MCP servers: no" while the report lists an MCP finding.
    mcp:
      loaded.warnings.some((w: string) => w.includes("MCP server")) ||
      declaresMcp(mcp),
    lsp: loaded.lspServers,
    // Skill→skill references BY NAME, read from prose. Contents come from the
    // already-loaded file map by its CANONICAL key — keying by `ScanSkill.path`
    // (the real on-disk path) missed every skill in a `skills/` plugin. See
    // `skillRefSources`.
    skillRefIssues: brokenSkillRefs(skillRefSources(read.skill)).map((i) => ({
      path: i.path,
      ...(i.id === undefined ? {} : { id: i.id }),
      message: formatSkillRefIssue(i),
    })),
    hookEventIssues: inEachHooksFile((written) =>
      scoredIssues(unknownEvents(written)),
    ),
    vocabularyNotes: collectVocabularyNotes(
      unknownEvents(loaded.settings.hooks),
      agents,
    ),
    ...(notLoadedAgents.length > 0 ? { notLoadedAgents } : {}),
    ...pickBy(
      { notLoadedSurfaces: [...read.notLoaded, ...hooksLeft, ...mcpLeft] },
      (l) => l.length > 0,
    ),
    frontmatterIssues: remap(
      frontmatterIssuesFor(read.agent, {
        dialect,
        projectOnly: entries.filter((e) => e.projectOnly).map((e) => e.key),
      }),
    ),
    frontmatterValueIssues: remap(frontmatterValueIssuesFor(read.agent)),
    skillMetaIssues: remap(skillMetaIssuesFor(read.skill)),
    mcpIssues: mcpIssuesIn(mcp),
    mcpHookIssues: inEachHooksFile((written, by) =>
      verifyMcpHookTargets(written, { declared, by }, dialect),
    ),
    descriptionOverlaps: descriptionOverlapsFor(read.skill),
    descriptionBudgetIssues: descriptionBudgetFor(read.skill),
    ...collectSurfaceFindings(agents, skills),
    unclaimedSurfaces: unread.surfaces,
    checkedFiles: checked,
    skippedFiles: [
      ...unread.otherTools.map(({ path, tool }) => ({
        path,
        reason: "unsupported-tool" as const,
        tool,
      })),
      ...unreadableFiles(view, lay, loaded),
    ],
    pluginLayoutIssues: manifestDirs(lay).flatMap((manifestDir) =>
      pluginDirLayoutIssues(
        resolve(dir, manifestDir),
        strandedIn(view, lay, {
          dir: manifestDir,
          loaded: [
            ...[
              ...read.skill,
              ...read.agent,
              ...read.command,
              ...read.notLoaded,
            ].map((s) => s.entry.path),
            ...hookFiles.map((h) => h.file),
          ],
          isExcluded,
        }),
        { existsSync: hookDisk.exists, isDirectory: isDirectoryIn(view) },
      ).map((i) => ({ ...i, path: `${manifestDir}/${i.dir}` })),
    ),
    delegationRisks: collectDelegationTrifecta(agents, dialect),
    hookBlockFindings: knowsDroppedBlocks(own)
      ? inEachHooksFile((written) =>
          hookBlockIssues(
            collectHookBlockEntries(normalizeHooks(written), hookScan),
            {
              noEffectEvents: new Set(blockIneffectiveEventsOf(dialect)),
              permissionDecisionEvents: new Set(
                permissionDecisionEventsOf(dialect),
              ),
              answerEffect: opts.answerEffect,
              readFileSync: hookDisk.read,
            },
          ),
        )
      : [],
    hookMatcherFindings: locatedMatchers(
      view,
      hookFiles.flatMap(({ hooks: written, file, declaredBy: by }) =>
        hookMatcherIssues(
          collectHookMatchers(normalizeHooks(written), file),
          { declared, by },
          dialect,
        ),
      ),
    ),
    malformedFrontmatter: remap(
      malformedFrontmatterFor(
        [...read.skill, ...read.agent],
        Object.fromEntries(
          entries
            .filter((e) => e.surface === "rule")
            .map((e) => [e.key, e.text]),
        ),
        dialect,
      ),
    ),
    warnings: [
      ...warningsWithout(
        new Set(read.notLoaded.map((n) => join(view.root, n.entry.path))),
      ),
      ...read.failures,
      // A file the loader found and could not read: one line each, and the rest
      // of the repo is graded without it (#737) — not a crash that grades nothing.
      ...loaded.notLoaded.map((n) =>
        describeNotLoaded({ ...n, path: relative(view.root, n.path) || "." }),
      ),
      // A harness config left mid-merge is reported BEFORE the author starts
      // guessing why every command is refused — the whole cost of the 2026-08-10
      // wedge was that nothing in the output named `package.json`. A warning, not
      // a scored finding: it is transient repo state, not a fact about how the
      // harness was designed, and a grade that swings on an unresolved merge is
      // noise.
      ...conflictedHarnessConfigs((f) => textAt(view, join(view.root, f))).map(
        mergeConflictWarning,
      ),
    ],
    // Measured under the dialect whose instruction file this repo HAS — see
    // `own`. A budget is a harness's own number in a harness's own
    // unit (Claude Code counts 40 000 chars, Codex 32 768 bytes), so there is no
    // meaningful sum across two; reporting the one that owns the file that
    // exists is the only reading that is true of something.
    ...alwaysLoadedOf(view, own, instructionFiles),
    ...importIssues,
    deadReferences: once(() =>
      referencesIn(view, opts.excludes, referenceInput()),
    ),
    documentedCommands: once(() =>
      commandsIn(view, [opts.excludes, reading.dependencies], referenceInput()),
    ),
    ...deprecatedKeyFilesField(opts.deprecatedKeyFiles),
    ...onDemandField(view, own, opts.onDemand),
    ownTestSignal: ownTestSignalIn(view, hookDisk),
    puritySummary,
  };
}

// `count` defaults to the number of lines, but a section whose lines are not one
// per entry (Hooks: files, then a count per kind) passes the real entity count.
function section(
  title: string,
  lines: readonly string[],
  count: number = lines.length,
): string[] {
  if (lines.length === 0) return [];
  return [`${title} (${String(count)}):`, ...lines, ""];
}

/**
 * One skill's report line: ✗ left out, ⚠ hard to pick, ✓ + name + notes. Left
 * out is a fact of the harness; it reads `·` where the config leaves the rule
 * that charges for it out.
 */
function skillLine(r: FilteredScan<ScanReport>, s: MergedSkill): string {
  if (s.leftOut !== null)
    return `  ${chargedAt(r, s) ? "✗" : "·"} ${s.name} (the model is never offered it: ${LACK_TEXT[s.leftOut.lacks]})${heldLabel(r, s.leftOut)}`;
  if (hardToPick(s))
    return `  ⚠ ${s.name} (no description or one under 20 characters: little to pick it by; costs nothing)`;
  const notes: string[] = [];
  if (s.userInvoked) notes.push("user-invoked");
  return `  ✓ ${s.name}${notes.length ? ` (${notes.join("; ")})` : ""}`;
}

/**
 * The lethal-trifecta section's lines: one per distinct finding, naming its
 * units (`groupFindings`), the ones that run unasked first. 🔴 Measured 2026-11-23: 406 of 409
 * skills on 77 real repos inherit the session's tools, so a line per unit was a
 * wall of one fact, and a section that always fires is muted within a day,
 * taking the findings above it along. The header still counts UNITS, so
 * grouping hides no exposure.
 */
function trifectaLines(r: FilteredScan<ScanReport>, paint: Paint): string[] {
  const blocks = (unasked: boolean): readonly string[] =>
    groupFindings(
      reportedTrifecta(r)
        .filter((t) => t.finding.unasked === unasked)
        .map((t) => ({
          name: t.name,
          problem: `${t.finding.problem}${heldLabel(r, t)}`,
          edit: t.finding.edit,
          harnesses: t.harnesses,
        })),
    ).flatMap((g) => [
      ...groupBlock(g, { indent: "  ", mark: "⚠", tone: "warn", paint }),
      "",
    ]);
  // Most of them have no edit, so the section says once where the page is.
  const rule = trifectaRule(r);
  return rule === undefined
    ? []
    : [
        ...blocks(true),
        ...blocks(false),
        paint("muted", `  How to close one, if you want to: ${rulePage(rule)}`),
      ];
}

/** One agent's report line: ✗ (a finding below costs points) / ⚠ (inherits all, or a free finding) / ✓ + tools + purity. */
function agentLine(r: FilteredScan<ScanReport>, a: MergedAgent): string {
  const tools =
    a.tools === null
      ? "tools: (inherits all, no contract)"
      : `tools: ${a.tools.join(", ") || "(none)"}`;
  let mark = "✓";
  if (chargedAt(r, a)) mark = "✗";
  // An undeclared MCP server may come from the user's config (#1107): advisory.
  else if (a.tools === null || a.mcpToolIssues.length > 0) mark = "⚠";
  // Purity is an informational health signal (not a structural defect); mark it
  // clearly so a reader knows which rung this agent is on.
  const PURITY_TAGS: Record<string, string> = {
    pure: "pure",
    bounded: "bounded",
    unrestricted: "unrestricted",
  };
  const purityTag = PURITY_TAGS[a.purity] ?? "unrestricted";
  return `  ${mark} ${a.name}: ${tools} [${purityTag}]`;
}

/** Format a scan report as human-readable text. */
/** `150004` → `150,004`: a count as the report prints it. */
const groupThousands = (n: number): string =>
  String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/**
 * The weight report. States the SUM first and the per-file breakdown second,
 * because the sum is the number a reader can act on and the breakdown is only
 * where to start.
 *
 * The verb changes with the harness on purpose: over budget on Claude Code is
 * "warns" (costs money, rules still arrive), on Codex it is "truncates" (rules
 * silently do not arrive). Same number, different emergency.
 */
function instructionWeightLines(w: InstructionWeight): string[] {
  const g = groupThousands;
  /** One breakdown row, with its provenance when it did not get in by location. */
  const fileLine = (f: WeighedFile): string =>
    `  ${g(f.size).padStart(9)}  ${f.path}` +
    (f.via === undefined ? "" : `   via ${f.via.token} in ${f.via.from}`);
  const head = `Always-loaded instructions: ${g(w.committedTotal)} ${w.unit} (budget ${g(w.limit)})`;
  // 🔴 TWO NUMBERS, AND ONLY THE FIRST IS JUDGED. The committed total is what a
  // teammate or CI loads from this commit; the effective total is what THIS
  // working copy loads, per-machine files included. Scoring the second would
  // make a published grade depend on a gitignored file and put the CLI and the
  // browser engine — which reads a GitHub tree and can never see one —
  // permanently out of agreement. Printing only the first would hide bytes the
  // author is really paying for. See `core/instruction-chain.ts`.
  const local = w.effectiveTotal - w.committedTotal;
  // 🔴 A REDIRECT IS A FINDING, NOT A SIZE. A `CLAUDE.md` holding nothing but
  // `@AGENTS.md` is fourteen bytes, and the repository it describes loads tens
  // of kilobytes; printing the fourteen would be a confident wrong answer. The
  // line says what the file IS and what it points at, above the number.
  const redirectLines = w.redirects.map(
    (r) =>
      `  ↪ ${r.path} is a REDIRECT: its entire content is import(s): ${r.to.join(", ")}`,
  );
  // 🔴 AN IMPORTED FILE IS NAMED WHETHER OR NOT WE ARE OVER BUDGET. The
  // breakdown below only prints when over, and an import is exactly the entry a
  // reader cannot account for — `AGENTS.md` in a Claude Code weight reads as a
  // bug until the line says which file asked for it.
  const importedLines =
    w.overBy === null
      ? w.files.filter((f) => f.via !== undefined).map(fileLine)
      : [];
  // 🔴 THE DELTA HAS A SIGN NOW, AND SUPPRESSING THE NEGATIVE ONE WAS THE WORST
  // OF THE THREE OPTIONS. `local > 0` was written when a per-machine file could
  // only ADD bytes; the supersede rule makes it subtract, and the model already
  // reports that (`supersededLocallyBy`, `effectiveTotal` below `committedTotal`
  // — see `core/instruction-weight.ts`). The printer was the last reader still
  // assuming one direction, so the header announced the larger COMMITTED number
  // as what is always loaded and nothing said this working copy loads a
  // different, smaller chain. That is a confident over-report — the same
  // undecomposable total the breakdown exists to prevent, pointing the other
  // way. Both signs print; only exactly zero stays silent, because there is
  // nothing to decompose.
  const removedHere = w.files.filter((f) => f.notLoadedHere !== undefined);
  const deltaLine = (): string => {
    const here = `${g(w.effectiveTotal)} in this working copy, not scored`;
    if (local > 0) {
      return `  + ${g(local)} ${w.unit} from per-machine file(s): ${here}`;
    }
    // NAMED, not just signed. A reader meeting "−93" has to be told which
    // committed file stopped being loaded and what silenced it, or the number
    // is an accusation with no defendant.
    // The VERB comes off the entry, because the two doors to this state read
    // very differently to someone deciding what to do about it: a superseding
    // file is one they wrote, an exclusion is a pattern they set.
    const by = removedHere
      .map(
        (f) =>
          `${f.path} (${f.notLoadedHere?.why === "excluded" ? "excluded" : "silenced"} by ${String(f.notLoadedHere?.by)})`,
      )
      .join(", ");
    return (
      `  − ${g(-local)} ${w.unit}: a per-machine file REMOVES committed instruction(s): ${here}` +
      (by === "" ? "" : `\n      not loaded here: ${by}`)
    );
  };
  const tail = [
    ...(local === 0 ? [] : [deltaLine()]),
    // Named rather than silently dropped: a number that omits a file it knows
    // about is the under-report this whole report exists to prevent.
    ...(w.unreadImports.length > 0
      ? [
          `  + ${String(w.unreadImports.length)} import(s) of an imported file, not weighed: ${w.unreadImports.join(", ")}`,
        ]
      : []),
    ...(w.unweighedPatterns.length > 0
      ? [
          `  + ${String(w.unweighedPatterns.length)} pattern(s) not weighed: ${w.unweighedPatterns.join(", ")}`,
        ]
      : []),
    // 🔴 THE NUMBER IS A FLOOR, AND SAYING SO IS THE WHOLE FIX. Both vendors
    // load instruction files from OUTSIDE the repository ALONGSIDE the ones
    // counted here — a home-directory file and an organization's managed one.
    // The Claude Code page is explicit that those "don't count, and keep
    // loading alongside `AGENTS.md`": they are ADDED to this sum in a real
    // session, they are never subtracted from it.
    //
    // READING THEM WOULD BE THE WRONG FIX, not a better one. A grade that
    // reached into `~` would depend on whose machine ran it, and the browser
    // twin — which reads a GitHub tree — could never reproduce it; that is the
    // same argument `scope: "local"` rests on, one directory further out. So
    // the fix is this line: a total that silently omits files it KNOWS exist is
    // the undecomposable number this whole report exists to prevent, and one
    // line costs nothing and cannot be wrong. Unconditional, because the
    // omission does not depend on anything in the repository.
    `  ⌊ a FLOOR: a home-directory or organization-managed instruction file loads on top of this and is outside a repository audit`,
  ];
  const over = weightOverLine(w);
  if (over === null) return [head, ...redirectLines, ...importedLines, ...tail];
  const consequence =
    w.onExceed === "truncates"
      ? "past the budget is SILENTLY TRUNCATED, so those rules never reach the model"
      : "the harness warns; the rules still reach the model, you pay for them every request";
  return [
    over,
    `  ${consequence}`,
    ...redirectLines,
    ...w.files.slice(0, 5).map(fileLine),
    ...(w.files.length > 5
      ? [`  …and ${String(w.files.length - 5)} more`]
      : []),
    ...tail,
  ];
}

/**
 * The weight's head line when the committed total is over the budget, or
 * `null` when it is not: one builder for the full report and the alert line.
 */
function weightOverLine(w: InstructionWeight): string | null {
  if (w.overBy === null) return null;
  const g = groupThousands;
  const factor = (w.committedTotal / w.limit).toFixed(1);
  return `Always-loaded instructions: ${g(w.committedTotal)} ${w.unit} (budget ${g(w.limit)}), ${factor}x OVER by ${g(w.overBy)} ${w.unit}`;
}

/** The scan field, present only when some spec still uses `keyFiles`. */
function deprecatedKeyFilesField(
  found: readonly DeprecatedKeyFilesFinding[] | undefined,
): { readonly deprecatedKeyFiles?: readonly DeprecatedKeyFilesFinding[] } {
  return found && found.length > 0 ? { deprecatedKeyFiles: found } : {};
}

/**
 * The audit's `deprecated-key-files` section: one line per spec with what it
 * costs, then the fix once. Next to the instruction weight, because that is
 * the number the field inflates.
 */
function deprecatedKeyFilesLines(r: ScanReport): readonly string[] {
  const found = r.deprecatedKeyFiles;
  if (found.length === 0) return [];
  return section(
    "Deprecated `keyFiles`",
    [
      ...found.map((f) => `  ⚠ ${f.path}: ${keyFilesCost(f)}`),
      `    → ${keyFilesFix(found.map((f) => instructionFileOfSpec(f.path)))}.`,
      `      ${KEYFILES_DOCS_URL}  [deprecated-key-files]`,
    ],
    found.length,
  );
}

/** One always-loaded row's value: a size, or why there is none. */
function loadedPartValue(
  part: LoadedPart,
  unit: string,
  what: "output style" | "skill listing",
): string {
  const g = (n: number): string => n.toLocaleString("en-US");
  switch (part.kind) {
    case "counted": {
      const where =
        what === "output style"
          ? part.files.map((f) => f.path).join(", ")
          : `${String(part.files.length)} skill(s) listed`;
      return `${g(part.total)} ${unit}  ${where}`;
    }
    case "none":
      return what === "output style" ? "none selected" : "no skill listed";
    case "not-supported":
      return `n/a: this harness has no ${what}s`;
    case "not-modelled":
      return `not measured: the ${what} is not modelled for this harness`;
    case "unresolved":
      return `"${part.name}" is selected and no repository style declares that name (a built-in style, or a name that loads the default); not counted`;
  }
}

/**
 * The two rows the always-loaded context adds under the instruction weight, and the
 * total of all three. Said as "at session start, before any decision" because
 * that is what the number is — not the size of a request: the harness's own
 * prompt, user and plugin skills and the conversation come on top.
 */
function alwaysLoadedLines(f: AlwaysLoadedContext): readonly string[] {
  const g = (n: number): string => n.toLocaleString("en-US");
  return [
    `  + output style:  ${loadedPartValue(f.outputStyle, f.unit, "output style")}`,
    `  + skill listing: ${loadedPartValue(f.skillListing, f.unit, "skill listing")}`,
    ...(f.skillNamesOnly === undefined
      ? []
      : [
          `    by name only: the model does not see descriptions unless you set \`${f.skillNamesOnly}\``,
        ]),
    `  = always loaded: ${g(f.total)} ${f.unit} loaded at session start before any decision (instructions + output style + skill listing)`,
  ];
}

/**
 * Each limited part against the harness's own limit — the same detector
 * `lint`'s context-creep rule reports (`checkAlwaysLoadedLimits`), so the two
 * never disagree about what is over. A listing over its budget is said as what
 * it does to the session, not what it costs: the model reads less of what a
 * skill says it is for, or never sees the skill.
 */
function limitLines(
  w: InstructionWeight,
  loaded: AlwaysLoadedContext,
): readonly string[] {
  const check = checkAlwaysLoadedLimits(w, loaded);
  const g = (n: number): string => n.toLocaleString("en-US");
  const row = check.parts
    .map((p) => `${p.part} ${g(p.size)} of ${g(p.limit)}${describeBuiltIn(p)}`)
    .join(" · ");
  return [
    `  limits (${check.unit}): ${row}`,
    ...limitOverLines(w, loaded).map((l) => `  ${l}`),
    ...check.crowded.map(
      (p) => `  ℹ always-loaded ${describeCrowded(p, check.unit)}`,
    ),
  ];
}

/**
 * The heading of the report section listing the lethal-trifecta units, in
 * plain words: what such a unit can do, not the jargon name.
 */
export const TRIFECTA_SECTION =
  "Can leak data (reads private data, takes in outside content, sends data out)";

/** Each always-loaded part over its limit, one `⚠` line each; none when within. */
function limitOverLines(
  w: InstructionWeight,
  loaded: AlwaysLoadedContext,
): readonly string[] {
  const check = checkAlwaysLoadedLimits(w, loaded);
  return check.over.map(
    (p) => `⚠ always-loaded ${describeOver(p, check.unit)}`,
  );
}

/** The report's `onDemand` field, when the caller asked for it. */
function onDemandField(
  view: FileView,
  harness: Pick<ScanHarness, "layout" | "dialect">,
  input: OnDemandInput | undefined,
): Pick<HarnessScan, "onDemand"> {
  return input ? { onDemand: measureOnDemand(view, harness, input) } : {};
}

/** What the instruction file costs: its always-loaded weight, then any deprecated `keyFiles` inflating it. */
function instructionCostLines(r: ScanReport): readonly string[] {
  return [
    ...linesPerHarness(r, launchCostLines),
    ...deprecatedKeyFilesLines(r),
  ];
}

/** What one harness loads at launch and on demand, in its own unit. */
function launchCostLines(h: HarnessReading): readonly string[] {
  const weight = h.instructionWeight
    ? [
        ...instructionWeightLines(h.instructionWeight),
        ...(h.alwaysLoaded
          ? [
              ...alwaysLoadedLines(h.alwaysLoaded),
              ...limitLines(h.instructionWeight, h.alwaysLoaded),
            ]
          : []),
        "",
      ]
    : [];
  return [...weight, ...onDemandLines(h.onDemand)];
}

/**
 * The files loaded on demand: how many, the largest, and each one over the
 * per-file cut — the same detector `lint` reports. A harness without the cut
 * modelled says so, rather than reading as "nothing over".
 */
function onDemandLines(check: OnDemandCheck | undefined): readonly string[] {
  if (!check) return [];
  if (check.kind === "not-modelled") {
    return [
      "  on-demand files: not modelled for this harness (folder instruction files and path-scoped rules are not weighed)",
      "",
    ];
  }
  return [
    onDemandHead(check),
    ...check.over.map((f) => `  ⚠ ${formatOnDemandOver(f, check)}`),
    "",
  ];
}

/** How many files load on demand, and the largest against the cut. */
function onDemandHead(
  check: Extract<OnDemandCheck, { kind: "checked" }>,
): string {
  const g = (x: number): string => x.toLocaleString("en-US");
  const [largest] = check.files;
  return largest
    ? `  on-demand files: ${g(check.files.length)}, loaded on first touch and kept until compaction; largest ${largest.path} ${g(largest.size)} of the per-file cut ${g(check.limit)} ${check.unit}`
    : "  on-demand files: none (no folder instruction file or path-scoped rule)";
}

/** Every hand-written hook, by name: none of them can be checked statically. */
function handWrittenLines(hooks: readonly HookByHand[]): readonly string[] {
  return hooks.length === 0
    ? []
    : [...hooks.map((h) => `ℹ ${hookByHandMessage(h)}`), ""];
}

/**
 * The untested count, and the hook lines whose coverage is not measured — the
 * same count `lint` prints, from the same inventory.
 */
function untestedLines(r: ScanReport): readonly string[] {
  return [
    `Untested surfaces: ${String(r.untested)}`,
    ...unmeasuredHooksNote(unmeasuredHookLines(r.hookInventory)),
  ];
}

/** The mark and note for a file a compiled hook line needs, per status. */
const HOOK_FILE_LABEL: Readonly<
  Record<HookStatus, { readonly mark: string; readonly note: string }>
> = {
  ok: { mark: "✓", note: "" },
  missing: { mark: "·", note: " (referenced but MISSING)" },
  "not-observable": {
    mark: "?",
    note: " (not visible to this scan: a file map holds no node_modules)",
  },
};

/**
 * How each kind of hook line is counted in the `Hooks` block. One row per
 * kind, so a new kind is a tsc error here rather than a line printed under
 * another kind's words. The hand-written wording is `docs/rules/hand-written-hook.md`'s.
 */
const HOOK_LINE_LABEL = {
  compiled: "compiled hook line(s)",
  stale: "stale compiled hook line(s) (recompile)",
  "hand-written": "hand-written hook line(s) (not compiled by testbud)",
} as const satisfies Readonly<Record<HookLine["kind"], string>>;

/** Each hook file whose hooks the repository's own settings switch off. */
const switchedOffLines = (r: ScanReport): readonly string[] =>
  switchedOffHooks(r.declaredHooks).map(
    (lost) =>
      `⚠ ${lost.file}: ${switchedOffCount(lost)} ${switchedOffReason(lost)}`,
  );

/** The `Hooks` block: each file compiled lines need, then a count per line kind. */
function hookLines(r: ScanReport): string[] {
  const count = (kind: string): number =>
    r.hookInventory.filter((e) => e.line.kind === kind).length;
  return [
    ...r.hooks.map(
      (h) =>
        `  ${HOOK_FILE_LABEL[h.status].mark} ${h.script}${HOOK_FILE_LABEL[h.status].note}`,
    ),
    // In the label table's order; a kind with no row there is a tsc error.
    ...Object.entries(HOOK_LINE_LABEL).flatMap(([kind, label]) =>
      count(kind) === 0 ? [] : [`  · ${String(count(kind))} ${label}`],
    ),
    ...switchedOffLines(r).map((line) => `  ${line}`),
  ];
}

/** The commands and output-style lines of a scan's facts; a harness without styles says so. */
function inventoryFacts(r: ScanReport): readonly string[] {
  const commands = r.commands > 0 ? [`Commands: ${String(r.commands)}`] : [];
  if (r.outputStyles === "not-supported")
    return [...commands, "Output styles: n/a (this harness has none)"];
  return r.outputStyles > 0
    ? [...commands, `Output styles: ${String(r.outputStyles)}`]
    : commands;
}

export function formatScanReport(
  /**
   * Minted by `applyRules`: an off rule's findings are already gone, and an
   * ungraded group's are in `ungraded` — printed AFTER the verdict line and
   * never counted in it, from the same data the JSON and the HTML render.
   */
  r: FilteredScan<ScanReport>,
  /** Colour for a terminal (`terminalPaint`); none by default. */
  paint: Paint = plain,
): string {
  return [...gradedReportLines(r, paint), ...ungradedLines(r)].join("\n");
}

/**
 * One alert, and how the first screen of `audit` shows it. `own-line`: a
 * severe one keeps a line of its own (nothing was read, a file no harness
 * loads, an instruction file over its budget, frontmatter whose fields are dropped), since each changes
 * what the grade means; so does an ungraded group's count, a short line about
 * rules the user turned on. `counted`: the rest (loader warnings, a deprecated
 * `keyFiles`, frontmatter the harness reads anyway) share one count line
 * there and are printed in full under `--verbose`.
 */
export interface AuditAlert {
  readonly line: string;
  readonly shown: "own-line" | "counted";
}

/** The most files one alert names on the first screen. */
const ALERT_FILES = 3;

/**
 * The report's ALERTS: lines about the repo as a whole, not one unit and not
 * inventory — the empty-machine warning, what no harness loads and why, hooks a
 * setting switches off, an always-loaded budget overrun, a file over the on-demand cut, a deprecated `keyFiles`, the loader warnings,
 * unparsable frontmatter, and how much each ungraded group found. The full
 * report (`formatScanReport`, `--verbose`) prints the same facts in place.
 */
export function auditAlertList(
  r: FilteredScan<ScanReport>,
): readonly AuditAlert[] {
  const own = (line: string): AuditAlert => ({ line, shown: "own-line" });
  const counted = (line: string): AuditAlert => ({ line, shown: "counted" });
  const lenient = badYamlAlert(r, "loaded-lenient");
  return [
    ...(isEmptyMachine(r) ? [own(NOTHING_READ)] : []),
    ...notLoadedNote(r.notLoadedSurfaces ?? []).map(own),
    ...unverifiedReferences(r).map(own),
    ...switchedOffLines(r).map(own),
    ...linesPerHarness(r, budgetAlerts).map(own),
    ...r.deprecatedKeyFiles.map((f) =>
      counted(`⚠ ${f.path}: ${keyFilesCost(f)}`),
    ),
    ...r.warnings.map((x) => counted(`⚠ ${x.message}${heldLabel(r, x)}`)),
    ...badYamlAlert(r, "dropped").map(own),
    ...(lenient.length > 0 ? [counted(lenient.join("\n"))] : []),
    ...r.ungraded.flatMap(ungradedAlert).map(own),
  ];
}

/** The first screen's note on one kind of unparsable frontmatter. */
const badYamlAlert = (
  r: Pick<ScanReport, "malformedFrontmatter">,
  kind: FrontmatterParseIssue["kind"],
): readonly string[] =>
  malformedFrontmatterNotes(
    r.malformedFrontmatter.filter((i) => i.kind === kind),
    ALERT_FILES,
  ).filter((l) => l !== "");

/** The alert lines of {@link auditAlertList}, in its order. */
export function auditAlerts(r: FilteredScan<ScanReport>): readonly string[] {
  return auditAlertList(r).map((a) => a.line);
}

/** The budget alerts: the always-loaded total, each limit, each on-demand file over. */
function budgetAlerts(r: HarnessReading): readonly string[] {
  const w = r.instructionWeight;
  const over = w === null ? null : weightOverLine(w);
  const onDemand = r.onDemand;
  // One line per part over: the limit check covers the instructions (with the
  // selected style), so the weight's own head line is printed only for a report
  // that carries no always-loaded context to check.
  const limits =
    w !== null && r.alwaysLoaded ? limitOverLines(w, r.alwaysLoaded) : null;
  return [
    ...(limits ?? (over === null ? [] : [`⚠ ${over}`])),
    ...(onDemand?.kind === "checked"
      ? onDemand.over.map((f) => `⚠ ${formatOnDemandOver(f, onDemand)}`)
      : []),
  ];
}

/**
 * One ungraded group as two lines, its label and then how many findings: the label
 * alone is most of the first screen's width, so the count goes under it.
 */
function ungradedAlert(g: UngradedGroup): readonly string[] {
  const n = g.rules.reduce((k, res) => k + res.findings.length, 0);
  if (n === 0) return [];
  const findings = n === 1 ? "finding" : "findings";
  return [`ℹ ${g.label}:`, `  ${String(n)} ${findings} · run with --verbose`];
}

/**
 * Whether the instruction file declares nothing to check: hand-written, with
 * no inline mark. Then no check reads the rules, scripts and paths its prose
 * names, and neither a grade nor "nothing broken" may speak for them (#1244).
 */
export function referencesUnverified(
  i: ScanInstructions | null,
): i is ScanInstructions {
  return i !== null && i.state === "hand-written" && i.references !== "marked";
}

/** The instruction files, one per harness that has one, each file once. */
export function instructionsOf(r: ScanReport): readonly ScanInstructions[] {
  return uniqueBy(
    r.harnesses.flatMap(({ instructions: i }) => (i === null ? [] : [i])),
    (i) => i.file,
  );
}

/** The instruction files that declare nothing to check ({@link referencesUnverified}). */
export const unverifiedInstructions = (
  r: ScanReport,
): readonly ScanInstructions[] =>
  instructionsOf(r).filter(referencesUnverified);

/**
 * The note under {@link referencesUnverified}. Two lines, the next step under
 * the fact, so neither passes the first screen's width.
 */
function unverifiedReferences(r: ScanReport): readonly string[] {
  return unverifiedInstructions(r).flatMap((i) => [
    `ℹ ${i.file}: rules, scripts and paths in it are unverified`,
    "  verify them: /adopt-spec",
  ]);
}

/** The verdict when nothing was read: zero is not "nothing is wrong" (#240). */
const NOTHING_READ =
  "⚠ nothing to check: 0 skills, 0 agents, 0 commands were read";

/** How the report names each instruction-file state. */
const INSTRUCTIONS_TAG: Readonly<Record<InstructionSpecState, string>> = {
  "spec-managed": "spec-managed",
  "opted-out": "opted out of a spec",
  redirect: "redirect",
  "hand-written": "hand-written, no spec",
};

/**
 * Malformed-YAML frontmatter is INFORMATIONAL, not a structural defect, and its
 * two kinds read differently (#1108): a block the harness drops loses its
 * fields; one it reads anyway (a harness may re-read a block js-yaml rejects)
 * only trips other tools. Surfaced as notes; the frontmatter-valid lint rule
 * warns on them.
 */
function malformedFrontmatterNotes(
  issues: ScanReport["malformedFrontmatter"],
  /** The most files one note names; the rest are counted. */
  most = Infinity,
): readonly string[] {
  const pathsOf = (kind: FrontmatterParseIssue["kind"]): readonly string[] =>
    unique(issues.filter((i) => i.kind === kind).map((i) => i.path));
  return [
    ...badYamlNote(pathsOf("dropped"), "so it is ignored", most),
    ...badYamlNote(
      pathsOf("loaded-lenient"),
      "though the agent reads it",
      most,
    ),
  ];
}

/** One kind's note: how many files, what comes of it, and which they are. */
function badYamlNote(
  paths: readonly string[],
  said: string,
  most: number,
): readonly string[] {
  if (paths.length === 0) return [];
  const whose = paths.length === 1 ? "file's" : "files'";
  return [
    `ℹ ${String(paths.length)} ${whose} frontmatter isn't valid YAML, ${said}:`,
    ...paths.slice(0, most).map((path) => `  ${path}`),
    ...(paths.length > most
      ? [`  +${String(paths.length - most)} more · run with --verbose`]
      : []),
    "",
  ];
}

const notLoadedSection = ({
  notLoadedSurfaces: left = [],
}: Pick<ScanReport, "notLoadedSurfaces">): readonly string[] =>
  section("Not loaded", notLoadedLines(left), left.length);

/** The report's lines up to and including the verdict — everything graded. */
function gradedReportLines(
  r: FilteredScan<ScanReport>,
  paint: Paint,
): readonly string[] {
  const out: string[] = [`Scan: ${r.dir}`, ""];
  const said = (i: Held<{ readonly message: string }>): string =>
    `${i.message}${heldLabel(r, i)}`;

  out.push(
    ...instructionsOf(r).flatMap((i) => [
      `Instructions: ${i.file} (${INSTRUCTIONS_TAG[i.state]})`,
      "",
    ]),
  );

  // Right under the instruction file, because that is the line a reader is
  // already looking at when they wonder what it costs.
  out.push(...instructionCostLines(r));

  out.push(
    ...section(
      "Skills",
      r.skills.map((s) => skillLine(r, s)),
    ),
    ...notLoadedSection(r),
  );

  // Beside the agents, a file the harness reads as documentation (#1123).
  out.push(
    ...section(
      "Agents",
      r.agents.map((a) => agentLine(r, a)),
    ),
    ...section(
      "Not loaded (doesn't change your grade)",
      r.notLoadedAgents.map((n) => `  · ${said(n)}`),
    ),
  );

  out.push(...section("Hooks", hookLines(r), r.hookInventory.length));

  // Advisory, never scored — a name testbud cannot confirm, or a real one the
  // platform withholds only under a condition it cannot see. Printed with `·`
  // rather than `✗` so it reads as a note about testbud's knowledge, not a
  // defect in the repo being audited.
  out.push(
    ...section(
      "Vocabulary notes (don't change your grade)",
      r.vocabularyNotes.map((n) => `  · ${n.where}: ${said(n)}`),
    ),
  );

  out.push(
    ...section(
      "Description budget (trigger-signal risk)",
      r.descriptionBudgetIssues.map((o) => `  ⚠ ${said(o)}`),
    ),
  );

  out.push(
    ...section(
      TRIFECTA_SECTION,
      trifectaLines(r, paint),
      // Count UNITS, not lines: the session line collapses many units into one,
      // and a header that counted lines would understate exposure.
      reportedTrifecta(r).length,
    ),
  );

  out.push(
    ...section(
      "Can leak data through the subagents it delegates to",
      r.delegationRisks.map(
        (d) =>
          `  ⚠ ${d.finding.name} (${d.path}): ${d.finding.message}${heldLabel(r, d)}`,
      ),
    ),
  );

  const facts: string[] = [];
  facts.push(...inventoryFacts(r));
  facts.push(`MCP servers: ${r.mcp ? "yes" : "no"}`);
  facts.push(...untestedLines(r));
  // The two tiers, named separately — a surface with a deterministic harness and
  // no eval is NOT the same position as one with neither.
  facts.push(
    `  no harness: ${String(r.untestedHarness)} · never measured with a real model: ${String(r.unevaluated)}`,
  );
  // …and HOW the rest passed. Without this the count is unfalsifiable from the
  // outside: "28 covered" and "28 names that appear in some file" print the same.
  const evidenceLine = formatEvidence(r.coverageEvidence);
  if (evidenceLine) facts.push(`  ${evidenceLine}`);
  // …and what DISQUALIFIES part of it. Same lines `lint` prints, from the same
  // builder — see `coverageCaveats`. They already carry their own indent.
  facts.push(...(r.coverageCaveats ?? []));
  // Effect surface: harness-level purity summary across all scanned agents.
  // Informational (higher pure% = more constrained, cheaper to test); shown
  // only when there are agents to summarize (no agents → no summary line).
  if (r.agents.length > 0) {
    const { pure, bounded, unrestricted } = r.puritySummary;
    facts.push(
      `Effect surface: ${String(pure)} pure · ${String(bounded)} bounded · ${String(unrestricted)} unrestricted`,
    );
  }
  out.push(...facts, "");

  if (r.warnings.length > 0) {
    out.push(
      "Warnings:",
      ...r.warnings.map((w) => `  - ${w.message}${heldLabel(r, w)}`),
      "",
    );
  }

  out.push(
    ...handWrittenLines(r.handWrittenHooks),
    ...ruleFindingLines(r),
    ...notCountedLines(r.notCounted),
  );

  out.push(...malformedFrontmatterNotes(r.malformedFrontmatter));

  const broken = brokenCount(r);
  out.push(
    broken > 0
      ? `⚠ ${String(broken)} structural issue(s): see ✗/⚠ above`
      : // 🔴 "NOTHING WAS FOUND" IS NOT "NOTHING IS WRONG" (#240). With zero
        // surfaces read, `broken` is zero for want of anything to count, and this
        // line was the sentence the reporter quoted under an A (100): a repo whose
        // 37 skills sat in a directory this tool does not know by name.
        isEmptyMachine(r)
        ? NOTHING_READ
        : noIssuesLine(r),
    ...coverageLines(checkedCoverage(r)),
  );
  return out;
}

/** Whether the harness ignores some file's frontmatter: nothing broke, and nothing worked. */
export const dropsFrontmatter = (
  r: Pick<ScanReport, "malformedFrontmatter">,
): boolean => r.malformedFrontmatter.some((i) => i.kind === "dropped");

/** The verdict when nothing is broken, limited to what was checked. */
function noIssuesLine(r: ScanReport): string {
  if (dropsFrontmatter(r))
    return "ℹ no other structural issue found in what was checked";
  const unchecked = uncheckedHooks(r);
  if (unchecked !== null)
    return `✓ no structural issues found in what was checked (${unchecked})`;
  return checkedCoverage(r).skipped.length > 0
    ? "✓ no structural issues found in what was checked"
    : "✓ no structural issues found";
}

/**
 * How many structural issues the verdict line counts: every finding this report
 * PRINTS with `✗`, since the line says "see ✗/⚠ above".
 */
const brokenCount = (r: FilteredScan<ScanReport>): number =>
  r.findings.flatMap((res) =>
    res.findings.filter((f) => markOf(res, f) === "✗"),
  ).length;

/**
 * `✗` is a defect, whether or not it costs points; `ℹ` a note; `⚠` what is not
 * broken: an advisory rule's finding, or an advisory one.
 */
function markOf(res: RuleResult, f: AnyFinding): "✗" | "⚠" | "ℹ" {
  if (f.kind === "note") return "ℹ";
  return res.advisory === true || f.advisory === true ? "⚠" : "✗";
}

/** `path:line`, or the path when the line is not known. */
const placeText = ({ path, line }: AnyFinding): string =>
  line === undefined ? path : `${path}:${String(line)}`;

/**
 * A rule's findings as report lines, `lint`'s shape: the mark, `path:line`,
 * subject and message. The same message at several places is one line that
 * names them: forty skills with one gap are one thing to read.
 */
function findingLines(r: ScanReport, res: RuleResult): readonly string[] {
  const said = (f: AnyFinding): string =>
    `${markOf(res, f)} ${f.message}${heldLabel(r, f)}`;
  return Object.values(groupBy(res.findings, said)).flatMap(([f, ...rest]) =>
    rest.length === 0
      ? [
          `${markOf(res, f)} ${placeText(f)}: ${findingText(f)}${heldLabel(r, f)}`,
        ]
      : [
          `${said(f)} (${String(rest.length + 1)})`,
          `    ${namesLine([f, ...rest].map(placeText))}`,
        ],
  );
}

/**
 * The graded rules' findings, each where it is written (`path:line`): a rule
 * that found nothing prints nothing here; the verdict line says so. The units
 * that can leak data have a section of their own.
 */
const ruleFindingLines = (r: FilteredScan<ScanReport>): readonly string[] =>
  r.findings
    .filter((res) => !res.findings.every((f) => isTrifecta(r, f)))
    .flatMap((res) => [
      `${res.rule} (${String(res.findings.length)}):`,
      ...findingLines(r, res).map((line) => `  ${line}`),
      "",
    ]);

/** What the config leaves out of the grade: an off rule never reads as clean. */
function notCountedLines(left: readonly NotCounted[]): readonly string[] {
  return section(
    "Rules that cost points, left out by .testbudrc.json",
    left.map(
      ({ rule, how, findings }) =>
        `  ℹ ${rule}: ${how === "off" ? "off" : "off for some files"}, ${String(findings)} ${pluralizeLabel(findings, "finding(s)")} not counted`,
    ),
  );
}

/**
 * The ungraded groups' blocks: each group's label and blurb, then every rule of
 * it that is on and what it found — after the verdict line, so nothing in it
 * reads as part of the grade. The label is the group's own (`RuleGroupSpec`).
 */
function ungradedLines(r: FilteredScan<ScanReport>): readonly string[] {
  return r.ungraded.flatMap((g) => [
    "",
    `${g.label}:`,
    ...(g.blurb === undefined ? [] : [`  ${g.blurb}`]),
    ...g.rules.flatMap((res) =>
      res.findings.length === 0
        ? [`  ✓ ${res.rule}: nothing found`]
        : [
            `  ${res.rule} (${String(res.findings.length)}):`,
            ...findingLines(r, res).map((line) => `    ${line}`),
          ],
    ),
  ]);
}
