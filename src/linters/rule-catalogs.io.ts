/**
 * testbud rule-catalogs — ask the repo's linter for its available-rule catalog.
 *
 * Enumerates every lint rule the repo's linter ACTUALLY has — core built-ins PLUS
 * every installed plugin's rules — so prose can be matched against the LIVE
 * catalog instead of a static hand-curated map. On this repo one ESLint API call
 * yields ~702 available rules (292 core + 410 plugin: typescript-eslint / sonarjs
 * / boundaries), of which ~140 are enabled — vs the old static map's ~23. That
 * makes an architecture norm enforceable too (`boundaries/dependencies` is in the
 * catalog), which a static map never captured. See
 * `research/rule-enforcer-multilang-design.md` §0 (the spike this productizes).
 *
 * SAFETY — this EXECUTES the linter. Loading ESLint resolves the repo's real
 * config (which can run plugin/config code), so `enumerateEslintCatalog` is an
 * OWN-REPO / consented capability, NOT the foreign-safe default. The deterministic
 * default rule-compile tier stays purely TEXTUAL (it parses config, never loads
 * it); reach for this only where executing the repo's toolchain is already
 * consented (own repo, on the user's machine). The ESLint half reads the one
 * inventory in `eslint-inventory.ts`, the same answer `generate types` and
 * `enforce()` verification read.
 */

import { execSync } from "node:child_process";

import {
  configView,
  enabledRuleIds,
  type EslintConfigView,
} from "./eslint-inventory.js";
import type { AvailableRule, RuleCatalog } from "../core/available-rules.js";
import { eslintInventory } from "./registry.io.js";

// ---------------------------------------------------------------------------
// Pure build: the inventory's view → typed catalog (covered by the unit test)
// ---------------------------------------------------------------------------

function buildRules(
  core: string[],
  plugins: Record<string, string[]>,
  enabledSet: Set<string>,
): AvailableRule[] {
  const rules: AvailableRule[] = [];
  for (const id of core) {
    rules.push({
      id,
      linter: "eslint",
      plugin: null,
      enabled: enabledSet.has(id),
    });
  }
  for (const [prefix, pluginRules] of Object.entries(plugins)) {
    for (const rule of pluginRules) {
      const id = `${prefix}/${rule}`;
      rules.push({
        id,
        linter: "eslint",
        plugin: prefix,
        enabled: enabledSet.has(id),
      });
    }
  }
  return rules;
}

/**
 * The routing catalog of the repo's ESLint: every core rule plus every rule of
 * every plugin the config registers, each with its enabled state — all read
 * from the one ESLint inventory. Null for an empty catalog.
 */
export function eslintCatalogFromView(
  view: EslintConfigView,
): RuleCatalog | null {
  const plugins = Object.fromEntries(
    [...view.plugins].map(([ns, rules]) => [ns, [...rules]]),
  );
  const enabled = new Set(enabledRuleIds(view));
  const rules = buildRules([...view.core], plugins, enabled);
  if (rules.length === 0) return null;
  return {
    linter: "eslint",
    available: rules.length,
    enabled: rules.filter((r) => r.enabled).length,
    rules,
  };
}

// ---------------------------------------------------------------------------
// Pure parse: pylint's text listings → typed catalog (covered by the unit test)
// ---------------------------------------------------------------------------

// A message line in `pylint --list-msgs`: `:invalid-name (C0103): *...*`
// (leading colon, no indent). In `--list-msgs-enabled`: `  invalid-name (C0103)`
// (indented, no colon). One regex captures the `name (CODE)` core of both.
const PYLINT_MSG_RE = /^\s*:?([a-z][a-z0-9-]*)\s+\(([A-Z]\d+)\)/;

/** Collect the symbol names under the `Enabled messages:` header ONLY.
 *
 * `--list-msgs-enabled` also prints `Disabled messages:` and `Non-emittable
 * messages:` sections with the SAME `name (CODE)` line shape, so a naive
 * line-shape parse would mislabel disabled rules as enabled. Track the current
 * section: a non-indented line ending in `:` is a header; only lines while the
 * "enabled" header is active count. */
function parseEnabledSymbols(listEnabled: string): Set<string> {
  const enabled = new Set<string>();
  let inEnabled = false;
  for (const line of listEnabled.split("\n")) {
    // A section header is a flush-left line ending in a colon (e.g.
    // "Enabled messages:", "Disabled messages:"). Indented message lines never
    // start at column 0, so this never eats a rule.
    if (/^\S.*:\s*$/.test(line)) {
      inEnabled = /^enabled messages:/i.test(line.trim());
      continue;
    }
    if (!inEnabled) continue;
    const m = PYLINT_MSG_RE.exec(line);
    if (m) enabled.add(m[1]);
  }
  return enabled;
}

/**
 * Parse pylint's `--list-msgs` (available) + `--list-msgs-enabled` (enabled)
 * text listings into a typed {@link RuleCatalog}.
 *
 * The available set is every emittable message (`:name (CODE):` lines); enabled
 * is the section-scoped subset. Each rule is matchable by BOTH its symbolic name
 * (`id`) and its numeric code (`code`), since a doc may name either. Returns null
 * when no message parses (pylint absent, or malformed output).
 */
export function parsePylintCatalog(
  listMsgs: string,
  listEnabled: string,
): RuleCatalog | null {
  const enabledSet = parseEnabledSymbols(listEnabled);
  const rules: AvailableRule[] = [];
  const seen = new Set<string>();
  for (const line of listMsgs.split("\n")) {
    // Available lines carry a leading colon; skip anything else (headers, the
    // wrapped description lines, blank lines).
    if (!line.startsWith(":")) continue;
    const m = PYLINT_MSG_RE.exec(line);
    if (!m) continue;
    const [, name, code] = m;
    if (seen.has(name)) continue;
    seen.add(name);
    rules.push({
      id: name,
      linter: "pylint",
      plugin: null,
      code,
      enabled: enabledSet.has(name),
    });
  }
  if (rules.length === 0) return null;
  const enabled = rules.reduce((n, r) => (r.enabled ? n + 1 : n), 0);
  return { linter: "pylint", available: rules.length, enabled, rules };
}

// ---------------------------------------------------------------------------
// Real-IO seam: run ESLint in a child process at the repo's cwd
// ---------------------------------------------------------------------------

/**
 * Enumerate the repo's available ESLint rules (core + every registered plugin).
 *
 * EXECUTES the repo's ESLint in a child process — an own-repo / consented
 * capability (see the file header). Returns null if ESLint isn't installed, no
 * config applies, or the config could not be read.
 */
export function enumerateEslintCatalog(root: string): RuleCatalog | null {
  const view = configView(eslintInventory(root));
  return view ? eslintCatalogFromView(view) : null;
}

// ---------------------------------------------------------------------------
// Real-IO seam: run pylint in a child process at the repo's cwd
// ---------------------------------------------------------------------------

/* v8 ignore start -- spawns the repo's `pylint` twice (the executes-the-linter
   seam); the pure text→typed parse is parsePylintCatalog, covered by the unit
   test, and the gated integration test drives this real path when pylint is on
   PATH. */

/**
 * Enumerate the repo's available Pylint messages (core + every loaded plugin)
 * and their enabled state, via `pylint --list-msgs` + `--list-msgs-enabled`.
 *
 * Run at the repo's cwd so its rcfile (`.pylintrc` / `pyproject.toml` /
 * `setup.cfg`) and `load-plugins` apply — so the listing reflects the repo's
 * REAL rule set, plugins included, with correct enabled state. Like the ESLint
 * catalog this EXECUTES the linter (loading a pylint plugin imports its module),
 * so it's an OWN-REPO / consented capability, NOT the foreign-safe default.
 * Returns null when pylint isn't runnable or lists nothing.
 */
export function enumeratePylintCatalog(root: string): RuleCatalog | null {
  const run = (args: string): string =>
    execSync(`pylint ${args}`, {
      encoding: "utf-8",
      cwd: root,
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 15000,
    });
  try {
    return parsePylintCatalog(run("--list-msgs"), run("--list-msgs-enabled"));
  } catch {
    return null;
  }
}
/* v8 ignore stop */
