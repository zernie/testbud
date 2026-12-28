/**
 * The available-rule catalog: every lint rule the repo's linter ACTUALLY has
 * (core built-ins plus every installed plugin's), so prose is matched against
 * the live catalog instead of a hand-curated map. The model and its merge are
 * here; asking a linter for one runs the linter, so that half is
 * `src/linters/rule-catalogs.io.ts`.
 */
/** The linters whose whole catalog can be asked for. */
type CatalogLinter = "eslint" | "pylint";

/** One rule the repo's linter has available, with its enabled state. */
export interface AvailableRule {
  /** The rule id: `no-console`, `@typescript-eslint/no-explicit-any`, `boundaries/dependencies`.
   * For Pylint this is the SYMBOLIC name (`missing-function-docstring`). */
  readonly id: string;
  /** The linter this rule belongs to. Carried PER-RULE (not only on the catalog)
   * so a merged polyglot catalog keeps each rule's provenance — a routed reuse
   * hit can then say `pylint:invalid-name` vs `eslint:no-console`. */
  readonly linter: CatalogLinter;
  /** The plugin prefix (`@typescript-eslint`, `boundaries`), or null for a core rule.
   * Pylint's `--list-msgs` doesn't attribute a message to its plugin, so it's null there. */
  readonly plugin: string | null;
  /** An alternate id the rule is ALSO matchable by (Pylint's numeric code, e.g. `C0116`),
   * so a doc naming either the symbol or the code resolves. Absent for ESLint. */
  readonly code?: string;
  /** Whether the rule is enabled (severity not 0/"off") in the resolved config. */
  readonly enabled: boolean;
}

/** The full available-rule catalog for a repo's linter. */
export interface RuleCatalog {
  readonly linter: CatalogLinter;
  /** Total rules available (core + every installed plugin). */
  readonly available: number;
  /** How many of those are enabled in the resolved config. */
  readonly enabled: number;
  readonly rules: readonly AvailableRule[];
}

// ---------------------------------------------------------------------------
// Merge: a polyglot repo (JS + Python) yields two catalogs → one for routing
// ---------------------------------------------------------------------------

/**
 * Merge the catalogs of every linter a repo has into ONE catalog for routing.
 *
 * KEEPS EVERY entry — a polyglot repo genuinely has a rule in each linter, so an
 * id shared across ESLint and Pylint (`no-else-return`) is two real rules and
 * both are retained (never dropped by id, the bug that let a Python doc inherit
 * ESLint's state). Collision handling belongs at the ROUTING lookup, not here: a
 * bare id that resolves to two hits is combined conservatively there, while a
 * numeric code (unique to its linter) keeps its own hit — see `buildCatalogLookup`
 * in rule-routing.ts. So the merge is a plain concatenation; each rule carries its
 * own `linter`/`enabled`/`code` provenance. Returns undefined when nothing was
 * enumerated (so a non-JS-non-Python repo is byte-identical to before this existed).
 */
export function mergeCatalogs(
  ...cats: readonly (RuleCatalog | null | undefined)[]
): RuleCatalog | undefined {
  const present = cats.filter((c): c is RuleCatalog => c != null);
  if (present.length === 0) return undefined;
  if (present.length === 1) return present[0];
  const rules = present.flatMap((c) => c.rules);
  const enabled = rules.reduce((n, r) => (r.enabled ? n + 1 : n), 0);
  return {
    linter: present[0].linter,
    available: rules.length,
    enabled,
    rules,
  };
}
