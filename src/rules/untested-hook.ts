/**
 * `untested-hook` — a compiled hook's program with no test or eval: nothing measures whether it
 * still does what it claims.
 *
 * The DETECTOR is shared by the four coverage rules, and so is the options
 * schema: where tests are looked for is one question. Each kind has its own
 * severity. See docs/rules/untested-hook.md.
 */
import { testDiscoveryOptions } from "../core/config-schema.js";
import { missingTests } from "../core/missing-tests.js";
import { defineRule } from "../core/rule.js";
import type { TestDiscovery } from "../core/repo-facts.js";

export const untestedHook = defineRule({
  id: "untested-hook",
  runs: "once",
  printed: {
    heading: "Untested surfaces",
    summary: { what: "untested surfaces" },
  },
  group: "workflow",
  bucket: "external-decidable",
  surface: ["hook"],
  defaultSeverity: "warn",
  cure: "edit",
  summary: "A compiled hook's program ships with a test or eval.",
  detector: "findUntestedSurfaces",
  options: testDiscoveryOptions,
  weights: "free",
  findings: (repo, options: TestDiscovery) =>
    missingTests("hook", repo.untested(options)),
});
