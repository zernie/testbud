/**
 * `untested-skill` — a skill (`SKILL.md`) with no test or eval: nothing measures whether it
 * still does what it claims.
 *
 * The DETECTOR is shared by the four coverage rules, and so is the options
 * schema: where tests are looked for is one question. Each kind has its own
 * severity. See docs/rules/untested-skill.md.
 */
import { testDiscoveryOptions } from "../core/config-schema.js";
import { missingTests } from "../core/missing-tests.js";
import { defineRule } from "../core/rule.js";
import type { TestDiscovery } from "../core/repo-facts.js";

export const untestedSkill = defineRule({
  id: "untested-skill",
  runs: "once",
  printed: {
    heading: "Untested surfaces",
    summary: { what: "untested surfaces" },
  },
  group: "workflow",
  bucket: "external-decidable",
  surface: ["skill"],
  defaultSeverity: "warn",
  cure: "edit",
  summary: "A skill ships with a test or eval.",
  detector: "findUntestedSurfaces",
  options: testDiscoveryOptions,
  weights: "free",
  findings: (repo, options: TestDiscovery) =>
    missingTests("skill", repo.untested(options)),
});
