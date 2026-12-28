/**
 * testbud — the LinterAdapter port.
 *
 * A "linter" was smeared across parallel registries (existence checks, config
 * checkers, a tool map, a suggestion enumerator, generate-types discoverers)
 * with nothing enforcing completeness — so adding one meant editing ~7 sites in
 * lockstep, and a missed site failed silently. This port makes a linter ONE
 * cohesive, type-enforced unit: the concrete `LINTERS` registry
 * (`src/linters/`) is a {@link BuiltinLinters}, so a missing linter
 * or capability is a tsc error, and `linter-contract.test.ts` covers the
 * docs/prose parity a type can't see. Mirrors the `HarnessAdapter`/rule-set
 * patterns already used in the repo. See `research/linter-adapter-architecture.md`.
 *
 * This module is a TYPE-ONLY LEAF: it imports only a type from `spec.ts` (the
 * zero-import authoring surface), and owns the two shared domain types
 * (`ConfigEnabledStatus`, `DiscoveredRules`) so the registry
 * and `generate-types.ts` both depend on it without a cycle.
 */
import type { BuiltinLinter } from "./spec.js";

/**
 * The config-enabled state of a linter rule in a project.
 *
 * `unconfigured`, `no-config` and `unknown` are different facts and must not
 * share a word: `unconfigured` = the WHOLE config was read and no block sets the
 * rule (ESLint treats that as off); `no-config` = no config was found looking up
 * from the directory asked (the rule may still run from a config the linter
 * finds elsewhere: a subdirectory, `-c <path>`); `unknown` = testbud could not
 * read the config, or read only part of it. Only a linter that can see every
 * block of its config returns `unconfigured` or `no-config` (today: ESLint flat
 * config); the rest keep `unknown`. What each state means for a gate is decided
 * in one place, `enforceGate` (`enforce-gate.ts`).
 */
export type ConfigEnabledStatus =
  | "enabled"
  | "disabled"
  | "unconfigured"
  | "no-config"
  | "unknown";

/** A linter's enabled rules discovered from project config, for generate-types. */
export interface DiscoveredRules {
  linter: string;
  rules: string[];
  via: string;
}

/**
 * What asking a linter for its enabled rules produced. `none` (the linter is not
 * set up here, or switches nothing on) and `unreadable` (it is set up, and its
 * config could not be read) are different facts: the second is a problem the
 * user has to hear about, never an empty list.
 */
export type Discovery =
  | { readonly kind: "found"; readonly rules: DiscoveredRules }
  | { readonly kind: "none" }
  | {
      readonly kind: "unreadable";
      readonly linter: string;
      readonly reason: string;
    };

/**
 * What a linter's existence check needs, by how it checks:
 * - `node-api`: resolved from an installed package (eslint/stylelint).
 * - `cli`: a real command asks the tool (ruff/clippy/pylint/rubocop/detekt/…).
 * - `filesystem`: presence in a file counts (cedar).
 * - `format-only`: only the reference shape is validated, no tool.
 */
export type ExistenceCheck =
  | { readonly existenceCheck: "node-api" | "format-only" }
  | { readonly existenceCheck: "cli"; readonly tool: LinterTool }
  | { readonly existenceCheck: "filesystem"; readonly findPolicy: FindPolicy };

/** The command a `cli` linter is asked through. */
export interface LinterTool {
  readonly name: string;
  /** Is it on PATH? */
  available(): boolean;
}

/** Is a policy in the project's files, and if not, a line saying why. */
export type PolicyAnswer =
  | { readonly exists: true }
  | { readonly exists: false; readonly error: string };

type FindPolicy = (
  name: string,
  basePath: string,
  customDirs?: string | readonly string[],
) => PolicyAnswer;

/**
 * A linter's capabilities — the variance that used to be IMPLICIT in which map
 * had an entry, now DECLARED (mirrors `AdapterCapabilities`). The conformance
 * test cross-checks each flag against the presence of its method.
 */
export type LinterCapabilities = ExistenceCheck & {
  /** Has a real config-enabled read (`configEnabled` present). */
  readonly configCheck: boolean;
  /** Can enumerate its rules for did-you-mean suggestions (`enumerateRules`). */
  readonly catalogEnumeration: boolean;
  /** A found rule/policy counts as enabled with no separate config (cedar). */
  readonly alwaysEnabled: boolean;
  /** Emits an `<Linter>Rule` .d.ts union via `discoverEnabled`. */
  readonly generateTypes: boolean;
};

/** What checking one linter rule reference established. */
export interface LinterCheckResult {
  readonly exists: boolean;
  readonly enabled: ConfigEnabledStatus;
  readonly linter: string;
  readonly rule: string;
  readonly error?: string;
}

/** A rule named by a plugin's namespace, not by a linter: `@scope/rule`. */
export interface PluginRuleQuery {
  readonly namespace: string;
  readonly rule: string;
  readonly basePath: string;
  /** The namespace is also a built-in linter's name. */
  readonly builtin: boolean;
}

/** Whether a plugin defines the rule; `where` says which plugin was asked. */
export interface PluginRuleAnswer {
  readonly exists: boolean;
  readonly where: string;
}

/**
 * One linter, bundled. The methods are optional per the capability flags — the
 * conformance test enforces `capabilities.X === (method !== undefined)`.
 */
export interface LinterAdapter {
  /** Matches the `LINTERS` key it is registered under (checked by conformance). */
  readonly name: BuiltinLinter;
  readonly capabilities: LinterCapabilities;
  /**
   * Verify a rule exists. A `cli` linter THROWS (with a user-facing message)
   * when the rule is unknown and otherwise returns `true`; node-api/filesystem
   * linters return a boolean. The dispatch treats both a `false` return and a
   * throw as "not found" (a throw additionally carries the tool's own message).
   * The optional `customDirs` threads a linter's configured rule directories
   * (cedar's `rulesDir`).
   */
  checkExists(
    rule: string,
    basePath: string,
    customDirs?: string | readonly string[],
  ): boolean;
  /** Config-enabled status; absent when `alwaysEnabled` or no config layer. */
  configEnabled?(rule: string, basePath: string): ConfigEnabledStatus;
  /** All known rule names, for closest-match suggestions; absent when unlistable. */
  enumerateRules?(basePath: string): Set<string>;
  /** Enabled rules discovered from project config, for generate-types. */
  discoverEnabled?(basePath: string): Discovery;
  /** Does a plugin of this linter define a rule `enumerateRules` does not list? */
  hasPluginRule?(rule: string, basePath: string): boolean;
  /**
   * The rule a plugin NAMESPACE names (`@scope/rule`), for a linter whose
   * plugins may be referenced without its own name. null: no such plugin.
   */
  pluginRule?(query: Readonly<PluginRuleQuery>): PluginRuleAnswer | null;
}

/**
 * Every built-in linter. Complete by type: with one missing, each of its
 * references would read as "Unknown linter".
 */
export type BuiltinLinters = Readonly<Record<BuiltinLinter, LinterAdapter>>;

/** What core is handed about linters; only a composition root picks it. */
export interface LinterRegistry {
  readonly adapters: BuiltinLinters;
  /** Is there a file for `rule` in `dir`, the `rulesDir` of any other tool? */
  ruleFileExists(rule: string, dir: string, basePath: string): boolean;
}
