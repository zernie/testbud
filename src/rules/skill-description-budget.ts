/**
 * `skill-description-budget` — a model-invocable skill whose `description` is so
 * long that the trigger signal is buried.
 *
 * `nudge` and `warn`: a character count is a proxy, it cannot prove a skill
 * fails to fire. The DETECTOR, its sentence and its budget are core's
 * (`src/core/skill-description-budget.ts`). See
 * docs/rules/skill-description-budget.md.
 */
import { defineRule, type Finding, type ScanInput } from "../core/rule.js";

const findings = (scan: ScanInput): readonly Finding[] =>
  scan.descriptionBudgetIssues.map(
    ({ name, path, id, message, harnesses }) => ({
      kind: "finding",
      path,
      ...(id === undefined ? {} : { id }),
      subject: name,
      message,
      harnesses,
    }),
  );

export const skillDescriptionBudget = defineRule({
  id: "skill-description-budget",
  runs: "per-plugin",
  // `audit` prints the same scan field its own way (#1755).
  inAudit: false,
  printed: {
    heading: "Skill-description-budget check",
    annotated: "no-file",
  },
  group: "nudge",
  bucket: "heuristic-behavioral",
  surface: ["skill"],
  defaultSeverity: "warn",
  cure: "edit",
  summary:
    "A model-invocable skill's description isn't so long the trigger is buried.",
  detector: "findDescriptionBudgetIssues",
  weights: "free",
  findings,
});
