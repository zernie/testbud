/** What the comparison of charges and answers catches, each case planted. */
import { describe, expect, it } from "vitest";

import {
  disagreements,
  fileProblems,
  updated,
  type Answer,
  type Charge,
} from "./real-repos-answers.test-support.js";

const place = { repo: "a/b" };
const charge: Charge = {
  ...place,
  rule: "r",
  path: "CLAUDE.md",
  subject: "s",
  agents: ["x"],
  count: 1,
};
const person: Answer = { ...charge, answer: { is: "right", by: "person" } };
const question: Answer = {
  ...charge,
  subject: "other",
  answer: { is: "undecided", question: "Is it?" },
};
const audited = (...charges: Charge[]) => ({ places: [place], charges });

describe("charges against answers", () => {
  it("agree when each charge has its answer", () => {
    expect(disagreements([person], audited(charge))).toEqual([]);
  });

  it("disagree on a charge nobody answered, and give the line to add", () => {
    const [problem] = disagreements([], audited(charge));
    expect(problem).toContain("a/b");
    expect(problem).toContain("CLAUDE.md");
    expect(problem).toContain(JSON.stringify(charge).slice(0, -1));
  });

  it.each([
    ["no longer made", []],
    ["made of another agent", [{ ...charge, agents: ["y"] }]],
    ["made twice", [{ ...charge, count: 2 }]],
  ])("disagree on an answer whose charge is %s", (_, charges) => {
    const problems = disagreements([person], audited(...charges));
    expect(problems).toHaveLength(1 + charges.length);
  });

  it("say nothing of a folder that was not audited", () => {
    const elsewhere = { places: [{ ...place, plugin: "p" }], charges: [] };
    expect(disagreements([person], elsewhere)).toEqual([]);
    expect(updated({ undecided: 0, answers: [person] }, elsewhere)).toEqual({
      undecided: 0,
      answers: [person],
    });
  });
});

describe("the answers file", () => {
  it("is refused with a charge answered twice, a count that is off or a proof that is not there", () => {
    const test = "src/none.real-agent.test.ts";
    const unproven: Answer = {
      ...charge,
      answer: { is: "right", by: "program", test },
    };
    const none = { undecided: 0, answers: [person] };
    expect(fileProblems(none)).toEqual([]);
    expect(fileProblems({ ...none, answers: [person, person] })).toHaveLength(
      1,
    );
    expect(fileProblems({ ...none, answers: [question] })).toHaveLength(1);
    expect(fileProblems({ ...none, answers: [unproven] })).toHaveLength(1);
  });

  it("is updated with a question for a new charge, and nothing else is answered", () => {
    const fresh = { ...charge, path: "AGENTS.md" };
    const { undecided, answers } = updated(
      { undecided: 1, answers: [person, question] },
      audited(charge, fresh),
    );
    // Guards: an update that calls a charge right because it is made.
    expect(answers.map((a) => [a.path, a.answer.is])).toEqual([
      ["AGENTS.md", "undecided"],
      ["CLAUDE.md", "right"],
    ]);
    expect(undecided).toBe(1);
  });
});
