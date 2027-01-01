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
import {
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
import { frontmatterValid } from "./frontmatter-valid.js";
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
import { untestedOutputStyle } from "./untested-output-style.js";
import { untestedHook } from "./untested-hook.js";
import { untestedSubagent } from "./untested-subagent.js";
import { untestedSkill } from "./untested-skill.js";
import { handWrittenHook } from "./hand-written-hook.js";
import { delegationTrifecta } from "./delegation-trifecta.js";
import { skillDescriptionBudget } from "./skill-description-budget.js";
import { specRefs } from "./spec-refs.js";
import { duplicateRules } from "./duplicate-rules.js";
import { requireInstructionsSpec } from "./require-instructions-spec.js";
import { requireSkillSpec } from "./require-skill-spec.js";
import { coverage } from "./coverage.js";
import { compileBudget } from "./compile-budget.js";
import { contextCreep } from "./context-creep.js";
import { deprecatedKeyFiles } from "./deprecated-key-files.js";

export { RULE_GROUPS, PRICES };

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
  specRefs,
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
  duplicateRules,
  requireInstructionsSpec,
  requireSkillSpec,
  coverage,
  untestedSkill,
  untestedSubagent,
  untestedHook,
  untestedOutputStyle,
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
  handWrittenHook,
  disallowedToolsContract,
  descriptionOverlap,
  skillDescriptionBudget,
  compileBudget,
  frontmatterValid,
  mcpHookTargetResolves,
  lethalTrifecta,
  skillResourceResolves,
  instructionReferenceResolves,
  instructionCommandResolves,
  hooksSwitchedOff,
  skillAllowedToolsTypo,
  unreadSurface,
  pluginDirLayout,
  delegationTrifecta,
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
  contextCreep,
  contextTruncation,
  deprecatedKeyFiles,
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
