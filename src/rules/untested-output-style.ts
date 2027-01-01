/**
 * `untested-output-style` — an output style with no test or eval: nothing measures whether it
 * still does what it claims.
 *
 * The DETECTOR is shared by the four coverage rules, and so is the options
 * schema: where tests are looked for is one question. Each kind has its own
 * severity. See docs/rules/untested-output-style.md.
 */
import { testDiscoveryOptions } from "../core/config-schema.js";
import { defineRule } from "../core/rule.js";
import type { TestDiscovery } from "../core/repo-facts.js";

export const untestedOutputStyle = defineRule({
  id: "untested-output-style",
  runs: "once",
  printed: { heading: "Untested surfaces" },
  group: "workflow",
  bucket: "external-decidable",
  surface: ["output-style"],
  defaultSeverity: "warn",
  cure: "edit",
  summary: "An output style ships with a test or eval.",
  detector: "findUntestedSurfaces",
  options: testDiscoveryOptions,
  weights: "free",
  findings: (repo, options: TestDiscovery) =>
    repo
      .untested(options)
      .filter(({ surface }) => surface === "output-style")
      .map(({ path, suggestedTest, harnesses }) => ({
        kind: "finding",
        path,
        subject: path,
        message: `output-style ${path} ships without a test or eval; add e.g. ${suggestedTest}`,
        harnesses,
      })),
});
