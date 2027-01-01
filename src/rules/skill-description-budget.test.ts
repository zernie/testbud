/**
 * `skill-description-budget` as a rule module: one finding per over-budget
 * skill, at its file, in the detector's words.
 */
import { describe, expect, it } from "vitest";

import { findingsOf } from "../core/apply-rules.js";
import type { ScanInput } from "../core/rule.js";
import { ruleInput } from "../testing/rule-input.test-support.js";
import { skillDescriptionBudget } from "./skill-description-budget.js";

const long: ScanInput["descriptionBudgetIssues"][number] = {
  name: "a",
  path: "skills/a/SKILL.md",
  message: 'skill "a" has a long description',
  harnesses: ["reads-it"],
};
const found = (
  ...descriptionBudgetIssues: ScanInput["descriptionBudgetIssues"]
) => findingsOf(skillDescriptionBudget, ruleInput({ descriptionBudgetIssues }));

describe("skill-description-budget", () => {
  it("names the skill's file and keeps the detector's sentence", () => {
    expect(found(long)).toMatchObject([
      {
        kind: "finding",
        path: "skills/a/SKILL.md",
        subject: "a",
        message: 'skill "a" has a long description',
        harnesses: ["reads-it"],
      },
    ]);
  });

  it("names which skill of a file that holds several", () => {
    expect(found({ ...long, id: "b" })[0]?.id).toBe("b");
    expect(found(long)[0]).not.toHaveProperty("id");
  });

  it("is silent where no description is over budget", () => {
    expect(found()).toEqual([]);
  });
});
