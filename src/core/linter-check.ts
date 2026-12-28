/**
 * Does this rule reference (`eslint/no-console`) name a real rule, and is it
 * enabled here? The generic half: it asks the linters it is HANDED
 * (`LinterRegistry`), in one order. It names no linter and touches neither the
 * disk nor a process; the linters do.
 */
import type {
  ConfigEnabledStatus,
  LinterAdapter,
  LinterCheckResult,
  LinterRegistry,
  PluginRuleAnswer,
  PluginRuleQuery,
} from "./linter-adapter.js";
import { extractLinterName, extractRuleName } from "./linter-ref.js";
import { didYouMean } from "./rule-suggest.js";

const SAFE_RULE_NAME_RE = /^[a-zA-Z0-9_\-/.:#]+$/;

/** Where each linter's own rule files live (`.testbudrc.json` `linters`). */
type LinterConfigs = Readonly<
  Record<string, Readonly<{ rulesDir?: string | readonly string[] }>>
>;

type RuleContext = Readonly<{
  linterName: string;
  ruleName: string;
  basePath: string;
  /** The linters the root handed in. */
  linterRegistry: LinterRegistry;
  catalogOnly?: boolean;
  linters?: LinterConfigs;
}>;

function found(
  ctx: RuleContext,
  enabled: ConfigEnabledStatus,
): LinterCheckResult {
  return { exists: true, enabled, ...named(ctx), error: undefined };
}

function missing(ctx: RuleContext, error: string): LinterCheckResult {
  return { exists: false, enabled: "unknown", ...named(ctx), error };
}

const named = (
  ctx: RuleContext,
): Pick<LinterCheckResult, "linter" | "rule"> => ({
  linter: ctx.linterName,
  rule: ctx.ruleName,
});

/**
 * The built-in linter a reference names; undefined for any other name (testbud's
 * own namespace, a plugin's, a `rulesDir` tool). Names are compared, never used
 * as a key: `constructor` is a key of every object.
 */
function namedLinter(ctx: RuleContext): LinterAdapter | undefined {
  return Object.values(ctx.linterRegistry.adapters).find(
    (adapter) => adapter.name === ctx.linterName,
  );
}

/** "Not found in <linter>", with the closest names that do exist. */
function notFound(
  ctx: RuleContext,
  rules: Iterable<string>,
): LinterCheckResult {
  const hint = didYouMean(ctx.linterName, ctx.ruleName, rules);
  return missing(
    ctx,
    `Rule "${ctx.ruleName}" not found in ${ctx.linterName}.${hint}`,
  );
}

function tryNodeResolver(ctx: RuleContext): LinterCheckResult | null {
  const adapter = namedLinter(ctx);
  if (adapter?.capabilities.existenceCheck !== "node-api") return null;
  try {
    // node-api ⇒ enumerateRules present (conformance); the set IS the resolver.
    const resolved = adapter.enumerateRules?.(ctx.basePath);
    if (!resolved) return null;
    const exists =
      resolved.has(ctx.ruleName) ||
      adapter.hasPluginRule?.(ctx.ruleName, ctx.basePath) === true;
    if (!exists) return notFound(ctx, resolved);
    return found(ctx, checkConfigEnabled(ctx, adapter));
  } catch {
    return null;
  }
}

interface PluginOwner {
  readonly adapter: LinterAdapter;
  readonly answer: PluginRuleAnswer;
}

/** Every linter whose plugins include this namespace, with its answer. */
function pluginOwners(ctx: RuleContext): readonly PluginOwner[] {
  const query: PluginRuleQuery = {
    namespace: ctx.linterName,
    rule: ctx.ruleName,
    basePath: ctx.basePath,
    builtin: namedLinter(ctx) !== undefined,
  };
  return Object.values(ctx.linterRegistry.adapters).flatMap((adapter) => {
    const answer = adapter.pluginRule?.(query);
    return answer ? [{ adapter, answer }] : [];
  });
}

/** A rule one linter's plugin lacks is still real when another's has it. */
function tryScopedPlugin(ctx: RuleContext): LinterCheckResult | null {
  const owners = pluginOwners(ctx);
  const owner = owners.find(({ answer }) => answer.exists) ?? owners.at(0);
  if (owner === undefined) return null;
  const { adapter, answer } = owner;
  if (!answer.exists) {
    return missing(
      ctx,
      `Rule "${ctx.ruleName}" not found in ${ctx.linterName}${answer.where}`,
    );
  }
  const fullId = `${ctx.linterName}/${ctx.ruleName}`;
  return found(ctx, checkConfigEnabled(ctx, adapter, fullId));
}

function tryCliCheck(ctx: RuleContext): LinterCheckResult | null {
  const adapter = namedLinter(ctx);
  if (adapter?.capabilities.existenceCheck !== "cli") return null;
  const { tool } = adapter.capabilities;
  if (!tool.available()) {
    return missing(
      ctx,
      `${ctx.linterName} CLI tool "${tool.name}" not found on PATH`,
    );
  }
  try {
    adapter.checkExists(ctx.ruleName, ctx.basePath); // throws if unknown
    return found(ctx, checkConfigEnabled(ctx, adapter));
  } catch {
    // TODO(#741): any probe failure (bad config, missing tool) is reported as "rule not found".
    // Each adapter caches its list, so this runs the CLI at most once.
    return notFound(ctx, adapter.enumerateRules?.(ctx.basePath) ?? []);
  }
}

// ---------------------------------------------------------------------------
// Testbud-internal assertion catalog
//
// The `testbud/<id>` namespace lets specs declare mechanical checks that
// testbud itself runs (orphan docs, integrity, etc.) without delegating to
// an external linter. Existence is verified at compile time against this
// fixed catalog; the actual check runs at lint time.
// ---------------------------------------------------------------------------

const TESTBUD_INTERNAL_RULES = new Set<string>(["orphan-docs"]);

function tryTestbudInternal(ctx: RuleContext): LinterCheckResult | null {
  if (ctx.linterName !== "testbud") return null;
  if (!TESTBUD_INTERNAL_RULES.has(ctx.ruleName)) {
    const hint = didYouMean("testbud", ctx.ruleName, TESTBUD_INTERNAL_RULES);
    return missing(
      ctx,
      `Testbud-internal rule "${ctx.ruleName}" not in known catalog (${[...TESTBUD_INTERNAL_RULES].join(", ")}).${hint}`,
    );
  }
  return found(ctx, "enabled");
}

function tryPolicyFiles(ctx: RuleContext): LinterCheckResult | null {
  const adapter = namedLinter(ctx);
  if (adapter?.capabilities.existenceCheck !== "filesystem") return null;
  const answer = adapter.capabilities.findPolicy(
    ctx.ruleName,
    ctx.basePath,
    ctx.linters?.[ctx.linterName]?.rulesDir,
  );
  return answer.exists ? found(ctx, "enabled") : missing(ctx, answer.error);
}

function tryCustomRulesDir(ctx: RuleContext): LinterCheckResult | null {
  const linterCfg = ctx.linters?.[ctx.linterName];
  if (!linterCfg?.rulesDir) return null;
  const exists = [linterCfg.rulesDir]
    .flat()
    .some((dir) =>
      ctx.linterRegistry.ruleFileExists(ctx.ruleName, dir, ctx.basePath),
    );
  if (exists) return found(ctx, "unknown");
  return missing(
    ctx,
    `Rule file for "${ctx.ruleName}" not found in ${ctx.linterName} rulesDir`,
  );
}

/** The first step that knows this name answers; the order decides the verdict. */
const answer = (ctx: RuleContext): LinterCheckResult =>
  tryTestbudInternal(ctx) ??
  tryNodeResolver(ctx) ??
  tryScopedPlugin(ctx) ??
  tryCliCheck(ctx) ??
  tryPolicyFiles(ctx) ??
  tryCustomRulesDir(ctx) ??
  missing(ctx, `Unknown linter: "${ctx.linterName}"`);

/**
 * Check a single linter rule reference (e.g., "eslint/no-console").
 *
 * Verifies: (1) rule exists in linter, (2) rule is enabled in project config.
 * Returns a result with exists/enabled status.
 */
export function checkLinterRule(
  enforcedBy: string,
  basePath: string,
  // Read key by key below: a wider object must not replace what the reference says.
  options: Pick<RuleContext, "linterRegistry" | "catalogOnly" | "linters">,
): LinterCheckResult {
  const { linterRegistry, catalogOnly, linters } = options;
  const linterName = extractLinterName(enforcedBy);
  const ruleName = extractRuleName(enforcedBy);
  const refused = !ruleName || !SAFE_RULE_NAME_RE.test(ruleName);
  const ctx: RuleContext = {
    linterName,
    ruleName: ruleName ?? enforcedBy,
    basePath,
    linterRegistry,
    catalogOnly,
    linters,
  };
  return refused
    ? missing(ctx, `Invalid rule reference: "${enforcedBy}"`)
    : answer(ctx);
}

/** The rule's state in the project's config; `ruleId` when it is not the reference's own name. */
function checkConfigEnabled(
  { ruleName, basePath, catalogOnly }: RuleContext,
  adapter: LinterAdapter,
  ruleId = ruleName,
): ConfigEnabledStatus {
  if (catalogOnly) return "unknown";
  try {
    return adapter.configEnabled?.(ruleId, basePath) ?? "unknown";
  } catch {
    return "unknown";
  }
}
