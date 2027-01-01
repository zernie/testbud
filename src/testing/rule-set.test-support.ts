/**
 * A made-up rule, as a set from outside this package would hold it, and what a
 * config says of it: for the tests of what runs and prints rules, which know no
 * shipped one.
 */
import type { PlacedFinding, RuleSettings } from "../core/grade-answer.js";
import { frameFor } from "../core/frame.js";
import { defineRule, type RuleThatRuns } from "../core/rule.js";
import type { RuleSeverity } from "../core/types.js";

/** A path of the made-up repository. */
export const repoPath = (path: string) =>
  frameFor("/r", "/r").repo(`/r/${path}`);

/** What the made-up rules share. */
export const POLICY = {
  id: "fixture",
  group: "graded",
  bucket: "external-decidable",
  surface: ["skill"],
  defaultSeverity: "warn",
  cure: "edit",
  summary: "a fixture",
  detector: "fixture",
  weights: "free",
} as const;

/** A rule asked per plugin, with `over` in place. */
export const pluginRule = (over: Partial<RuleThatRuns<"per-plugin">> = {}) =>
  defineRule({
    ...POLICY,
    runs: "per-plugin",
    findings: () => [],
    ...over,
  });

/** A rule asked once, with `over` in place. */
export const onceRule = (over: Partial<RuleThatRuns<"once">> = {}) =>
  defineRule({ ...POLICY, runs: "once", findings: () => [], ...over });

/** A config that gives every rule `sev`, save at the paths `at` names. */
export const settings = (
  sev: RuleSeverity,
  at: Readonly<Record<string, RuleSeverity>> = {},
  options: Readonly<Record<string, object>> = {},
): RuleSettings => ({
  severityAt: (_, path) => at[path ?? ""] ?? sev,
  mayFire: () => sev !== false || Object.values(at).some((s) => s !== false),
  optionsOf: (rule) => options[rule],
});

/** A finding as a rule returns it. */
export const finding = (path: string) =>
  ({
    kind: "finding",
    path,
    subject: "it",
    message: "is wrong",
    harnesses: ["reads-it"],
  }) as const;

/** The same finding, priced and at a path from the repository root. */
export const placed = (
  path: string,
  over: Partial<PlacedFinding> = {},
): PlacedFinding => ({
  ...finding(path),
  ...over,
  path: repoPath(path),
});
