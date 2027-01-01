/**
 * `untested-subagent` — a subagent with no test or eval: nothing measures whether it
 * still does what it claims.
 *
 * The DETECTOR is shared by the four coverage rules, and so is the options
 * schema: where tests are looked for is one question. Each kind has its own
 * severity. See docs/rules/untested-subagent.md.
 */
import { testDiscoveryOptions } from "../core/config-schema.js";
import { defineRule } from "../core/rule.js";
import type { TestDiscovery } from "../core/repo-facts.js";

export const untestedSubagent = defineRule({
  id: "untested-subagent",
  runs: "once",
  printed: { heading: "Untested surfaces" },
  group: "workflow",
  bucket: "external-decidable",
  surface: ["subagent"],
  defaultSeverity: "warn",
  cure: "edit",
  summary: "A subagent (agents/*.md) ships with a test or eval.",
  detector: "findUntestedSurfaces",
  options: testDiscoveryOptions,
  weights: "free",
  findings: (repo, options: TestDiscovery) =>
    repo
      .untested(options)
      .filter(({ surface }) => surface === "agent")
      .map(({ path, suggestedTest, harnesses }) => ({
        kind: "finding",
        path,
        subject: path,
        message: `agent ${path} ships without a test or eval; add e.g. ${suggestedTest}`,
        harnesses,
      })),
});
