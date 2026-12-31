/**
 * `skill-frontmatter` as a rule module: one missing field is a lost skill for a
 * harness that leaves it out and a recommendation for one that does not. Which
 * harness leaves a skill out is `../core/skill-load.ts`'s, run on the agents.
 */
import { describe, expect, it } from "vitest";

import type { NonEmpty } from "../core/harness-evidence.js";
import { CLEAN_SKILL, ruleInput } from "../testing/rule-input.test-support.js";
import { findingsOf } from "../core/apply-rules.js";
import { skillFrontmatter } from "./skill-frontmatter.js";

const { path, name } = CLEAN_SKILL;
const found = (o: {
  readonly leftOutBy?: NonEmpty<string>;
  readonly fence?: boolean;
}) =>
  findingsOf(
    skillFrontmatter,
    ruleInput({
      skills: [
        {
          ...CLEAN_SKILL,
          harnesses: ["offers", "leaves-out"],
          fenceIssue:
            o.fence === true ? { line: 1, message: "no opening line" } : null,
          leftOut:
            o.leftOutBy === undefined
              ? null
              : {
                  lacks: o.fence === true ? "opening-line" : "no-description",
                  harnesses: o.leftOutBy,
                },
        },
      ],
      skillMetaIssues: [
        {
          path,
          missing: ["description"],
          message: "no description",
          harnesses: ["offers", "leaves-out"],
        },
      ],
    }),
  );
const FALLBACK = "it still loads";

describe("skill-frontmatter", () => {
  it("prices the skill for the harness that leaves it out, and never says it loads there", () => {
    const [lost, advice] = found({ leftOutBy: ["leaves-out"] });
    expect(lost).toMatchObject({
      path,
      subject: name,
      price: "skill-left-out",
      harnesses: ["leaves-out"],
    });
    // Guards: a harness that hides the skill told that it still loads.
    expect(lost?.message).not.toContain(FALLBACK);
    expect(advice?.message).toContain(FALLBACK);
    expect(advice?.harnesses).toEqual(["offers"]);
    expect(advice?.price).toBeUndefined();
  });

  it("recommends the field, free, where every harness offers the skill", () => {
    expect(found({}).map((f) => [f.price, f.harnesses])).toEqual([
      [undefined, ["offers", "leaves-out"]],
    ]);
  });

  it("says nothing of the fallback when no harness has one", () => {
    const all = found({ leftOutBy: ["offers", "leaves-out"] });
    expect(all).toHaveLength(1);
    expect(all[0]?.message).not.toContain(FALLBACK);
  });

  it("leaves a skill lost to its missing opening line to the rule about that line", () => {
    // Guards: one lost skill charged by two rules.
    expect(
      found({ leftOutBy: ["leaves-out"], fence: true }).filter(
        (f) => f.price !== undefined,
      ),
    ).toEqual([]);
  });
});
