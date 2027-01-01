/** The counts of `lint --summary`, over rules of no set. */
import { expect, it } from "vitest";

import { defineRule, type RuleSpec } from "./core/rule.js";
import type { PrintedFinding } from "./lint-findings.js";
import { summaryOfRules, summaryWords } from "./lint-summary.js";

const rule = (id: string, printed?: RuleSpec["printed"]): RuleSpec =>
  defineRule({
    id,
    runs: "once",
    group: "nudge",
    bucket: "external-decidable",
    surface: ["docs"],
    defaultSeverity: "warn",
    cure: "edit",
    summary: "s",
    detector: "d",
    weights: "free",
    findings: () => [],
    ...(printed === undefined ? {} : { printed }),
  });
const found = (of: string, kind: PrintedFinding["kind"]): PrintedFinding => ({
  rule: of,
  kind,
  count: 1,
  message: "m",
});

it("adds up the rules that share words, and leaves out a rule with none", () => {
  const late = { summary: { what: "late things" } } as const;
  const rules = [
    rule("a", late),
    rule("quiet"),
    rule("c", { summary: { what: "errors of c", only: "errors" } }),
    rule("b", late),
  ];
  const all = [
    found("a", "warning"),
    found("a", "warning"),
    found("b", "error"),
    found("quiet", "error"),
    found("c", "warning"),
  ];
  // Guards: a warning counted as one of the errors the words promise.
  const parts = summaryOfRules(rules, all);
  expect(parts).toEqual([
    [3, "late things"],
    [0, "errors of c"],
  ]);
  expect(summaryWords(parts)).toEqual(["3 late things"]);
});
