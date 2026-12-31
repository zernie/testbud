/**
 * THE RULE SET — every lint rule testbud ships, in one tuple, assembled here in
 * the outer rule layer and handed to core by the composition roots
 * (`src/cli-main.ts`, the browser demo's entry). Core declares the port
 * (`../core/rule.ts`) and never imports this file; `boundaries` refuses it.
 *
 * A rule is a module `./<id>.ts` (`defineRule`), imported here and listed in
 * {@link RULES}. The rules not yet migrated to their own module are ROWS below,
 * which is why this one file may spell every id (`local/no-rule-ids` exempts
 * it); each row leaves when its rule becomes a module (testbud#390).
 *
 * The order is the config schema's key order — the JSON Schema an editor reads
 * and the "Known: …" list an unknown rule name gets both follow it.
 *
 * Adding a rule: its module (or row), its line in `RULES`, its
 * `docs/rules/<id>.md` and its row in `docs/rules/README.md`.
 * `./index.test.ts` fails on a missing doc, matrix row or group.
 */
/* eslint-disable sonarjs/no-duplicate-string -- a table of rule rows repeats its column values ("edit", a bucket, a surface); a constant per cell would hide the row. */
import { z } from "zod";

import {
  stringList,
  type RulesConfigOf,
  type TestbudConfigOf,
} from "../core/config-schema.js";
import { defineRule, type RuleSet, type RuleSpec } from "../core/rule.js";
import type { ChargedKind, Weights } from "../core/weight-by-kind.js";
import { RULE_GROUPS, type RuleGroupName } from "./groups.js";
import { PRICES, type PriceId } from "./prices.js";
import { instructionImportResolves } from "./instruction-import-resolves.js";
import { contextTruncation } from "./context-truncation.js";
export { onDemandLimitOptions } from "./context-truncation.js";
import { skillResourceResolves } from "./skill-resource-resolves.js";
import { skillAllowedToolsTypo } from "./skill-allowed-tools-typo.js";
import { instructionReferenceResolves } from "./instruction-reference-resolves.js";
import { instructionCommandResolves } from "./instruction-command-resolves.js";
import { hooksSwitchedOff } from "./hooks-switched-off.js";
import { unreadSurface } from "./unread-surface.js";
import { descriptionOverlap } from "./description-overlap.js";
import { disallowedToolsContract } from "./disallowed-tools-contract.js";
import { hookBlockIneffective } from "./hook-block-ineffective.js";
import { hookEvents } from "./hook-events.js";
import { hookMatcher } from "./hook-matcher.js";
import { hookScriptExists } from "./hook-script-exists.js";
import { lethalTrifecta } from "./lethal-trifecta.js";
import { mcpConfig } from "./mcp-config.js";
import { mcpHookTargetResolves } from "./mcp-hook-target-resolves.js";
import { mcpToolResolves } from "./mcp-tool-resolves.js";
import { pluginDirLayout } from "./plugin-dir-layout.js";
import { skillFrontmatter } from "./skill-frontmatter.js";
import { skillMissingFence } from "./skill-missing-fence.js";
import { subagentFrontmatter } from "./subagent-frontmatter.js";
import { subagentToolContract } from "./subagent-tool-contract.js";

export { RULE_GROUPS, PRICES };

/** Min % thresholds for the `coverage` rule. */
const coverageThresholds = z
  .object({
    /** Min % of enabled linter rules with `enforce()` declarations. */
    linterRules: z.number().optional(),
    /** Min % of npm scripts documented in spec commands. */
    scripts: z.number().optional(),
  })
  .strict();

/**
 * Discovery options shared by the `untested-*` rules. `include` is where tests
 * live — a real option of the rule. Skipping paths is not: that is `overrides`
 * with the rule off.
 */
const testCoverageConfig = z
  .object({
    include: stringList.optional(),
    testExtension: z.string().optional(),
  })
  .strict();

/**
 * Options for `context-creep`.
 *
 * `limits` overrides the harness's own limit for a part, in the harness's unit
 * (characters for Claude Code, bytes for Codex): `instructions` (the selected
 * output style counts with them) and `skill-listing`. A part left out keeps
 * the harness's number. Going over a limit is a finding the baseline store can
 * accept; `max` is the opt-in ABSOLUTE ceiling on the scored instructions that
 * no baseline lifts. Each value is a positive integer: `0` would put every
 * repository with an instruction file over, and `"40000"` is a string the
 * author meant as a number.
 */
export const contextCreepOptions = z
  .object({
    max: z.number().int().positive().optional(),
    limits: z
      .object({
        instructions: z.number().int().positive().optional(),
        "skill-listing": z.number().int().positive().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

/**
 * Thresholds for `compile-budget`, in characters. Each one left out keeps its
 * built-in default; `0` turns that one budget off.
 */
const compileBudgetThresholds = z
  .object({
    /** One `commands` description. */
    maxEntryChars: z.number().optional(),
    /** One named prose section. */
    maxSectionChars: z.number().optional(),
    /** The whole rendered Rules section. */
    maxRulesChars: z.number().optional(),
  })
  .strict();

/** The groups that may cost points. */
type GradedGroup = {
  [G in RuleGroupName]: (typeof RULE_GROUPS)[G]["graded"] extends true
    ? G
    : never;
}[RuleGroupName];

/**
 * What a shipped rule declares: prices that exist, or `"free"`, and in a
 * group that is never graded only `"free"`. Anything else does not compile.
 */
export type ShippedRule = RuleSpec &
  (
    | {
        readonly group: GradedGroup;
        readonly weights: Weights<PriceId>;
      }
    | {
        readonly group: Exclude<RuleGroupName, GradedGroup>;
        readonly weights: "free";
      }
  );

/** Every rule, in the config schema's key order. */
export const RULES = [
  defineRule({
    id: "spec-refs",
    group: "structural",
    bucket: "external-decidable",
    surface: ["instruction"],
    defaultSeverity: "error",
    cure: "edit",
    summary:
      "A compiled instruction file whose spec references a file/script that no longer exists.",
    detector: "compileInstructionFile",
    weights: "free",
  }),
  // The twins of `spec-refs`: the same references, declared by a mark in the
  // markdown instead of a builder in a spec (read in spec-managed files too, #974).
  defineRule({
    id: "mark-refs",
    group: "structural",
    bucket: "external-decidable",
    surface: ["instruction"],
    defaultSeverity: "error",
    cure: "edit",
    summary:
      "A testbud:enforce, testbud:file or testbud:cmd mark in an instruction file names a linter rule that exists and is on, a file that exists, a command that runs.",
    detector: "verifyMarkdownModeRules",
    weights: "free",
  }),
  defineRule({
    id: "symbol-refs",
    group: "structural",
    bucket: "external-decidable",
    surface: ["instruction"],
    defaultSeverity: "error",
    cure: "edit",
    summary:
      "A file-qualified symbol reference (path.ext#symbol) in an instruction file names a file that defines that symbol.",
    detector: "verifySymbolRefs",
    weights: "free",
  }),
  defineRule({
    id: "mcp-refs",
    group: "structural",
    bucket: "external-decidable",
    surface: ["instruction"],
    defaultSeverity: "error",
    cure: "edit",
    summary:
      "A testbud:mcp server#tool mark in an instruction file names a tool its declared MCP server lists.",
    detector: "verifyMcpRefs",
    weights: "free",
  }),
  defineRule({
    id: "orphan-docs",
    group: "nudge",
    bucket: "heuristic-behavioral",
    surface: ["docs"],
    defaultSeverity: "warn",
    cure: "edit",
    summary:
      "Opt-in: a doc in a configured dir (default docs/) that no other .md references.",
    detector: "findOrphanDocs",
    weights: "free",
  }),
  defineRule({
    id: "duplicate-rules",
    group: "nudge",
    bucket: "heuristic-behavioral",
    surface: ["instruction"],
    defaultSeverity: "warn",
    cure: "edit",
    summary:
      "Near-duplicate rules within one spec (NCD similarity): two rules saying the same thing.",
    detector: "findDuplicateRules",
    weights: "free",
  }),
  defineRule({
    id: "require-instructions-spec",
    group: "structural",
    bucket: "external-decidable",
    surface: ["instruction"],
    // Off until a repo opts into specs (#766): `lint` checks the file a user
    // hand-edits as it is. `testbud:recommended`, which `init` writes, gates it.
    defaultSeverity: "off",
    cure: { cli: "init" },
    summary: "A .spec.ts exists behind each CLAUDE.md / AGENTS.md.",
    detector: "spec-presence (cli)",
    weights: "free",
  }),
  defineRule({
    id: "require-skill-spec",
    // Off by default and curable only through `experimental_skill`, so it
    // never gates: `nudge`, beside `hand-written-hook`.
    group: "nudge",
    bucket: "external-decidable",
    surface: ["skill"],
    defaultSeverity: "off",
    cure: { export: "experimental_skill" },
    summary: "A .spec.ts exists behind each SKILL.md (opt-in).",
    detector: "spec-presence (cli)",
    weights: "free",
  }),
  defineRule({
    id: "coverage",
    group: "workflow",
    bucket: "external-decidable",
    surface: ["instruction"],
    defaultSeverity: "off",
    cure: "edit",
    summary: "The spec covers ≥ threshold of linter rules / npm scripts.",
    detector: "analyzeCoverage",
    options: coverageThresholds,
    weights: "free",
  }),
  defineRule({
    id: "untested-skill",
    group: "workflow",
    bucket: "external-decidable",
    surface: ["skill"],
    defaultSeverity: "warn",
    cure: "edit",
    summary: "A SKILL.md ships with a test or eval.",
    detector: "findUntestedSurfaces",
    options: testCoverageConfig,
    weights: "free",
  }),
  defineRule({
    id: "untested-subagent",
    group: "workflow",
    bucket: "external-decidable",
    surface: ["subagent"],
    defaultSeverity: "warn",
    cure: "edit",
    summary: "A subagent (agents/*.md) ships with a test or eval.",
    detector: "findUntestedSurfaces",
    options: testCoverageConfig,
    weights: "free",
  }),
  defineRule({
    id: "untested-hook",
    group: "workflow",
    bucket: "external-decidable",
    surface: ["hook"],
    defaultSeverity: "warn",
    cure: "edit",
    summary: "A compiled hook's program ships with a test or eval.",
    detector: "findUntestedSurfaces",
    options: testCoverageConfig,
    weights: "free",
  }),
  defineRule({
    id: "untested-output-style",
    group: "workflow",
    bucket: "external-decidable",
    surface: ["output-style"],
    defaultSeverity: "warn",
    cure: "edit",
    summary: "An output style ships with a test or eval.",
    detector: "findUntestedSurfaces",
    options: testCoverageConfig,
    weights: "free",
  }),
  defineRule({
    id: "unmarked-refs",
    group: "nudge",
    bucket: "heuristic-behavioral",
    surface: ["instruction"],
    defaultSeverity: "warn",
    cure: "edit",
    summary: "Code-shaped refs in an instruction file are marked (verifiable).",
    detector: "collectRefIssues",
    weights: "free",
  }),
  skillFrontmatter,
  skillMissingFence,
  subagentToolContract,
  mcpToolResolves,
  hookEvents,
  hookScriptExists,
  subagentFrontmatter,
  mcpConfig,
  instructionImportResolves,
  defineRule({
    id: "hand-written-hook",
    // OFF: its only cure is a compiled hook, an experimental API
    // (docs/experimental.md); it joins `structural` when they leave it.
    group: "nudge",
    bucket: "heuristic-behavioral",
    surface: ["hook"],
    defaultSeverity: "off",
    cure: { export: "experimental_defineHook" },
    summary:
      "A hook line testbud did not write is named: a static reader cannot verify it, so compile it.",
    detector:
      "scanHookScripts over the hook inventory (handWritten: no planned line matches)",
    upstreamPrevention: "a compiled hook's line is written by compile itself",
    legacy: { scanField: "handWrittenHooks" },
    weights: "free",
  }),
  disallowedToolsContract,
  descriptionOverlap,
  defineRule({
    id: "skill-description-budget",
    group: "nudge",
    bucket: "heuristic-behavioral",
    surface: ["skill"],
    defaultSeverity: "warn",
    cure: "edit",
    summary:
      "A model-invocable skill's description isn't so long the trigger is buried.",
    detector: "findDescriptionBudgetIssues",
    weights: "free",
  }),
  defineRule({
    id: "compile-budget",
    group: "structural",
    // Exact once a threshold is chosen: a length or a count read off the spec
    // and its rendered output. The threshold is the judgment: the default stays
    // `warn`, and `testbud:recommended` sets `error`.
    bucket: "structural-closed",
    surface: ["instruction"],
    defaultSeverity: "warn",
    cure: "edit",
    summary:
      "A compiled instruction file stays within its size budgets (command entries, sections, the Rules total).",
    detector: "checkContentBudgets",
    upstreamPrevention:
      "compile measures the spec before writing; a render policy (enforce render, guidance details) meets a budget without deleting a rule",
    options: compileBudgetThresholds,
    weights: "free",
  }),
  defineRule({
    id: "frontmatter-valid",
    group: "nudge",
    bucket: "heuristic-behavioral",
    surface: ["skill", "subagent"],
    defaultSeverity: "warn",
    cure: "edit",
    summary:
      "A --- block parses as YAML (js-yaml is stricter than some loaders).",
    detector: "malformedFrontmatterFor",
    upstreamPrevention: "the spec compiler emits valid frontmatter",
    weights: "free",
  }),
  mcpHookTargetResolves,
  lethalTrifecta,
  skillResourceResolves,
  instructionReferenceResolves,
  instructionCommandResolves,
  hooksSwitchedOff,
  skillAllowedToolsTypo,
  unreadSurface,
  pluginDirLayout,
  defineRule({
    id: "delegation-trifecta",
    group: "nudge",
    bucket: "structural-closed",
    surface: ["subagent"],
    defaultSeverity: "warn",
    cure: "edit",
    summary:
      "No subagent can, with what it delegates to, read private data, take in outside content and send data out.",
    detector: "delegationTrifectaIssues",
    weights: "free",
  }),
  hookBlockIneffective,
  hookMatcher,
  defineRule({
    id: "doc-refs",
    // OFF for a measured reason, not a rollout one: 0 true positives over
    // 2 582 markdown files — a fence in prose is a drawing of config.
    group: "nudge",
    bucket: "external-decidable",
    surface: ["docs"],
    defaultSeverity: "off",
    cure: "edit",
    summary:
      "Builder calls quoted in markdown ```ts fences resolve for real (opt-in: a fence is usually a drawing of config, not config).",
    detector: "findDocRefs",
    weights: "free",
  }),
  defineRule({
    id: "context-creep",
    group: "structural",
    bucket: "external-decidable",
    surface: ["instruction", "skill", "output-style"],
    defaultSeverity: "error",
    cure: "edit",
    summary:
      "What the harness loads at session start (instructions with the selected output style, the skill listing) is within the harness's own limits, or no larger than the size .testbud/baseline.json accepted.",
    detector: "checkAlwaysLoadedLimits",
    options: contextCreepOptions,
    weights: "free",
  }),
  contextTruncation,
  defineRule({
    id: "deprecated-key-files",
    // A deprecation notice: it must never gate, or upgrading testbud would turn
    // a consumer's CI red — the very thing the one-major window exists to avoid.
    group: "nudge",
    bucket: "structural-closed",
    surface: ["instruction"],
    defaultSeverity: "warn",
    cure: "edit",
    summary:
      "An instruction spec doesn't use the deprecated keyFiles (always-loaded file map).",
    detector: "findDeprecatedKeyFiles",
    upstreamPrevention:
      "the @deprecated keyFiles field is removed in a future major",
    weights: "free",
  }),
] as const satisfies readonly ShippedRule[];

/** The shipped set, as a composition root hands it to core. */
export const RULE_SET = {
  rules: RULES,
  groups: RULE_GROUPS,
  prices: PRICES,
} as const satisfies RuleSet;

type Shipped = (typeof RULES)[number];

/**
 * Every kind of finding that may cost points, by rule: what
 * `../planted-problems.real-agent.test.ts` must prove on the agents' own programs.
 */
export type ChargedKinds = {
  readonly [R in Shipped as [ChargedKind<R["weights"]>] extends [never]
    ? never
    : R["id"]]: ChargedKind<R["weights"]>;
};

/** A rule id of the shipped set. */
export type RuleId = (typeof RULES)[number]["id"];

/** The shipped set's `rules`, each id with its own options type. */
export type RulesConfig = RulesConfigOf<typeof RULES>;

/** The shipped set's parsed `.testbudrc.json` — the root's precise config type. */
export type TestbudConfig = TestbudConfigOf<RulesConfig>;
