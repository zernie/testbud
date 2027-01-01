/**
 * `untested-hook` — a compiled hook's program with no test or eval: nothing measures whether it
 * still does what it claims.
 *
 * The DETECTOR is shared by the four coverage rules, and so is the options
 * schema: where tests are looked for is one question. Each kind has its own
 * severity. See docs/rules/untested-hook.md.
 */
import { testDiscoveryOptions } from "../core/config-schema.js";
import { defineRule } from "../core/rule.js";
import type { TestDiscovery } from "../core/repo-facts.js";

export const untestedHook = defineRule({
  id: "untested-hook",
  runs: "once",
  printed: { heading: "Untested surfaces" },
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
    repo
      .untested(options)
      .filter(({ surface }) => surface === "hook")
      .map(({ path, suggestedTest, harnesses }) => ({
        kind: "finding",
        path,
        subject: path,
        message: `hook ${path} ships without a test or eval; add e.g. ${suggestedTest}`,
        harnesses,
      })),
});
